// Owns the main Nym tunnel, which carries every read, and opens the short-lived ones that carry a broadcast. net.ts only
// sends while this module says the main tunnel is ready.

import { setMixFetch, type Via } from './net';

export type TunnelState =
  | { state: 'off' }
  | { state: 'starting'; since: number }
  | { state: 'ready'; setupMs: number; since: number; session: string }
  | { state: 'failed'; error: string };

let current: TunnelState = { state: 'off' };
const listeners = new Set<(s: TunnelState) => void>();
let mod: typeof import('./nym') | null = null;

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
// instance, so replacing the main tunnel means a reload or a new process; openTunnel() below loads another instance.
const SETUP = { iprMaxAttempts: 10, iprAttemptTimeoutMs: 15_000 };

/**
 * Bring the tunnel up, once per page or process. A fresh random client id means a fresh Nym identity, so a reload
 * picks a new exit and an RPC cannot tie this session to the previous one by client identity.
 */
export async function startTunnel(): Promise<void> {
  if (current.state !== 'off') return;
  const since = Date.now();
  set({ state: 'starting', since });
  try {
    mod ??= await import('./nym');
    const session = randomId();
    await mod.setupMixTunnel({ clientId: session, ...SETUP });
    setMixFetch(mod.mixFetch);
    set({ state: 'ready', setupMs: Date.now() - since, since: Date.now(), session });
    watch(session);
  } catch (err) {
    setMixFetch(null);
    set({ state: 'failed', error: err instanceof Error ? err.message : String(err) });
    throw err;
  }
}

export type SideTunnel = Via & { setupMs: number; alive: () => Promise<boolean>; close: () => void };

/** A second tunnel next to the main one, with its own identity and so its own exit. */
export async function openTunnel(): Promise<SideTunnel> {
  mod ??= await import('./nym');
  const t0 = Date.now();
  const client = await mod.newClient();
  await client.setupMixTunnel({ clientId: randomId(), ...SETUP });
  return {
    fetch: client.mixFetch,
    tunnel: 'broadcast',
    setupMs: Date.now() - t0,
    alive: async () => (await client.getTunnelState().catch(() => null))?.state === 'ready',
    close: () => void client.disconnectMixTunnel().catch(() => {}),
  };
}

export async function stopTunnel(): Promise<void> {
  setMixFetch(null);
  const was = current.state;
  set({ state: 'off' }); // nothing can be sent from here on, so say so before the disconnect finishes
  if (mod && was !== 'off') await mod.disconnectMixTunnel().catch(() => {});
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
function watch(session: string) {
  const t = setInterval(async () => {
    if (current.state !== 'ready' || current.session !== session || !mod) return clearInterval(t);
    const s = await mod.getTunnelState().catch(() => null);
    if (s?.state !== 'failed' || current.state !== 'ready' || current.session !== session) return;
    clearInterval(t);
    setMixFetch(null);
    set({ state: 'failed', error: REASONS[s.reason.kind] ?? 'The tunnel failed' });
  }, WATCH_MS);
}
