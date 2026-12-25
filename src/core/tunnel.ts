// Owns the main Nym tunnel, which carries every read, and opens the short-lived ones that carry a broadcast. net.ts only
// sends while this module says the main tunnel is ready.

import { ExitSwitched, setMixFetch, type Via } from './net';
import type { Client } from './nym';

export type TunnelState =
  | { state: 'off' }
  | { state: 'starting'; since: number; lost?: string } // lost: why the tunnel before this one ended
  | { state: 'ready'; setupMs: number; since: number; session: string }
  | { state: 'failed'; error: string; final?: true }; // final: other exits were tried too

let current: TunnelState = { state: 'off' };
const listeners = new Set<(s: TunnelState) => void>();
let mod: typeof import('./nym') | null = null;
let main: SideTunnel | null = null;
const waiting = new Set<(e: Error) => void>(); // requests on the main tunnel that have no answer yet

function set(s: TunnelState) {
  current = s;
  listeners.forEach((l) => l(s));
}

export const tunnelState = () => current;

export function onTunnel(fn: (s: TunnelState) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function randomId() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return 'muffle-' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

// Some exits (IP packet routers) do not answer the handshake; the client rotates to the next one. The library's default
// gave up after five in our browser test on 16 Dec 2026, so allow more. mix-fetch allows one setupMixTunnel per WASM
// instance, so every further tunnel comes from openTunnel() below, which loads another instance.
// The client waits this long twice per exit, once for each version of the protocol, so a dead exit costs 16 s. Of 30 exits
// that did answer in our runs, 28 took under 8 s.
//
// Names are looked up inside the tunnel. The library asks 9.9.9.9 first, but on 25 Dec 2026 that resolver had no answer
// for the BSC testnet read RPC, so every first balance read lost 5 to 8 s before the next one was tried. Ask it last.
const SETUP = {
  iprMaxAttempts: 10,
  iprAttemptTimeoutMs: 8_000,
  dohEndpoints: ['https://1.1.1.1/dns-query', 'https://8.8.8.8/dns-query', 'https://9.9.9.9/dns-query'],
};

/**
 * Bring the first tunnel up, once per page or process. A fresh random client id means a fresh Nym identity, so a reload
 * picks a new exit and an RPC cannot tie this session to the previous one by client identity.
 */
export async function startTunnel(): Promise<void> {
  if (current.state !== 'off') return;
  const since = Date.now();
  set({ state: 'starting', since });
  try {
    mod ??= await import('./nym');
    await mod.setupMixTunnel({ clientId: randomId(), ...SETUP });
    const t = wrap(mod, Date.now() - since);
    if (main || tunnelState().state === 'off') t.close(); // a tunnel opened next to it answered first, or it was stopped
    else useAsMain(t);
  } catch (err) {
    if (main) return;
    setMixFetch(null);
    set({ state: 'failed', error: err instanceof Error ? err.message : String(err) });
    throw err;
  }
}

export type SideTunnel = Via & { setupMs: number; status: () => ReturnType<Client['getTunnelState']>; alive: () => Promise<boolean>; close: () => Promise<void> };

const wrap = (client: Client, setupMs: number): SideTunnel => ({
  fetch: client.mixFetch,
  tunnel: 'broadcast',
  setupMs,
  status: () => client.getTunnelState(),
  alive: async () => (await client.getTunnelState().catch(() => null))?.state === 'ready',
  close: () => client.disconnectMixTunnel().then(() => {}, () => {}),
});

/**
 * Send every read through this tunnel from now on, and close the one before it. Closing leaves its open requests hanging
 * until they time out (about 24 s), so they are released here and net.ts sends them again through the new tunnel.
 */
export function useAsMain(t: SideTunnel) {
  const old = main;
  const viaMixnet = t.fetch;
  main = t;
  setMixFetch(
    (url, init) =>
      new Promise((resolve, reject) => {
        waiting.add(reject);
        viaMixnet(url, init)
          .then(resolve, reject)
          .finally(() => waiting.delete(reject));
      }),
  );
  const session = randomId();
  set({ state: 'ready', setupMs: t.setupMs, since: Date.now(), session });
  watch(t, session);
  if (!old) return;
  const left = [...waiting];
  waiting.clear();
  left.forEach((reject) => reject(new ExitSwitched()));
  old.close();
}

/** Say that a tunnel is being replaced (switchexit.ts), or that no replacement was found. */
export const reconnecting = (lost: string) => set({ state: 'starting', since: Date.now(), lost });
export const giveUp = (error: string) => set({ state: 'failed', error, final: true });

/** Fail when the answer takes longer than this. The work itself goes on, so the caller cleans up after it. */
export function inTime<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => (t = setTimeout(() => reject(new Error(what)), ms)));
  return Promise.race([p, late]).finally(() => clearTimeout(t));
}

/** Setup can hang for minutes inside the library, and whoever asked for this tunnel would hang with it. */
export const OPEN_MS = 45_000;

/** A second tunnel next to the main one, with its own identity and so its own exit. */
export async function openTunnel(): Promise<SideTunnel> {
  mod ??= await import('./nym');
  const t0 = Date.now();
  const client = await mod.newClient();
  const setup = client.setupMixTunnel({ clientId: randomId(), ...SETUP });
  try {
    await inTime(setup, OPEN_MS, 'the tunnel did not come up');
  } catch (err) {
    setup.then(() => client.disconnectMixTunnel()).catch(() => {}); // close it if it still comes up later
    throw err;
  }
  return wrap(client, Date.now() - t0);
}

export async function stopTunnel(): Promise<void> {
  setMixFetch(null);
  set({ state: 'off' }); // nothing can be sent from here on, so say so before the disconnect finishes
  const t = main;
  main = null;
  await t?.close();
}

const WATCH_MS = 3_000;

const REASONS: Record<string, string> = {
  exit_silent: 'The exit stopped answering',
  task_exited: 'The Nym client stopped',
  task_panicked: 'The Nym client crashed',
};

/**
 * A tunnel can come up and then die: in a browser test on 16 Dec 2026 an exit accepted the handshake, then returned
 * nothing, and mix-fetch failed the tunnel 76 s later. Watch its state and stop sending the moment it fails.
 */
function watch(tunnel: SideTunnel, session: string) {
  const t = setInterval(async () => {
    if (current.state !== 'ready' || current.session !== session) return clearInterval(t);
    const s = await tunnel.status().catch(() => null);
    if (s?.state !== 'failed' || current.state !== 'ready' || current.session !== session) return;
    clearInterval(t);
    setMixFetch(null);
    set({ state: 'failed', error: REASONS[s.reason.kind] ?? 'The tunnel failed' });
  }, WATCH_MS);
}
