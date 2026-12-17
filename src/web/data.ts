// Everything the landing page shows comes from files the CLI and the browser test wrote, never from copy.

import type { Address, Hex } from 'viem';
import report from '../../evidence/routing-report.json';
import leak from '../../evidence/leak-test-browser.json';
import netlog from '../../evidence/browser-netlog.json';
import netSource from '../core/net.ts?raw';
import deployments from '../../deployments/testnet.json';
import type { ChainKey } from '../core/chains';
import type { FlowId } from '../core/flows';
import { median } from '../core/report';
import type { Token } from '../core/wallet';

export { report, leak, netlog };

export const runDate = new Date(report.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export const MTT: Record<ChainKey, Token> = {
  bsc: { chain: 'bsc', address: deployments.bsc.MuffleTestToken as Address, symbol: 'MTT', decimals: 18 },
  opbnb: { chain: 'opbnb', address: deployments.opbnb.MuffleTestToken as Address, symbol: 'MTT', decimals: 18 },
};

/** Calls the run timed both ways, with medians. */
export const scores = report.latency
  .filter((l) => l.directMs.length)
  .map((l) => {
    const nym = median(l.mixnetMs)!;
    const direct = median(l.directMs)!;
    return { flow: l.flow as FlowId, call: l.call, nym, direct, added: nym - direct };
  });

const cold = report.latency.map((l) => l.mixnetMs[0]).filter((ms) => ms > 3000);
/** The slow first request to each new host, when the run had one. */
export const coldRange: [number, number] | null = cold.length ? [Math.min(...cold), Math.max(...cold)] : null;

/** The two functions every request goes through, cut from the real source with its line numbers. */
export const door = (() => {
  const lines = netSource.split('\n');
  const start = lines.findIndex((l) => l.startsWith('/** Send a request through the mixnet'));
  let end = lines.findIndex((l, i) => i > start && l.startsWith('/** Direct request used only by the CLI'));
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end).map((text, i) => ({ n: start + 1 + i, text }));
})();

/** Warm requests from the run (the first of each call is the cold one), interleaved, for the landing's replay. */
export const replay: Array<{ flow: FlowId; ms: number }> = (() => {
  const lists = report.latency.filter((l) => l.mixnetMs.length > 1).map((l) => l.mixnetMs.slice(1).map((ms) => ({ flow: l.flow as FlowId, ms })));
  const out: Array<{ flow: FlowId; ms: number }> = [];
  for (let i = 0; lists.some((l) => l[i]); i++) lists.forEach((l) => l[i] && out.push(l[i]));
  return out;
})();

export type ChainTx = { label: string; chain: ChainKey; hash: Hex };

export const onchain: ChainTx[] = [
  { label: 'tBNB transfer from the first prototype', chain: 'bsc', hash: '0xf3d1446e683b2501ec679666c3c19b99ddf2076af9c184354b155b7841df5e14' },
  ...report.txs.slice(0, 1).map((t) => ({ label: 'tBNB transfer from the routing report run', chain: 'bsc' as const, hash: t.hash as Hex })),
  { label: 'tBNB transfer signed by viem and broadcast through muffle rpc', chain: 'bsc', hash: '0x0b56a4928ec903eed2f45f86a14a7461b5afdee13f5ff0dfc238a63e7bcac4e0' },
  { label: 'Bridge deposit sent from the web wallet', chain: 'bsc', hash: '0x55106aae29450115bb3e7b849e9cf9241d271c08cbb16ff54db7820fe480d16f' },
  { label: 'MTT minted from the web wallet', chain: 'opbnb', hash: '0xe5ec5683158c4babdacaf31350a9a9ee0dde873b05cc0d2a92f2ab396dc1f1f9' },
  { label: 'Muffle Test Token deployed', chain: 'bsc', hash: deployments.bsc.deployTx as Hex },
  { label: 'Muffle Test Token deployed', chain: 'opbnb', hash: deployments.opbnb.deployTx as Hex },
  { label: 'tBNB bridged from BSC testnet to opBNB testnet', chain: 'bsc', hash: '0x018015998163c77eaa4acc0c1dda2bd5e4bc3f9b85c21407c35b75b8e07e146d' },
  { label: 'MTT transfer', chain: 'bsc', hash: '0x436408dffbd38b79becab0299b7afd64eb6a73745e2dfbeb932df517c99682bf' },
];

export const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;

export const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
