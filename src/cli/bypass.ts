// Node bypass check, following Nym's routing-report guide: watch every new TCP socket through the net.client.socket
// diagnostics channel and every UDP socket through udp.socket, sort them by phase, and call any app-phase connection to a host the tunnel did not use a bypass.
// With enforce on it also blocks: once the tunnel is up, a TCP connect to any host the tunnel did not use, and any UDP
// send, fails before a packet leaves.

import dc from 'node:diagnostics_channel';
import dgram from 'node:dgram';
import net, { type Socket } from 'node:net';
import type { BypassRow } from '../core/report';

export type Phase = BypassRow['phase'];

export class BlockedConnection extends Error {}

/** Nym: earlier releases can print PASS for a bypass. */
export function bypassCheckSupported(v = process.versions.node): boolean {
  const [maj, min] = v.split('.').map(Number);
  return (maj === 22 && min >= 17) || (maj === 24 && min >= 2) || maj >= 25;
}

export const BYPASS_LIMITS = [
  'Sees new TCP connections only. A reused keep-alive socket opened earlier is not seen again.',
  'Sees every UDP socket this process creates (`udp.socket`), but not the operating system resolver, which runs outside the process. Muffle resolves names inside the mixnet.',
  'Covers this process only, not worker threads or child processes. Muffle starts none.',
  'The lock blocks any UDP send, and a connect to any host that is neither one the tunnel used nor a Nym entry gateway in nym-api\'s list, once the tunnel is up. It works inside the process, so it cannot stop a native addon that opens its own sockets.',
];

const LOOPBACK = /^(localhost|127\.|::1|\[::1\]):/;

/** host:port from the arguments of Socket#connect, as http, https, tls and undici call it. Null for a local pipe. */
export function connectTarget(args: unknown[]): string | null {
  const a = Array.isArray(args[0]) ? args[0][0] : args[0]; // net.connect passes its normalised [options, cb]
  if (a && typeof a === 'object') {
    const o = a as { path?: string; host?: string; port?: number | string };
    return o.path ? null : `${o.host ?? 'localhost'}:${o.port}`;
  }
  return `${typeof args[1] === 'string' ? args[1] : 'localhost'}:${a}`;
}

export function watchSockets(o: { enforce?: boolean } = {}) {
  let phase: Phase = 'setup';
  const seen: { phase: Phase; host: string }[] = [];
  const blocked: string[] = [];
  const gateways = new Set<string>(); // Nym entry gateways a broadcast's own tunnel may connect to in the app phase
  let locked = !!o.enforce;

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

  const connect = net.Socket.prototype.connect;
  const send = dgram.Socket.prototype.send;
  if (o.enforce) {
    net.Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
      const dest = connectTarget(args);
      if (locked && phase === 'app' && dest && !LOOPBACK.test(dest) && !gateways.has(dest.toLowerCase()) && !seen.some((s) => s.phase === 'setup' && s.host === dest)) {
        blocked.push(dest);
        process.nextTick(() => this.destroy(new BlockedConnection(`Muffle blocked a direct connection to ${dest}`)));
        return this;
      }
      return (connect as (...a: unknown[]) => Socket).apply(this, args);
    } as typeof connect;
    dgram.Socket.prototype.send = function (this: dgram.Socket, ...args: unknown[]) {
      if (!locked || phase !== 'app') return (send as (...a: unknown[]) => void).apply(this, args);
      blocked.push('UDP send');
      const err = new BlockedConnection('Muffle blocked a UDP send');
      const cb = args.find((x) => typeof x === 'function') as ((e: Error) => void) | undefined;
      process.nextTick(() => (cb ? cb(err) : this.emit('error', err)));
    } as typeof send;
  }

  return {
    setPhase(p: Phase) {
      phase = p;
    },
    /** Let later tunnels connect to these gateways: nym-api's own list, as host:port. Everything else stays blocked. */
    allowGateways(hosts: string[]) {
      for (const h of hosts) gateways.add(h);
    },
    /** Turn the lock off and on, for the control run only. */
    setLock(on: boolean) {
      locked = on && !!o.enforce;
    },
    connections: (host: string) => seen.filter((s) => s.host === host).length,
    blockedCount: () => blocked.length,
    finish() {
      dc.unsubscribe('net.client.socket', onSocket);
      dc.unsubscribe('udp.socket', onUdp);
      net.Socket.prototype.connect = connect;
      dgram.Socket.prototype.send = send;
      const rows = new Map<string, BypassRow>();
      for (const s of seen) {
        const k = s.phase + ' ' + s.host;
        const r = rows.get(k) ?? { phase: s.phase, host: s.host, connections: 0, ...(s.phase === 'app' && gateways.has(s.host.toLowerCase()) && { gateway: true }) };
        r.connections++;
        rows.set(k, r);
      }
      const tunnelHosts = new Set(seen.filter((s) => s.phase === 'setup').map((s) => s.host));
      const bypasses = [...new Set(seen.filter((s) => s.phase === 'app' && !tunnelHosts.has(s.host) && !gateways.has(s.host.toLowerCase())).map((s) => s.host))];
      return { rows: [...rows.values()], bypasses, blocked };
    },
  };
}
