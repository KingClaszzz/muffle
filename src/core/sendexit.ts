// The exit a broadcast leaves from. Nym's limitations page: "Requests through one exit gateway stay linkable to each other
// at the destination." So a broadcast never shares the exit that reads your balances: each one gets a tunnel of its own,
// used for that transaction and then closed.

import type { FlowId } from './flows';
import { exitIp } from './services';
import { inTime, onTunnel, openTunnel, type SideTunnel } from './tunnel';

export type SendExit = SideTunnel & { ip: string };
export type BroadcastRecord = { hash: string; flow: FlowId; readExit: string; sendExit: string; setupMs: number; at: number };

export const broadcasts: BroadcastRecord[] = [];

const TRIES = 3;
/** How long a new exit gets for its first reply before the next one is tried. Healthy ones took 5 to 15 s. */
export const ANSWER_MS = 20_000;
/** How long one attempt may take, setup included, before the next starts next to it. Of 15 on 25 Dec 2026, ten were done by then. */
export const LATE_MS = 25_000;
const used = new Set<string>();
let next: Promise<SendExit> | null = null;
let read: Promise<string> | null = null;

// The reads moved to another tunnel, so ask again. A broadcast must not leave from the exit they used before, either.
onTunnel((s) => {
  if (s.state !== 'ready' || !read) return;
  read.then((ip) => used.add(ip), () => {});
  read = null;
});

/** The exit of the main tunnel, the one every read uses. */
export function readExit(): Promise<string> {
  read ??= exitIp().catch((err) => {
    read = null;
    throw err;
  });
  return read;
}

type Deps = { open: () => Promise<SideTunnel>; ip: (t: SideTunnel) => Promise<string>; readIp: () => Promise<string>; used: ReadonlySet<string> };

/** Open tunnels until one comes out at an address that neither the reads nor an earlier broadcast used. */
export async function findExit(d: Deps): Promise<SendExit> {
  let last: unknown;
  let found = false;
  const attempt = async () => {
    const t = await d.open();
    try {
      const [readIp, ip] = await Promise.all([d.readIp(), inTime(d.ip(t), ANSWER_MS, 'the exit did not answer')]);
      if (ip === readIp || d.used.has(ip)) throw new Error(`exit ${ip} was already in use`);
      if (found) throw new Error('another exit answered first');
      found = true;
      return { ...t, ip };
    } catch (err) {
      t.close();
      throw err;
    }
  };
  const tries: Promise<SendExit>[] = [];
  for (let i = 0; i < TRIES; i++) {
    const p = attempt();
    p.catch((err) => (last = err));
    tries.push(p);
    // On to the next as soon as all have failed, or alongside one that is only slow. The first to answer is used.
    const got = await inTime(Promise.any(tries), LATE_MS, 'late').catch(() => null);
    if (got) return got;
  }
  return Promise.any(tries).catch(() => {
    throw new Error(`No separate exit for this broadcast, so nothing was sent. Try again. (${last instanceof Error ? last.message : String(last)})`);
  });
}

/** Open the next broadcast's tunnel ahead of time. Call it when a send is likely, so the send itself does not wait. */
export function prepareSendExit(): Promise<SendExit> {
  if (!next) {
    const p = findExit({ open: openTunnel, ip: exitIp, readIp: readExit, used });
    next = p;
    p.catch(() => {
      if (next === p) next = null;
    });
  }
  return next;
}

/** JSON-RPC calls a wallet or agent makes just before it broadcasts. Seeing one is the moment to open the next exit. */
export const beforeSend = (method: unknown) => method === 'eth_estimateGas' || method === 'eth_getTransactionCount';

/** The prepared exit, or a new one. Each is handed out once. */
export async function takeSendExit(): Promise<SendExit> {
  let t = await prepareSendExit();
  next = null;
  if (!(await t.alive()) || t.ip === (await readExit())) {
    t.close();
    t = await prepareSendExit();
    next = null;
  }
  used.add(t.ip);
  return t;
}
