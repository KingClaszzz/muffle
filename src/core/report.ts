import type { ExitNode } from './services';
// Builds the routing report in the four parts Nym's routing-report guide asks for. Pure: data in, Markdown out.

import { FLOWS, type FlowId, type Route } from './flows';

export type BypassRow = { phase: 'setup' | 'app' | 'baseline'; host: string; connections: number; gateway?: boolean };

export type ReportData = {
  runtime: string;
  mixFetch: string;
  at: string;
  setupMs: number;
  firstRequestMs: number;
  requests: Partial<Record<FlowId, number>>;
  sourceIp: { mixnet: string; exitCountry?: string; direct?: string; exitNode?: ExitNode | null };
  bypass: { mechanism: string; rows: BypassRow[]; result: 'PASS' | 'FAIL' | 'UNSUPPORTED'; bypasses: string[]; blocked?: string[]; limits: string[] };
  latency: { flow: FlowId; call: string; mixnetMs: number[]; directMs: number[] }[];
  failedSamples?: string[]; // mixnet samples that failed twice; left out of the medians
  txs: { chain: string; hash: string; url: string; note: string }[];
  exits?: { what: string; readExit: string; readNode: ExitNode | null; sendExit: string; sendNode: ExitNode | null; setupMs: number }[];
  mainnet?: { block: string; token: string; symbol: string; decimals: number; totalSupply: string };
};

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/** Nearest-rank percentile: the smallest sample with at least p of the samples at or below it. */
export function percentile(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(p * s.length) - 1)];
}

const sec = (ms: number | null) => (ms === null ? 'n/a' : `${(ms / 1000).toFixed(2)} s`);
const route = (r: Route) => (r === 'mixnet' ? 'mixnet' : '**clearnet**');

export function renderReport(d: ReportData): string {
  const out: string[] = [];
  out.push('# Routing Report: Muffle', '');
  out.push(`Run ${d.at} on ${d.runtime}, \`@nymproject/mix-fetch\` ${d.mixFetch}. Tunnel ready in ${sec(d.setupMs)}.`, '');

  out.push('## 1. Outbound flows', '');
  out.push('| Flow | Destination | Route | Requests this run | Reason for clearnet |', '|---|---|---|---|---|');
  for (const f of FLOWS) {
    const n = d.requests[f.id];
    out.push(`| ${f.name} | ${f.hosts.map((h) => `\`${h}\``).join(', ')} | ${route(f.route)} | ${n ?? '-'} | ${f.why ?? ''} |`);
  }
  out.push('');

  out.push('## 2. Source IP seen by an echo service', '');
  out.push('| Path | Address the echo service saw |', '|---|---|');
  out.push(`| Through the mixnet | \`${d.sourceIp.mixnet}\`${d.sourceIp.exitCountry ? ` (Nym exit, country ${d.sourceIp.exitCountry})` : ''} |`);
  if (d.sourceIp.direct) out.push(`| Direct | \`${d.sourceIp.direct}\` (the real address, replaced with a documentation address) |`);
  out.push('');
  if (d.sourceIp.direct) out.push(`Result: the addresses ${d.sourceIp.mixnet !== d.sourceIp.direct ? 'differ' : '**are the same**'}.`, '');
  const x = d.sourceIp.exitNode;
  if (x !== undefined)
    out.push(
      x
        ? `Exit check: \`${d.sourceIp.mixnet}\` belongs to Nym node ${x.nodeId}${x.hostname ? ` (\`${x.hostname}\`)` : ''}, which nym-api lists ${x.exitIpr ? 'as an IPR exit gateway' : '**without the IPR exit role**'}. Source: \`validator.nymtech.net/api/v1/nym-nodes/described\`.`
        : `Exit check: **no Nym node in nym-api lists \`${d.sourceIp.mixnet}\`**.`,
      '',
    );

  if (d.exits?.length) {
    const node = (n: ExitNode | null) => (n ? `node ${n.nodeId}` : '**not in nym-api**');
    out.push('### Reads and broadcasts leave from different exits', '');
    out.push('Each broadcast gets a tunnel of its own, with a new Nym identity, used once and then closed. The echo service was asked through both tunnels, and both addresses were looked up in nym-api.', '');
    out.push('| Broadcast | Exit the reads used | Exit the broadcast used | Its tunnel took |', '|---|---|---|---|');
    for (const e of d.exits) out.push(`| ${e.what} | \`${e.readExit}\`, ${node(e.readNode)} | \`${e.sendExit}\`, ${node(e.sendNode)} | ${sec(e.setupMs)} |`);
    out.push('', 'What this hides: the broadcast RPC cannot match a transaction to the exit your balance checks come from, or two transactions to each other, by address. What it does not hide: the sender address inside the transaction, which is public on chain.', '');
  }

  out.push('## 3. Bypass check', '');
  out.push(`Mechanism: ${d.bypass.mechanism}`, '');
  out.push('| Phase | Host | New connections |', '|---|---|---|');
  for (const r of d.bypass.rows) out.push(`| ${r.phase} | \`${r.host}\`${r.gateway ? ' (Nym entry gateway in nym-api, for a broadcast tunnel)' : ''} | ${r.connections} |`);
  out.push('');
  out.push(`Result: **${d.bypass.result}**${d.bypass.bypasses.length ? `, direct connections during the app phase: ${d.bypass.bypasses.map((h) => `\`${h}\``).join(', ')}` : ''}`, '');
  if (d.bypass.blocked) out.push(`Blocked by the lock during the run: ${d.bypass.blocked.length ? d.bypass.blocked.map((h) => "`" + h + "`").join(', ') : 'nothing; no code tried'}.`, '');
  out.push('Limits:', '');
  for (const l of d.bypass.limits) out.push(`- ${l}`);
  out.push('');

  out.push(`## 4. Latency (median and p95 of ${Math.max(0, ...d.latency.map((l) => l.mixnetMs.length))} runs)`, '');
  out.push(`Tunnel setup: ${sec(d.setupMs)}. First request after setup: ${sec(d.firstRequestMs)}. The figures below are taken after that first request. p95 is nearest-rank.`, '');
  out.push('| Flow | Call | Mixnet median | Mixnet p95 | Direct median | Direct p95 | Runs |', '|---|---|---|---|---|---|---|');
  for (const l of d.latency) {
    const direct = l.directMs.length ? `${sec(median(l.directMs))} | ${sec(percentile(l.directMs, 0.95))}` : 'not measured | ';
    out.push(`| ${FLOWS.find((f) => f.id === l.flow)?.name} | ${l.call} | ${sec(median(l.mixnetMs))} | ${sec(percentile(l.mixnetMs, 0.95))} | ${direct} | ${l.mixnetMs.length} |`);
  }
  if (d.exits?.length) out.push('', "A broadcast's own tunnel opens while the transaction is being prepared. Its setup time is listed in part 2 and is not in the broadcast rows here.");
  if (d.failedSamples?.length) out.push('', `Failed samples, left out of the medians: ${d.failedSamples.join('; ')}.`);
  out.push('');

  if (d.mainnet) {
    const m = d.mainnet;
    out.push('## BSC mainnet, read through the mixnet', '');
    out.push(`Block ${m.block}. The NYM token contract on BSC, [\`${m.token}\`](https://bscscan.com/token/${m.token}) ([announced by Nym](https://forum.nym.com/t/nym-token-is-now-live-on-binance-smart-chain/1853)), returned symbol ${m.symbol}, ${m.decimals} decimals, total supply ${m.totalSupply}. The wallet itself stays on testnet.`, '');
  }

  if (d.txs.length) {
    out.push('## Transactions sent through the mixnet in this run', '');
    for (const t of d.txs) out.push(`- ${t.chain}: [\`${t.hash}\`](${t.url}) ${t.note}`);
    out.push('');
  }
  return out.join('\n');
}
