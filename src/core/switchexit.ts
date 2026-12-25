// Exits vary: some are slow, some accept the tunnel and then return nothing, and some die later. Rather than leave the
// user waiting, Muffle opens another tunnel next to the main one and moves the reads to it once it has answered.

import { CHAINS } from './chains';
import { onEvent, onStart, routed } from './net';
import { ANSWER_MS } from './sendexit';
import { giveUp, inTime, onTunnel, openTunnel, reconnecting, tunnelState, useAsMain, type SideTunnel } from './tunnel';

// Every tunnel sends cover traffic, so an extra one slows a healthy but slow one down, most of all on a weak laptop.
// Both limits sit above what healthy exits needed in our browser runs on 25 Dec 2026.
/** How long the first tunnel gets to come up. Most took 7 to 18 s. */
export const SLOW_MS = 20_000;
/**
 * How long a request may wait while no reply of any kind comes back. The client looks up one host name at a time, 3 to 8 s
 * each, so on a healthy exit the first replies can be 15 to 17 s apart.
 */
export const SILENT_MS = 20_000;
const PAUSE_MS = 5_000;
/** Exits that did work and are replaced later, per page: a server that is down must not make the wallet hop forever. */
const SPARE = 5;

const block = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}' };

/**
 * Open tunnels and take the first to answer. The test is the BSC read RPC itself, so the winner already has the
 * connection the balances need. Stops early when the main exit has woken up.
 */
async function findAnswering(count: number, needed: () => boolean): Promise<SideTunnel> {
  const opening = Array.from({ length: count }, openTunnel);
  let winner: SideTunnel | undefined;
  try {
    return (winner = await Promise.any(
      opening.map(async (o) => {
        const t = await o;
        if (!needed()) throw new Error('no longer needed');
        await inTime(routed('bsc-read', CHAINS.bsc.readUrl, block, t), ANSWER_MS, 'the exit did not answer');
        return t;
      }),
    ));
  } finally {
    opening.forEach((o) => o.then((t) => (t === winner ? undefined : t.close()), () => {}));
  }
}

/** Call before startTunnel(). Returns a function that stops watching. */
export function switchExit(find: typeof findAnswering = findAnswering): () => void {
  let answered = false; // since the last time the exit was suspected
  let worked = false; // ever, for the exit in use
  let waiting = 0;
  let spare = SPARE;
  let finding = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const disarm = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const arm = (ms: number) => {
    disarm();
    timer = setTimeout(() => {
      timer = undefined;
      answered = false;
      void replace();
    }, ms);
  };

  // The exit may wake up while another is being opened. Then keep it, since servers have already seen it.
  const needed = () => !stopped && tunnelState().state !== 'off' && !(tunnelState().state === 'ready' && answered);

  async function replace() {
    if (finding || (worked && spare <= 0)) return;
    if (worked) spare--;
    finding = true;
    const s0 = tunnelState();
    const dead = s0.state === 'starting' && !!s0.lost;
    let next: SideTunnel | null = null;
    for (let i = 0; i < 3 && !next && needed(); i++) {
      // Two rounds can fail within seconds when nym-api or the network drops out for a moment. Pause before the last one.
      if (i === 2) await new Promise((r) => setTimeout(r, PAUSE_MS));
      // One while the main tunnel may only be slow. Two once it is dead, or when the first one found nothing either.
      next = await find(dead || i > 0 ? 2 : 1, needed).catch(() => null);
    }
    finding = false;
    if (!needed()) return void next?.close();
    if (next) return useAsMain(next);
    const s = tunnelState();
    if (s.state === 'starting' && s.lost) giveUp(s.lost);
    else arm(SILENT_MS);
  }

  const offStart = onStart((s) => {
    if (s.route !== 'mixnet' || s.tunnel) return;
    waiting++;
    if (!timer) arm(SILENT_MS);
  });
  const offEvents = onEvent((e) => {
    if (e.route !== 'mixnet' || e.tunnel) return;
    waiting--;
    if (e.status === 'error') return; // no reply, so the clock keeps running
    answered = worked = true;
    if (waiting) arm(SILENT_MS);
    else disarm();
  });
  const offTunnel = onTunnel((s) => {
    disarm();
    if (s.state === 'ready') answered = worked = false;
    else if (s.state === 'starting' && !s.lost) arm(SLOW_MS);
    else if (s.state === 'failed' && !s.final) {
      // After this event has reached every listener, so none of them sees the two states in the wrong order.
      queueMicrotask(() => {
        if (stopped || tunnelState() !== s) return;
        worked = false;
        reconnecting(s.error);
        void replace();
      });
    }
  });
  return () => {
    stopped = true;
    disarm();
    offStart();
    offEvents();
    offTunnel();
  };
}
