// Main-thread leak guard, the detection layer from Nym's browser-routing guide, extended to every API CSP governs.
// It blocks a direct request to any routed host and records it. CSP is the second, independent layer.
// The Nym tunnel runs in its own worker, so wrapping these globals never touches the mixnet connection itself.

import { ROUTED_HOSTS } from '../core/flows';

export type GuardHit = { api: string; host: string; at: number };

const routed = new Set(ROUTED_HOSTS);
export const guardHits: GuardHit[] = [];
const listeners = new Set<(h: GuardHit) => void>();
export const onGuardHit = (fn: (h: GuardHit) => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export class LeakBlocked extends Error {}

/** The browser's own implementations, saved before the guard wraps them. Only the leak test uses these, to test CSP alone. */
export const raw = {
  fetch: window.fetch.bind(window),
  xhrOpen: XMLHttpRequest.prototype.open,
  WebSocket: window.WebSocket,
  EventSource: window.EventSource,
  sendBeacon: navigator.sendBeacon.bind(navigator),
};

function check(api: string, url: string | URL) {
  let host: string;
  try {
    host = new URL(String(url), location.href).host;
  } catch {
    return;
  }
  if (!routed.has(host)) return;
  const hit = { api, host, at: Date.now() };
  guardHits.push(hit);
  listeners.forEach((l) => l(hit));
  throw new LeakBlocked(`Blocked a direct ${api} to ${host}: it must go through the mixnet.`);
}

let installed = false;

export function installGuard() {
  if (installed) return;
  installed = true;

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    check('fetch', input instanceof Request ? input.url : input);
    return raw.fetch(input, init);
  };

  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    check('XMLHttpRequest', url);
    return (raw.xhrOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;

  window.WebSocket = class extends raw.WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      check('WebSocket', url);
      super(url, protocols);
    }
  } as typeof WebSocket;

  window.EventSource = class extends raw.EventSource {
    constructor(url: string | URL, init?: EventSourceInit) {
      check('EventSource', url);
      super(url, init);
    }
  } as typeof EventSource;

  navigator.sendBeacon = (url: string | URL, data?: BodyInit | null) => {
    check('sendBeacon', url);
    return raw.sendBeacon(url, data);
  };
}
