// The only module allowed to touch the network. test/static.test.ts fails the build if any other source file
// calls fetch, XMLHttpRequest, WebSocket, EventSource or sendBeacon.

import { flow, type FlowId, type Route } from './flows';

export type MixFetch = (url: string, init?: RequestInit) => Promise<Response>;

export type NetEvent = {
  id: number;
  flow: FlowId;
  route: Route;
  host: string;
  rpc?: string[]; // JSON-RPC methods in the body, when there are any
  bytesOut: number;
  bytesIn: number;
  ms: number;
  status: number | 'error';
  error?: string;
  tunnel?: 'broadcast'; // the short-lived tunnel of one broadcast; absent for the main tunnel
  at: number;
};

/** A tunnel other than the main one. */
export type Via = { fetch: MixFetch; tunnel: 'broadcast' };

export class TunnelDown extends Error {
  constructor() {
    super('The mixnet tunnel is not ready, so nothing was sent.');
  }
}

/** The main tunnel moved to another exit while this request was still waiting on the old one. */
export class ExitSwitched extends Error {
  constructor() {
    super('Moved to another exit.');
  }
}

export class HostNotAllowed extends Error {}

const MAX_IN_FLIGHT = 3; // Nym's docs: concurrent requests queue at the sender anyway; keep a small limit.
const READY_WAIT_MS = 90_000;

// Taken at load, so code that later replaces the global fetch (`muffle mcp` does, for a third-party server) cannot
// route Muffle's own direct requests back into itself.
const platformFetch = globalThis.fetch.bind(globalThis);

let mix: MixFetch | null = null;
let readyWaiters: Array<() => void> = [];
let inFlight = 0;
const queue: Array<() => void> = [];
let nextId = 1;

export const events: NetEvent[] = [];
const listeners = new Set<(e: NetEvent) => void>();

export function onEvent(fn: (e: NetEvent) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export type NetStart = { id: number; flow: FlowId; route: Route; host: string; tunnel?: 'broadcast' };
const startListeners = new Set<(s: NetStart) => void>();

/** Fires when a request actually leaves (after the in-flight limit), so the UI can draw it before the reply. */
export function onStart(fn: (s: NetStart) => void): () => void {
  startListeners.add(fn);
  return () => startListeners.delete(fn);
}

/** Called by the tunnel module: a function when the tunnel is ready, null when it is not. */
export function setMixFetch(f: MixFetch | null) {
  mix = f;
  if (f) {
    readyWaiters.forEach((w) => w());
    readyWaiters = [];
  }
}

function waitReady(): Promise<MixFetch> {
  if (mix) return Promise.resolve(mix);
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new TunnelDown()), READY_WAIT_MS);
    readyWaiters.push(() => {
      clearTimeout(t);
      resolve(mix!);
    });
  });
}

async function slot() {
  if (inFlight < MAX_IN_FLIGHT) {
    inFlight++;
    return;
  }
  await new Promise<void>((r) => queue.push(r));
  inFlight++;
}

function release() {
  inFlight--;
  queue.shift()?.();
}

function rpcMethods(body: unknown): string[] | undefined {
  if (typeof body !== 'string') return undefined;
  try {
    const j = JSON.parse(body);
    const list = Array.isArray(j) ? j : [j];
    const m = list.map((x) => x?.method).filter((x): x is string => typeof x === 'string');
    return m.length ? m : undefined;
  } catch {
    return undefined;
  }
}

function checkHost(id: FlowId, url: string): string {
  const host = new URL(url).host;
  if (!flow(id).hosts.includes(host)) throw new HostNotAllowed(`${host} is not a destination of flow ${id}`);
  return host;
}

function record(id: number, e: Omit<NetEvent, 'id' | 'at'>) {
  const ev = { ...e, id, at: Date.now() };
  events.push(ev);
  if (events.length > 2000) events.shift();
  listeners.forEach((l) => l(ev));
}

async function send(id: FlowId, route: Route, url: string, init: RequestInit | undefined, f: MixFetch | typeof fetch, tunnel?: 'broadcast') {
  const host = checkHost(id, url);
  const body = init?.body;
  const bytesOut = typeof body === 'string' ? new TextEncoder().encode(body).length : 0;
  // The limit is for the main tunnel. A silent exit can hold all of its slots, and the tunnel meant to replace it must not
  // queue behind them.
  if (!tunnel) await slot();
  const reqId = nextId++;
  startListeners.forEach((l) => l({ id: reqId, flow: id, route, host, tunnel }));
  const start = performance.now();
  try {
    const res = await f(url, init);
    // Read the body here so the timing covers the whole response, then hand back an equivalent Response.
    const buf = await res.arrayBuffer();
    record(reqId, { flow: id, route, host, rpc: rpcMethods(body), bytesOut, bytesIn: buf.byteLength, ms: Math.round(performance.now() - start), status: res.status, tunnel });
    const out = new Response(buf, { status: res.status, statusText: res.statusText, headers: res.headers });
    // The constructor cannot set url, and Nym's own WASM HTTP client fails without it.
    Object.defineProperty(out, 'url', { value: res.url || url });
    return out;
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    record(reqId, { flow: id, route, host, rpc: rpcMethods(body), bytesOut, bytesIn: 0, ms: Math.round(performance.now() - start), status: 'error', error, tunnel });
    throw err;
  } finally {
    if (!tunnel) release();
  }
}

/** Send a request through the mixnet. Fails closed: if the tunnel never becomes ready, nothing goes out. */
export async function routed(id: FlowId, url: string, init?: RequestInit, via?: Via): Promise<Response> {
  if (flow(id).route !== 'mixnet') throw new HostNotAllowed(`flow ${id} is not a mixnet flow`);
  checkHost(id, url);
  for (let repeated = false; ; ) {
    const f = via?.fetch ?? (await waitReady());
    try {
      return await send(id, 'mixnet', url, init, f, via?.tunnel);
    } catch (err) {
      // The first request to a host through the mixnet sometimes times out. A read is safe to repeat once, through the
      // tunnel only. A broadcast is not repeated here: it already goes to several RPCs at once.
      if (rpcMethods(init?.body)?.includes('eth_sendRawTransaction')) throw err;
      if (err instanceof ExitSwitched) continue; // the exit's fault, so it does not use up the one repeat
      if (repeated || via || !mix) throw err; // a tunnel that fails while it is being tried is replaced, not retried
      repeated = true;
    }
  }
}

/** A direct request, only for flows the table marks clearnet, and only when the caller passes the user's consent. */
export async function direct(id: FlowId, url: string, consent: { userAgreed: true }, init?: RequestInit): Promise<Response> {
  if (flow(id).route !== 'clearnet' || !consent.userAgreed) throw new HostNotAllowed(`flow ${id} may not go direct`);
  return send(id, 'clearnet', url, init, platformFetch);
}

/** Direct request used only by the CLI report's baseline phase, to time the same call without the mixnet. */
export async function baseline(id: FlowId, url: string, init?: RequestInit): Promise<{ ms: number; status: number }> {
  checkHost(id, url);
  const start = performance.now();
  const res = await platformFetch(url, init);
  await res.arrayBuffer();
  return { ms: Math.round(performance.now() - start), status: res.status };
}
