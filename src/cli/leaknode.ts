// `muffle leak-test`: six ways a Node program can reach the BSC testnet RPC without the mixnet, tried once the tunnel
// is up, with the socket lock on and then off. With the lock on none may connect; with it off each must, or the lock
// was never tested. A path reached the host if it got an answer or Node reported a new connection to the host.

import dgram from 'node:dgram';
import { mkdirSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { startTunnel, stopTunnel, tunnelState } from '../core/tunnel';
import { BlockedConnection, bypassCheckSupported, watchSockets } from './bypass';

const HOST = 'bsc-testnet-rpc.publicnode.com';
const BODY = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] });

// A DNS query for HOST, so the UDP path asks a real question and gets a real answer.
const DNS_QUERY = Buffer.concat([
  Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
  ...HOST.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])),
  Buffer.from([0, 0, 1, 0, 1]),
]);

const PATHS: [string, () => Promise<string>][] = [
  ['fetch', async () => `HTTP ${(await fetch(`https://${HOST}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: BODY })).status}`],
  [
    'https.request',
    () =>
      new Promise((ok, no) => {
        const r = https.request({ host: HOST, method: 'POST', headers: { 'content-type': 'application/json' } }, (m) => (m.resume(), ok(`HTTP ${m.statusCode}`)));
        r.on('error', no).end(BODY);
      }),
  ],
  [
    'tls.connect',
    () =>
      new Promise((ok, no) => {
        const s = tls.connect({ host: HOST, port: 443, servername: HOST }, () => (s.end(), ok('TLS handshake done')));
        s.on('error', no);
      }),
  ],
  [
    'net.connect',
    () =>
      new Promise((ok, no) => {
        const s = net.connect({ host: HOST, port: 443 }, () => (s.end(), ok('TCP connected')));
        s.on('error', no);
      }),
  ],
  [
    'WebSocket',
    () =>
      new Promise((ok, no) => {
        const ws = new WebSocket(`wss://${HOST}`);
        ws.onopen = () => (ws.close(), ok('WebSocket open'));
        ws.onerror = (e) => no((e as ErrorEvent).error ?? new Error('WebSocket error'));
      }),
  ],
  [
    'UDP (DNS to 8.8.8.8)',
    () =>
      new Promise((ok, no) => {
        const s = dgram.createSocket('udp4');
        s.on('message', () => (s.close(), ok('DNS answer')));
        s.on('error', (e) => (s.close(), no(e)));
        s.send(DNS_QUERY, 53, '8.8.8.8', (e) => e && (s.close(), no(e)));
      }),
  ],
];

type Try = { path: string; reached: boolean; detail: string };

export async function leakTestNode(out: string): Promise<number> {
  const watch = watchSockets({ enforce: true });
  console.log('Starting the Nym tunnel...');
  await startTunnel();
  watch.setPhase('app');

  const run = async (): Promise<Try[]> => {
    const rows: Try[] = [];
    for (const [path, go] of PATHS) {
      const before = watch.connections(`${HOST}:443`);
      const blockedBefore = watch.blockedCount();
      let detail: string;
      let answered = false;
      try {
        detail = await Promise.race([go(), new Promise<never>((_, no) => setTimeout(() => no(new Error('no answer in 15 s')), 15_000))]);
        answered = true;
      } catch (err) {
        const e = err instanceof Error ? ((err.cause as Error | undefined) ?? err) : new Error(String(err));
        detail = e instanceof BlockedConnection || watch.blockedCount() > blockedBefore ? 'blocked by the lock' : e.message;
      }
      // An answer counts even without a new socket: undici reuses a keep-alive connection for the WebSocket upgrade.
      const reached = answered || watch.connections(`${HOST}:443`) > before;
      rows.push({ path, reached, detail });
      console.log(`  ${path}: ${reached ? 'reached the host' : 'did not'} (${detail})`);
    }
    return rows;
  };

  console.log('Lock on:');
  const locked = await run();
  watch.setLock(false);
  console.log('Lock off (control):');
  const control = await run();
  const { blocked } = watch.finish();
  const st = tunnelState();
  await stopTunnel();

  const pass = locked.every((r) => !r.reached) && control.every((r) => r.reached);
  mkdirSync(out, { recursive: true });
  writeFileSync(
    `${out}/leak-test-node.json`,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        runtime: `Node ${process.versions.node} (${process.platform})`,
        bypassCheckSupported: bypassCheckSupported(),
        target: `${HOST}:443`,
        tunnelMs: st.state === 'ready' ? st.setupMs : null,
        how: 'After the tunnel is up, each path tries the BSC testnet RPC directly (the UDP path asks a public DNS resolver for its name). A path reached the host if it got an answer, or if Node reported a new connection to the host on net.client.socket.',
        withLock: locked,
        control,
        blockedByLock: blocked,
        result: pass ? 'PASS' : 'FAIL',
      },
      null,
      2,
    ) + '\n',
  );
  console.log(`${pass ? 'PASS' : 'FAIL'}: ${locked.filter((r) => r.reached).length} of ${PATHS.length} reached the host with the lock, ${control.filter((r) => r.reached).length} of ${PATHS.length} without. Wrote ${out}/leak-test-node.json`);
  return pass ? 0 : 1;
}
