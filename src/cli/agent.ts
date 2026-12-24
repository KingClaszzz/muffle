// `muffle mcp`: BNB Chain's own MCP server (@bnb-chain/mcp) running inside this process, with every request it makes sent
// through the Nym mixnet. The server picks its RPC from a built-in list; Muffle swaps each one for the flow table's hosts
// (reads to the read RPC, signed transactions to the broadcast RPCs, all https on 443 for the exit port policy) and
// refuses any other host, so a tool that needs one fails instead of going direct.
// `muffle agent-check` starts `muffle mcp` the way an MCP client does, calls its tools like an agent would, and writes
// evidence/agent-report.md.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { CHAINS, type ChainKey } from '../core/chains';
import { flow, type FlowId } from '../core/flows';
import { direct, events, HostNotAllowed, routed, type NetEvent } from '../core/net';
import type { BypassRow } from '../core/report';
import { beforeSend, broadcasts, prepareSendExit, type BroadcastRecord } from '../core/sendexit';
import { exitIp, exitNode, gatewayHosts } from '../core/services';
import { startTunnel, tunnelState, type TunnelState } from '../core/tunnel';
import { broadcast } from '../core/wallet';
import { bypassCheckSupported, watchSockets } from './bypass';

const MAINNET_READ = 'https://bsc-dataseed.bnbchain.org';

// The server's built-in RPC for each BNB network (rpcUrlMap in @bnb-chain/mcp 1.6.0), and the chain Muffle routes it to.
const SWAP: Record<string, ChainKey | 'mainnet'> = {
  'data-seed-prebsc-1-s1.binance.org:8545': 'bsc',
  'opbnb-testnet-rpc.bnbchain.org': 'opbnb',
  'bsc-dataseed.binance.org': 'mainnet',
};

export type AgentRoute = { to: 'read'; flow: FlowId; url: string } | { to: 'send'; chain: ChainKey } | { to: 'nym-api' } | { to: 'refuse'; why: string };

/** Where one request from the MCP server goes. Pure, so the test can check every branch. */
export function routeFor(url: string, body: unknown): AgentRoute {
  const host = new URL(url).host;
  // The Nym client itself reads nym-api through the global fetch while the tunnel starts.
  if (flow('nym-topology').hosts.includes(host)) return { to: 'nym-api' };
  const target = SWAP[host];
  if (!target) return { to: 'refuse', why: `${host} is not in Muffle's flow table, so it was not contacted` };
  let calls: { method?: unknown }[];
  try {
    calls = [JSON.parse(String(body))].flat();
  } catch {
    return { to: 'refuse', why: 'not a JSON-RPC request' };
  }
  if (calls.some((c) => c?.method === 'eth_sendRawTransaction')) {
    if (target === 'mainnet') return { to: 'refuse', why: 'Muffle broadcasts testnet transactions only' };
    if (calls.length > 1) return { to: 'refuse', why: 'send eth_sendRawTransaction on its own, not in a batch' };
    return { to: 'send', chain: target };
  }
  if (target === 'mainnet') return { to: 'read', flow: 'bsc-mainnet-read', url: MAINNET_READ };
  return { to: 'read', flow: CHAINS[target].readFlow, url: CHAINS[target].readUrl };
}

// The agent's ERC-8004 registration file, served with the site from public/agent.json.
const AGENT_URI = 'https://muffle-mu.vercel.app/agent.json';
const IDENTITY = new URL('../../evidence/agent-identity.json', import.meta.url);
const ERC8004_REGISTRY = '0x8004A818BFB912233c491871b3d84c89A494BD9e'; // BSC testnet, from github.com/erc-8004/erc-8004-contracts

const refused: { host: string; why: string }[] = [];

async function agentFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const req = input instanceof Request ? input : null;
  const url = req ? req.url : String(input);
  const r = routeFor(url, init?.body);
  if (r.to === 'nym-api') return direct('nym-topology', url, { userAgreed: true }, req ? { method: req.method, headers: req.headers } : init);
  if (r.to === 'refuse') {
    refused.push({ host: new URL(url).host, why: r.why });
    throw new HostNotAllowed(r.why);
  }
  // The server's RPC client aborts after 10 s, less than a first TLS handshake through the mixnet can take, and then
  // sends the call again. Give each request a minute instead.
  if (r.to === 'read' && r.flow !== 'bsc-mainnet-read' && [JSON.parse(String(init?.body))].flat().some((c: { method?: unknown }) => beforeSend(c?.method))) prepareSendExit().catch(() => {}); // the send itself reports a failure
  if (r.to === 'read') return routed(r.flow, r.url, { ...init, signal: AbortSignal.timeout(60_000) });
  const { id, params } = JSON.parse(String(init?.body)) as { id: unknown; params: [Hex] };
  const json = (o: object) => new Response(JSON.stringify({ jsonrpc: '2.0', id, ...o }), { headers: { 'content-type': 'application/json' } });
  try {
    return json({ result: await broadcast(r.chain, params[0]) });
  } catch (err) {
    return json({ error: { code: -32000, message: err instanceof Error ? err.message : String(err) } });
  }
}

type BroadcastExit = BroadcastRecord & { readNode: number | null; sendNode: number | null };
type ChildLog = { broadcasts: BroadcastExit[]; tunnel: TunnelState; exit: { ip?: string; node?: number | null }; events: NetEvent[]; refused: typeof refused; sockets: { rows: BypassRow[]; bypasses: string[]; blocked: string[] } };

export async function runMcp(log?: string): Promise<void> {
  // stdout carries the MCP protocol, so everything Muffle and the Nym client print goes to stderr (console.warn).
  for (const k of ['log', 'info', 'debug'] as const) console[k] = (...a: unknown[]) => console.warn(...a);
  // The server reads PRIVATE_KEY once, when it loads.
  process.env.PRIVATE_KEY ??= process.env.MUFFLE_TEST_KEY;
  const watch = watchSockets({ enforce: true });
  globalThis.fetch = agentFetch as typeof fetch;
  const exit: ChildLog['exit'] = {};
  // The server answers the client at once; its first tool call waits for the tunnel inside routed().
  startTunnel()
    .then(async () => {
      watch.setPhase('app');
      watch.allowGateways(await gatewayHosts());
      const s = tunnelState();
      exit.ip = await exitIp();
      exit.node = (await exitNode(exit.ip).catch(() => null))?.nodeId ?? null;
      console.error(`Muffle: tunnel ready in ${s.state === 'ready' ? (s.setupMs / 1000).toFixed(1) : '?'} s, exit ${exit.ip}${exit.node ? ` (Nym node ${exit.node})` : ''}`);
    })
    .catch((err) => console.error(`Muffle: the tunnel failed (${err instanceof Error ? err.message : String(err)}). Nothing is sent.`));
  // An MCP client ends the session by closing stdin.
  process.stdin.on('end', async () => {
    const node = async (ip: string) => (await exitNode(ip).catch(() => null))?.nodeId ?? null;
    const sent = await Promise.all(broadcasts.map(async (b) => ({ ...b, readNode: await node(b.readExit), sendNode: await node(b.sendExit) })));
    if (log) writeFileSync(log, JSON.stringify({ broadcasts: sent, tunnel: tunnelState(), exit, events, refused, sockets: watch.finish() } satisfies ChildLog));
    process.exit(0);
  });
  await import(pathToFileURL(createRequire(import.meta.url).resolve('@bnb-chain/mcp')).href);
}

type Call = { tool: string; network?: string; ok: boolean; ms: number; text: string };

/** Without a key (in CI, say) a throwaway key stands in: the server's read tools want one, and its address is empty. */
export async function agentCheck(key: Hex | null, send: boolean, register: boolean, out: string): Promise<number> {
  const k = key ?? generatePrivateKey();
  const address = privateKeyToAccount(k).address;
  const log = join(tmpdir(), `muffle-agent-${process.pid}.json`);
  const child = spawn(process.execPath, [...process.execArgv, process.argv[1], 'mcp'], {
    env: { ...process.env, PRIVATE_KEY: k, MUFFLE_AGENT_LOG: log, LOGLEVEL: 'error' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const stderr: string[] = [];
  child.stderr.setEncoding('utf8').on('data', (d: string) => {
    for (const line of d.split('\n')) if (line.startsWith('Muffle:')) console.log(line.trim());
    stderr.push(d);
  });
  const pending = new Map<number, (m: { result?: { content?: { text?: string }[]; tools?: unknown[] }; error?: { message?: string } }) => void>();
  const stray: string[] = [];
  let buf = '';
  child.stdout.setEncoding('utf8').on('data', (d: string) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const m = JSON.parse(line);
        pending.get(m.id)?.(m);
      } catch {
        stray.push(line); // anything on stdout that is not an MCP message would break a real client
      }
    }
  });
  let ended = false;
  child.once('exit', (code) => {
    ended = true;
    if (!pending.size) return;
    console.error(`The MCP server stopped (exit ${code}) with calls unanswered. Its stderr:\n${stderr.join('').slice(-3000)}`);
    process.exit(1);
  });
  let n = 0;
  const rpc = (method: string, params: unknown) =>
    new Promise<Parameters<NonNullable<ReturnType<typeof pending.get>>>[0]>((resolve) => {
      const id = ++n;
      pending.set(id, (m) => {
        pending.delete(id);
        resolve(m);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

  const calls: Call[] = [];
  const tool = async (name: string, args: Record<string, string>, network = args.network) => {
    const t0 = performance.now();
    const m = await rpc('tools/call', { name, arguments: args });
    const text = m.result?.content?.[0]?.text ?? m.error?.message ?? '';
    const call = { tool: name, network, ok: !m.error && !text.startsWith('Error '), ms: Math.round(performance.now() - t0), text };
    calls.push(call);
    console.log(`${name}${network ? ` (${network})` : ''}: ${call.ok ? 'ok' : 'error'} in ${(call.ms / 1000).toFixed(1)} s`);
    return call;
  };

  await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'muffle-agent-check', version: '1' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const tools = (await rpc('tools/list', {})).result?.tools?.length ?? 0;
  console.log(`BNB Chain MCP server answered with ${tools} tools. Calling them through the mixnet...`);

  const mtt = (JSON.parse(readFileSync(new URL('../../deployments/testnet.json', import.meta.url), 'utf8')) as { bsc: { MuffleTestToken: string } }).bsc.MuffleTestToken;
  await tool('get_latest_block', { network: 'bsc-testnet' }); // waits for the tunnel
  await tool('get_native_balance', { network: 'bsc-testnet', address });
  await tool('get_native_balance', { network: 'opbnb-testnet', address });
  await tool('get_erc20_balance', { network: 'bsc-testnet', tokenAddress: mtt, address });
  await tool('get_latest_block', { network: 'bsc' });
  const offTable = await tool('get_native_balance', { network: 'ethereum', address }); // must be refused, not sent direct

  let tx: { hash: string; block?: string } | undefined;
  if (send) {
    const preview = await tool('transfer_native_token', { network: 'bsc-testnet', toAddress: address, amount: '0.00001' });
    const confirmToken = preview.ok ? (JSON.parse(preview.text) as { confirmToken?: string }).confirmToken : undefined;
    const done = confirmToken ? await tool('confirm_transfer', { confirmToken }, 'bsc-testnet') : undefined;
    const hash = done?.ok ? /0x[0-9a-fA-F]{64}/.exec(done.text)?.[0] : undefined;
    if (hash) {
      tx = { hash };
      for (let i = 0; i < 30 && !tx.block; i++) {
        await new Promise((r) => setTimeout(r, 3_000));
        const t = await rpc('tools/call', { name: 'get_transaction', arguments: { txHash: hash, network: 'bsc-testnet' } });
        tx.block = /"blockNumber":\s*"?(\d+)/.exec(t.result?.content?.[0]?.text ?? '')?.[1];
      }
      console.log(`Sent through the mixnet: ${CHAINS.bsc.explorer}/tx/${hash}${tx.block ? `, in block ${tx.block}` : ', not yet in a block'}`);
    }
  }

  if (register) {
    const r = await tool('register_erc8004_agent', { agentURI: AGENT_URI, network: 'bsc-testnet' });
    if (r.ok) {
      const { agentId, txHash } = JSON.parse(r.text) as { agentId: string; txHash: string };
      writeFileSync(IDENTITY, JSON.stringify({ at: new Date().toISOString(), agentId, registry: ERC8004_REGISTRY, chain: 'BSC testnet (97)', agentURI: AGENT_URI, owner: address, tx: txHash, url: `${CHAINS.bsc.explorer}/tx/${txHash}` }, null, 2) + '\n');
      console.log(`Registered as ERC-8004 agent ${agentId}: ${CHAINS.bsc.explorer}/tx/${txHash}`);
    }
  }
  const identity = existsSync(IDENTITY) ? (JSON.parse(readFileSync(IDENTITY, 'utf8')) as AgentReport['identity']) : undefined;
  if (identity) {
    const r = await tool('get_erc8004_agent', { agentId: identity.agentId, network: 'bsc-testnet' });
    const onChain = r.ok ? (JSON.parse(r.text) as { owner: string; tokenURI: string }) : null;
    // The registry has to agree with our file, or the call counts as failed.
    if (onChain?.owner.toLowerCase() !== identity.owner.toLowerCase() || onChain.tokenURI !== identity.agentURI) calls[calls.length - 1].ok = false;
  }

  child.stdin.end();
  if (!ended) await new Promise((r) => child.once('exit', r));
  let childLog: ChildLog;
  try {
    childLog = JSON.parse(readFileSync(log, 'utf8')) as ChildLog;
    rmSync(log);
  } catch {
    console.error(`The MCP server ended without its log. Its stderr:\n${stderr.join('').slice(-2000)}`);
    return 1;
  }

  const bypass = !bypassCheckSupported() ? 'UNSUPPORTED' : childLog.sockets.bypasses.length ? 'FAIL' : 'PASS';
  const version = (JSON.parse(readFileSync(createRequire(import.meta.url).resolve('@bnb-chain/mcp/package.json'), 'utf8')) as { version: string }).version;
  const data = {
    at: new Date().toISOString(),
    runtime: `Node ${process.versions.node} (${process.platform})`,
    server: `@bnb-chain/mcp ${version}`,
    tools,
    tunnelMs: childLog.tunnel.state === 'ready' ? childLog.tunnel.setupMs : null,
    exit: childLog.exit,
    calls: calls.map(({ text, ...c }) => ({ ...c, result: c.ok ? text.slice(0, 300) : text.slice(0, 200) })),
    requests: childLog.events.map((e) => ({ flow: e.flow, route: e.route, host: e.host, rpc: e.rpc, ms: e.ms, status: e.status })),
    refused: childLog.refused,
    tx,
    identity,
    broadcasts: childLog.broadcasts,
    strayStdoutLines: stray.length,
    bypass: { result: bypass, rows: childLog.sockets.rows, bypasses: childLog.sockets.bypasses, blocked: childLog.sockets.blocked },
  };
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/agent-report.json`, JSON.stringify(data, null, 2) + '\n');
  writeFileSync(`${out}/agent-report.md`, renderAgentReport(data));
  console.log(`Bypass check: ${bypass}. Wrote ${out}/agent-report.md`);

  const readsOk = calls.filter((c) => c !== offTable && c.tool !== 'get_transaction').every((c) => c.ok);
  const refusedOk = !offTable.ok && childLog.refused.length > 0;
  return readsOk && refusedOk && bypass === 'PASS' && !stray.length && (!send || !!tx?.block) && (!register || calls.some((c) => c.tool === 'register_erc8004_agent' && c.ok)) ? 0 : 1;
}

type AgentReport = {
  at: string;
  runtime: string;
  server: string;
  tools: number;
  tunnelMs: number | null;
  exit: ChildLog['exit'];
  calls: (Omit<Call, 'text'> & { result: string })[];
  requests: { flow: FlowId; route: string; host: string; rpc?: string[]; ms: number; status: number | 'error' }[];
  refused: { host: string; why: string }[];
  tx?: { hash: string; block?: string };
  identity?: { agentId: string; registry: string; agentURI: string; owner: string; tx: string; url: string };
  broadcasts: BroadcastExit[];
  strayStdoutLines: number;
  bypass: { result: string; rows: BypassRow[]; bypasses: string[]; blocked: string[] };
};

export function renderAgentReport(d: AgentReport): string {
  const s = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
  const lines = [
    '# Agent report: BNB Chain MCP server through Nym',
    '',
    `Generated by \`muffle agent-check\` on ${d.at} with ${d.runtime}. ${d.server} ran inside \`muffle mcp\`, started the way an MCP client starts it, and answered with ${d.tools} tools. Every request it made went through \`routed()\`.`,
    '',
    `Tunnel set up in ${d.tunnelMs ? s(d.tunnelMs) : 'unknown time'}. Exit: ${d.exit.ip ?? 'unknown'}${d.exit.node ? `, [Nym node ${d.exit.node}](https://nym.com/explorer/nym-node/${d.exit.node})` : ''}.`,
    '',
    '## Tool calls',
    '',
    '| Tool | Network | Result | Time |',
    '| --- | --- | --- | --- |',
    ...d.calls.map((c) => `| ${c.tool} | ${c.network ?? ''} | ${c.ok ? 'ok' : `error: ${c.result.replace(/\s+/g, ' ').slice(0, 120).replace(/\|/g, '/')}`} | ${s(c.ms)} |`),
    '',
    '## Requests the server made',
    '',
    '| Flow | Route | Host | JSON-RPC | Time | Status |',
    '| --- | --- | --- | --- | --- | --- |',
    ...d.requests.map((r) => `| ${r.flow} | ${r.route} | ${r.host} | ${r.rpc?.join(', ') ?? ''} | ${s(r.ms)} | ${r.status} |`),
    '',
    '## Refused',
    '',
    ...(d.refused.length ? [...new Set(d.refused.map((r) => `- ${r.host}: ${r.why}, ${d.refused.filter((x) => x.host === r.host).length} times (the server retries).`))] : ['None.']),
    '',
  ];
  if (d.tx) lines.push('## Transaction', '', `A 0.00001 tBNB transfer to the same address, previewed and confirmed through the MCP tools, signed in the server and broadcast through the mixnet: [${d.tx.hash}](${CHAINS.bsc.explorer}/tx/${d.tx.hash})${d.tx.block ? `, block ${d.tx.block}` : ', not yet in a block when the check ended'}.`, '');
  const nodeLink = (n: number | null) => (n ? `[Nym node ${n}](https://nym.com/explorer/nym-node/${n})` : '**not in nym-api**');
  if (d.identity)
    lines.push('## Agent identity', '', `ERC-8004 agent ${d.identity.agentId} in the [identity registry on BSC testnet](${CHAINS.bsc.explorer}/address/${d.identity.registry}), registered by the server's own \`register_erc8004_agent\` tool, through the mixnet: [${d.identity.tx}](${d.identity.url}). This run read it back with \`get_erc8004_agent\`. Its registration file: ${d.identity.agentURI}.`, '');
  if (d.broadcasts.length)
    lines.push(
      '## Exits',
      '',
      'Each broadcast leaves from a tunnel opened for it and then closed.',
      '',
      '| Transaction | Exit the reads used | Exit the broadcast used |',
      '| --- | --- | --- |',
      ...d.broadcasts.map((b) => `| [${b.hash.slice(0, 10)}…](${CHAINS.bsc.explorer}/tx/${b.hash}) | ${b.readExit}, ${nodeLink(b.readNode)} | ${b.sendExit}, ${nodeLink(b.sendNode)} |`),
      '',
    );
  lines.push(
    '## Bypass check',
    '',
    `**${d.bypass.result}.** Node's \`net.client.socket\` and \`udp.socket\` channels were watched inside the MCP server's process from before the tunnel started. Lines the server wrote to stdout that were not MCP messages: ${d.strayStdoutLines}.`,
    '',
    '| Phase | Host | Connections |',
    '| --- | --- | --- |',
    ...d.bypass.rows.map((r) => `| ${r.phase} | ${r.host}${r.gateway ? ' (Nym entry gateway in nym-api, for a broadcast tunnel)' : ''} | ${r.connections} |`),
    '',
  );
  return lines.join('\n');
}
