// Exits vary: some are slow, some accept the tunnel and then return nothing, and some die later. Rather than leave the
// user waiting, Muffle opens two more tunnels next to the main one and moves the reads to the first that answers.

import { CHAINS } from './chains';
import { onEvent, onStart, routed } from './net';
import { inTime } from './sendexit';
import { giveUp, onTunnel, openTunnel, reconnecting, tunnelState, useAsMain, type SideTunnel } from './tunnel';

/** How long the first tunnel gets to come up before others are opened next to it. Healthy ones took 8 to 33 s. */
export const SLOW_MS = 12_000;
/** How long a request may wait while no reply of any kind comes back. Healthy exits answered in 1 to 9 s. */
export const SILENT_MS = 10_000;
/** Exits that did work and are replaced later, per page: a server that is down must not make the wallet hop forever. */
const SPARE = 5;

const block = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}' };

/** The test is the BSC read RPC itself, so the winner already has the connection the balances need. */
async function findAnswering(): Promise<SideTunnel> {
  const opening = [openTunnel(), openTunnel()];
  let winner: SideTunnel | undefined;
  try {
    return (winner = await Promise.any(
      opening.map(async (o) => {
        const t = await o;
        await inTime(routed('bsc-read', CHAINS.bsc.readUrl, block, t));
        return t;
      }),
    ));
  } finally {
    opening.forEach((o) => o.then((t) => (t === winner ? undefined : t.close()), () => {}));
  }
}

/** Call before startTunnel(). Returns a function that stops watching. */
export function switchExit(find: () => Promise<SideTunnel> = findAnswering): () => void {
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

  async function replace() {
    if (finding || (worked && !spare--)) return;
    finding = true;
    const next = await find().catch(() => find()).catch(() => null);
    finding = false;
    const s = tunnelState();
    // The exit may have woken up in the meantime. Then keep it, since servers have already seen it.
    if (stopped || s.state === 'off' || (s.state === 'ready' && answered)) return void next?.close();
    if (next) return useAsMain(next);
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
