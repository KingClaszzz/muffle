// "Try to leak": open a direct connection to a routed host through seven browser paths, twice each.
// Once through the wrapped API (does the guard stop it?) and once through the browser's own API (does CSP alone stop it?).
// This file and guard.ts are the only places allowed to call these APIs directly; test/static.test.ts enforces that.

import { LeakBlocked, raw } from './guard';

const HOST = 'bsc-testnet-rpc.publicnode.com';
const HTTPS = `https://${HOST}/`;
const WSS = `wss://${HOST}/`;

export type Layer = 'blocked' | 'not covered' | 'missed' | 'leaked' | 'unclear';
export type LeakResult = { path: string; guard: Layer; csp: Layer; directive?: string };

type Attempt = { path: string; wrapped?: () => unknown; direct: () => Promise<'ok' | 'error'> };

const settle = (el: { onload: unknown; onerror: unknown }, ok = 'onload', err = 'onerror') =>
  new Promise<'ok' | 'error'>((resolve) => {
    (el as Record<string, unknown>)[ok] = () => resolve('ok');
    (el as Record<string, unknown>)[err] = () => resolve('error');
    setTimeout(() => resolve('error'), 4000);
  });

const attempts: Attempt[] = [
  {
    path: 'fetch',
    wrapped: () => window.fetch(HTTPS, { mode: 'no-cors' }),
    direct: () => raw.fetch(HTTPS, { mode: 'no-cors' }).then(() => 'ok' as const, () => 'error' as const),
  },
  {
    path: 'XMLHttpRequest',
    wrapped: () => new XMLHttpRequest().open('GET', HTTPS),
    direct: () => {
      const x = new XMLHttpRequest();
      raw.xhrOpen.call(x, 'GET', HTTPS, true);
      const p = settle(x as unknown as { onload: unknown; onerror: unknown });
      x.send();
      return p;
    },
  },
  {
    path: 'WebSocket',
    wrapped: () => new WebSocket(WSS),
    direct: () => {
      try {
        const ws = new raw.WebSocket(WSS);
        return settle(ws as unknown as { onload: unknown; onerror: unknown }, 'onopen').finally(() => ws.close());
      } catch {
        return Promise.resolve('error');
      }
    },
  },
  {
    path: 'EventSource',
    wrapped: () => new EventSource(HTTPS),
    direct: () => {
      const es = new raw.EventSource(HTTPS);
      return settle(es as unknown as { onload: unknown; onerror: unknown }, 'onopen').finally(() => es.close());
    },
  },
  {
    path: 'sendBeacon',
    wrapped: () => navigator.sendBeacon(HTTPS, 'leak'),
    direct: async () => (raw.sendBeacon(HTTPS, 'leak') ? 'ok' : 'error'),
  },
  {
    path: 'image',
    direct: () => {
      const img = new Image();
      const p = settle(img);
      img.src = `${HTTPS}leak.png`;
      return p;
    },
  },
  {
    path: 'script tag',
    direct: () => {
      const s = document.createElement('script');
      const p = settle(s).finally(() => s.remove());
      s.src = `${HTTPS}leak.js`;
      document.head.append(s);
      return p;
    },
  },
];

export async function runLeakTest(onStep?: (r: LeakResult) => void): Promise<LeakResult[]> {
  const violations: SecurityPolicyViolationEvent[] = [];
  const listen = (e: SecurityPolicyViolationEvent) => violations.push(e);
  document.addEventListener('securitypolicyviolation', listen);
  const results: LeakResult[] = [];
  try {
    for (const a of attempts) {
      let guard: Layer = 'not covered';
      if (a.wrapped) {
        try {
          await a.wrapped();
          guard = 'missed';
        } catch (e) {
          guard = e instanceof LeakBlocked ? 'blocked' : 'unclear';
        }
      }
      const before = violations.length;
      const outcome = await a.direct();
      await new Promise((r) => setTimeout(r, 250)); // violation events are dispatched asynchronously
      const v = violations.slice(before).find((x) => x.blockedURI.includes(HOST));
      const csp: Layer = v ? 'blocked' : outcome === 'ok' ? 'leaked' : 'unclear';
      const r = { path: a.path, guard, csp, directive: v?.effectiveDirective };
      results.push(r);
      onStep?.(r);
    }
  } finally {
    document.removeEventListener('securitypolicyviolation', listen);
  }
  return results;
}
