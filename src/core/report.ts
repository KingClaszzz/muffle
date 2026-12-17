import type { ExitNode } from './services';
// Builds the routing report in the four parts Nym's routing-report guide asks for. Pure: data in, Markdown out.

import { FLOWS, type FlowId, type Route } from './flows';

export type BypassRow = { phase: 'setup' | 'app' | 'baseline'; host: string; connections: number };

export type ReportData = {
  runtime: string;
  mixFetch: string;
  at: string;
  setupMs: number;
  firstRequestMs: number;
  requests: Partial<Record<FlowId, number>>;
  sourceIp: { mixnet: string; exitCountry?: string; direct?: string; exitNode?: ExitNode | null };
  bypass: { mechanism: string; rows: BypassRow[]; result: 'PASS' | 'FAIL' | 'UNSUPPORTED'; bypasses: string[]; limits: string[] };
  latency: { flow: FlowId; call: string; mixnetMs: number[]; directMs: number[] }[];
  failedSamples?: string[]; // mixnet samples that failed twice; left out of the medians
  txs: { chain: string; hash: string; url: string; note: string }[];
};

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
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

  out.push('## 3. Bypass check', '');
  out.push(`Mechanism: ${d.bypass.mechanism}`, '');
  out.push('| Phase | Host | New connections |', '|---|---|---|');
  for (const r of d.bypass.rows) out.push(`| ${r.phase} | \`${r.host}\` | ${r.connections} |`);
  out.push('');
  out.push(`Result: **${d.bypass.result}**${d.bypass.bypasses.length ? `, direct connections during the app phase: ${d.bypass.bypasses.map((h) => `\`${h}\``).join(', ')}` : ''}`, '');
  out.push('Limits:', '');
  for (const l of d.bypass.limits) out.push(`- ${l}`);
  out.push('');

  out.push(`## 4. Latency (median of ${Math.max(0, ...d.latency.map((l) => l.mixnetMs.length))} runs)`, '');
  out.push(`Tunnel setup: ${sec(d.setupMs)}. First request after setup: ${sec(d.firstRequestMs)}. The medians below are taken after that first request.`, '');
  out.push('| Flow | Call | Mixnet | Direct | Runs |', '|---|---|---|---|---|');
  for (const l of d.latency) out.push(`| ${FLOWS.find((f) => f.id === l.flow)?.name} | ${l.call} | ${sec(median(l.mixnetMs))} | ${l.directMs.length ? sec(median(l.directMs)) : 'not measured'} | ${l.mixnetMs.length} |`);
  if (d.failedSamples?.length) out.push('', `Failed samples, left out of the medians: ${d.failedSamples.join('; ')}.`);
  out.push('');

  if (d.txs.length) {
    out.push('## Transactions sent through the mixnet in this run', '');
    for (const t of d.txs) out.push(`- ${t.chain}: [\`${t.hash}\`](${t.url}) ${t.note}`);
    out.push('');
  }
  return out.join('\n');
}
