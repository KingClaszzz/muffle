// Some exits accept the tunnel and then return nothing. Rather than leave the user waiting, Muffle opens another tunnel
// next to the silent one, and moves the reads to it once it has answered.

import { onEvent } from './net';
import { findExit, type SendExit } from './sendexit';
import { exitIp } from './services';
import { onTunnel, openTunnel, tunnelState, useAsMain } from './tunnel';

/** How long the main exit gets for its first reply. Healthy ones took 5 to 15 s in our runs. */
export const SILENT_MS = 25_000;

const findAnswering = () => findExit({ open: openTunnel, ip: exitIp, readIp: async () => '', used: new Set() });

/** Call before startTunnel(). Returns a function that stops watching. */
export function switchSilentExit(find: () => Promise<SendExit> = findAnswering): () => void {
  let answered = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const offEvents = onEvent((e) => {
    if (e.route === 'mixnet' && !e.tunnel && e.status !== 'error') answered = true;
  });
  const offTunnel = onTunnel((s) => {
    if (s.state !== 'ready') return;
    answered = false;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (answered || tunnelState().state === 'off') return;
      const next = await find().catch(() => null);
      if (!next) return; // no exit answered; the page still offers New exit
      // The first exit may have woken up in the meantime. Then keep it, since servers have already seen it.
      if (answered || tunnelState().state === 'off') next.close();
      else useAsMain(next);
    }, SILENT_MS);
  });
  return () => {
    clearTimeout(timer);
    offEvents();
    offTunnel();
  };
}
