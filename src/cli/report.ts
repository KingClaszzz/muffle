import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, erc20Abi, formatUnits, http, type Address, type LocalAccount } from 'viem';
import { bsc } from 'viem/chains';
import { CHAINS, reader } from '../core/chains';
import type { FlowId } from '../core/flows';
import { baseline, events, routed } from '../core/net';
import { renderReport, type ReportData } from '../core/report';
import { broadcasts, readExit, takeSendExit } from '../core/sendexit';
import { bnbUsd, directIp as directIp_, exitCountry, exitIp, exitNode, gatewayHosts, maskIp } from '../core/services';
import { startTunnel, stopTunnel, tunnelState } from '../core/tunnel';
import { balances, receipt, send, warmSend } from '../core/wallet';
import { BYPASS_LIMITS, bypassCheckSupported, watchSockets } from './bypass';

// Mainnet is read here only, to show the same routing on the network people use. The wallet itself stays on testnet.
const MAINNET_RPC = 'https://bsc-dataseed.bnbchain.org';
// The NYM token on BSC, as announced by the Nym team: https://forum.nym.com/t/nym-token-is-now-live-on-binance-smart-chain/1853
const NYM_BEP20: Address = '0x31d0e332ccef98b583e40e0cefbb7502c9a6b3f8';
const mainnet = createPublicClient({
  chain: bsc,
  transport: http(MAINNET_RPC, { fetchFn: (url, init) => routed('bsc-mainnet-read', String(url), init), timeout: 90_000, retryCount: 1 }),
});

type Opts = { runs: number; baseline: boolean; send: boolean; account?: LocalAccount; out: string };

const rpcBody = (method: string) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }) });

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const s = performance.now();
  const v = await fn();
  return [v, Math.round(performance.now() - s)];
}

export async function runReport(o: Opts): Promise<number> {
  const supported = bypassCheckSupported();
  const watch = watchSockets({ enforce: true }); // subscribed before the tunnel starts, as Nym's guide requires
  console.log('Starting the Nym tunnel...');
  await startTunnel();
  const st = tunnelState();
  const setupMs = st.state === 'ready' ? st.setupMs : 0;
  console.log(`Tunnel ready in ${(setupMs / 1000).toFixed(1)} s`);

  watch.setPhase('app');
  watch.allowGateways(await gatewayHosts());
  const [mixIp, firstRequestMs] = await timed(exitIp);
  const country = await exitCountry();
  const node = await exitNode(mixIp).catch(() => null);
  console.log(`Exit seen by the echo service: ${mixIp} (${country}), ${node ? `Nym node ${node.nodeId} ${node.hostname ?? ''}` : 'not found in nym-api'}`);

  const lat = new Map<string, { flow: FlowId; call: string; mixnetMs: number[]; directMs: number[] }>();
  const add = (flow: FlowId, call: string, ms: number, kind: 'mixnetMs' | 'directMs') => {
    const k = flow + call;
    const r = lat.get(k) ?? { flow, call, mixnetMs: [], directMs: [] };
    r[kind].push(ms);
    lat.set(k, r);
  };

  // One mixnet sample that fails (after net.ts's own retry) is recorded, not fatal, so a slow exit cannot void a run.
  const failedSamples: string[] = [];
  const sample = async (flow: FlowId, call: string, fn: () => Promise<unknown>) => {
    try {
      add(flow, call, (await timed(fn))[1], 'mixnetMs');
    } catch (e) {
      failedSamples.push(`${call} (${e instanceof Error ? e.message : String(e)})`);
    }
  };

  const owner: Address = o.account?.address ?? '0x000000000000000000000000000000000000dEaD';
  for (let i = 0; i < o.runs; i++) {
    process.stdout.write(`Run ${i + 1}/${o.runs}\r`);
    await sample('bsc-read', 'eth_blockNumber', () => reader('bsc').getBlockNumber({ cacheTime: 0 }));
    await sample('bsc-read', 'balances (Multicall3 eth_call)', () => balances('bsc', owner, []));
    await sample('opbnb-read', 'eth_blockNumber', () => reader('opbnb').getBlockNumber({ cacheTime: 0 }));
    await sample('bsc-mainnet-read', 'eth_blockNumber', () => mainnet.getBlockNumber({ cacheTime: 0 }));
    await sample('price', 'GET ticker/price', bnbUsd);
    await sample('echo', 'GET ip', exitIp);
  }
  console.log('');

  let mainnetRead: ReportData['mainnet'];
  try {
    const read = (functionName: 'symbol' | 'decimals' | 'totalSupply') => mainnet.readContract({ address: NYM_BEP20, abi: erc20Abi, functionName });
    const [block, symbol, decimals, supply] = await Promise.all([mainnet.getBlockNumber({ cacheTime: 0 }), read('symbol'), read('decimals'), read('totalSupply')]);
    mainnetRead = { block: String(block), token: NYM_BEP20, symbol: String(symbol), decimals: Number(decimals), totalSupply: formatUnits(supply as bigint, Number(decimals)) };
    console.log(`BSC mainnet block ${block}; ${String(symbol)} total supply ${mainnetRead.totalSupply}`);
  } catch (e) {
    failedSamples.push(`BSC mainnet NYM token read (${e instanceof Error ? e.message : String(e)})`);
  }

  const txs: ReportData['txs'] = [];
  if (o.send && o.account) {
    for (const chain of ['bsc', 'opbnb'] as const) {
      const [bal] = await balances(chain, o.account.address, []);
      if (bal.raw < 100_000_000_000_000n) {
        console.log(`Skipping the ${CHAINS[chain].name} transfer: balance ${bal.formatted} tBNB.`);
        continue;
      }
      await warmSend(chain); // what the wallet does when the send screen opens
      const [hash, sendMs] = await timed(() => send({ chain, account: o.account!, to: o.account!.address, amount: '0.00001' }));
      const [r, confirmMs] = await timed(() => receipt(chain, hash));
      add(CHAINS[chain].sendFlow, 'eth_sendRawTransaction (sign + prepare + broadcast)', sendMs, 'mixnetMs');
      txs.push({ chain: CHAINS[chain].name, hash, url: `${CHAINS[chain].explorer}/tx/${hash}`, note: `${r.status}, block ${r.blockNumber}, confirmed ${(confirmMs / 1000).toFixed(1)} s after broadcast` });
      console.log(`${CHAINS[chain].name}: ${hash} ${r.status}`);
    }
  }

  // Without a key there is nothing to broadcast, so open a broadcast tunnel, read its exit and close it.
  const exits: NonNullable<ReportData['exits']> = [];
  const nodeOf = (ip: string) => exitNode(ip).catch(() => null);
  if (!broadcasts.length) {
    const t = await takeSendExit();
    t.close();
    exits.push({ what: 'tunnel opened and closed, no transaction in this run', readExit: await readExit(), readNode: node, sendExit: t.ip, sendNode: await nodeOf(t.ip), setupMs: t.setupMs });
  }
  for (const b of broadcasts) exits.push({ what: `${b.flow === 'bsc-send' ? 'BSC' : 'opBNB'} testnet \`${b.hash.slice(0, 10)}…\``, readExit: b.readExit, readNode: await nodeOf(b.readExit), sendExit: b.sendExit, sendNode: await nodeOf(b.sendExit), setupMs: b.setupMs });
  for (const e of exits) console.log(`Exits: reads ${e.readExit}, broadcast ${e.sendExit} (${e.what})`);

  let directIp: string | undefined;
  if (o.baseline) {
    watch.setPhase('baseline');
    console.log('Baseline: the same calls without the mixnet (clearnet, on purpose).');
    for (let i = 0; i < o.runs; i++) {
      add('bsc-read', 'eth_blockNumber', (await baseline('bsc-read', CHAINS.bsc.readUrl, rpcBody('eth_blockNumber'))).ms, 'directMs');
      add('opbnb-read', 'eth_blockNumber', (await baseline('opbnb-read', CHAINS.opbnb.readUrl, rpcBody('eth_blockNumber'))).ms, 'directMs');
      add('bsc-mainnet-read', 'eth_blockNumber', (await baseline('bsc-mainnet-read', MAINNET_RPC, rpcBody('eth_blockNumber'))).ms, 'directMs');
      add('price', 'GET ticker/price', (await baseline('price', 'https://data-api.binance.vision/api/v3/ticker/price?symbol=BNBUSDT')).ms, 'directMs');
      add('echo', 'GET ip', (await baseline('echo', 'https://api.ipify.org?format=json')).ms, 'directMs');
    }
    directIp = await directIp_({ userAgreed: true }); // --baseline is the user's consent
  }

  const { rows, bypasses, blocked } = watch.finish();
  await stopTunnel();

  const requests: ReportData['requests'] = {};
  for (const e of events) requests[e.flow] = (requests[e.flow] ?? 0) + 1;

  const pkg = JSON.parse(readFileSync(new URL('../../node_modules/@nymproject/mix-fetch/package.json', import.meta.url), 'utf8')) as { version: string };
  const data: ReportData = {
    runtime: `Node ${process.versions.node} (${process.platform})`,
    mixFetch: pkg.version,
    at: new Date().toISOString(),
    setupMs,
    firstRequestMs,
    requests,
    sourceIp: { mixnet: mixIp, exitCountry: country, exitNode: node, direct: directIp && (directIp === mixIp ? directIp : maskIp(directIp)) },
    bypass: {
      mechanism: 'Node `diagnostics_channel`, channels `net.client.socket` and `udp.socket`, subscribed before the tunnel starts. Hosts seen in the setup phase are the tunnel; any other host in the app phase is a bypass, except an entry gateway in nym-api\'s list, which a broadcast\'s own tunnel connects to. The same rule is enforced: in the app phase a connect to any other host, or a UDP send, is refused before it leaves (`muffle leak-test` checks this with a control run).',
      rows,
      result: !supported ? 'UNSUPPORTED' : bypasses.length ? 'FAIL' : 'PASS',
      bypasses,
      blocked,
      limits: supported ? BYPASS_LIMITS : [`Node ${process.versions.node} is too old for this check (needs 22.17+, 24.2+ or 25+). The result is not trusted.`, ...BYPASS_LIMITS],
    },
    latency: [...lat.values()],
    failedSamples,
    txs,
    exits,
    mainnet: mainnetRead,
  };

  mkdirSync(o.out, { recursive: true });
  writeFileSync(`${o.out}/routing-report.md`, renderReport(data));
  writeFileSync(`${o.out}/routing-report.json`, JSON.stringify(data, null, 2));
  console.log(`Bypass check: ${data.bypass.result}${bypasses.length ? ' ' + bypasses.join(', ') : ''}`);
  console.log(`Wrote ${o.out}/routing-report.md`);
  return data.bypass.result === 'PASS' ? 0 : data.bypass.result === 'FAIL' ? 1 : 2;
}
