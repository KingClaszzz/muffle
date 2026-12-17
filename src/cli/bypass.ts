// Node bypass check, following Nym's routing-report guide: watch every new TCP socket through the net.client.socket
// diagnostics channel and every UDP socket through udp.socket, sort them by phase, and call any app-phase connection to a host the tunnel did not use a bypass.

import dc from 'node:diagnostics_channel';
import type { Socket } from 'node:net';
import type { BypassRow } from '../core/report';

export type Phase = BypassRow['phase'];

/** Nym: earlier releases can print PASS for a bypass. */
export function bypassCheckSupported(v = process.versions.node): boolean {
  const [maj, min] = v.split('.').map(Number);
  return (maj === 22 && min >= 17) || (maj === 24 && min >= 2) || maj >= 25;
}

export const BYPASS_LIMITS = [
  'Sees new TCP connections only. A reused keep-alive socket opened earlier is not seen again.',
  'Sees every UDP socket this process creates (`udp.socket`), but not the operating system resolver, which runs outside the process. Muffle resolves names inside the mixnet.',
  'Covers this process only, not worker threads or child processes. Muffle starts none.',
  'Detects but does not block. The browser build blocks through CSP instead.',
];

export function watchSockets() {
  let phase: Phase = 'setup';
  const seen: { phase: Phase; host: string }[] = [];

  const onSocket = (msg: unknown) => {
    const socket = (msg as { socket: Socket }).socket;
    const p = phase;
    let name: string | undefined;
    let done = false;
    const add = (fallback?: string, port?: number) => {
      if (done) return;
      done = true;
      seen.push({ phase: p, host: `${name ?? fallback ?? 'unknown'}${port ? ':' + port : ''}` });
    };
    socket.on('lookup', (_e: unknown, _a: unknown, _f: unknown, host: string) => (name = host));
    socket.on('connectionAttempt', (ip: string, port: number) => add(ip, port));
    socket.on('connect', () => add(socket.remoteAddress, socket.remotePort));
  };

  // Muffle makes no UDP requests, so any UDP socket after setup (QUIC, DNS) is a bypass.
  const onUdp = () => seen.push({ phase, host: 'UDP socket' });

  dc.subscribe('net.client.socket', onSocket);
  dc.subscribe('udp.socket', onUdp);

  return {
    setPhase(p: Phase) {
      phase = p;
    },
    finish() {
      dc.unsubscribe('net.client.socket', onSocket);
      dc.unsubscribe('udp.socket', onUdp);
      const rows = new Map<string, BypassRow>();
      for (const s of seen) {
        const k = s.phase + ' ' + s.host;
        const r = rows.get(k) ?? { phase: s.phase, host: s.host, connections: 0 };
        r.connections++;
        rows.set(k, r);
      }
      const tunnelHosts = new Set(seen.filter((s) => s.phase === 'setup').map((s) => s.host));
      const bypasses = [...new Set(seen.filter((s) => s.phase === 'app' && !tunnelHosts.has(s.host)).map((s) => s.host))];
      return { rows: [...rows.values()], bypasses };
    },
  };
}
