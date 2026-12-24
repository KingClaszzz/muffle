// The browser's own record of every origin this page loaded something from (the Resource Timing API), checked against
// the flow table. It does not come from Muffle's code paths, so a request that slipped past net.ts would still show here.

import { FLOWS, ROUTED_HOSTS } from '../core/flows';

export type Kind = 'page' | 'direct' | 'blocked' | 'leak' | 'unknown';
export type LedgerRow = { origin: string; host: string; count: number; kind: Kind; why: string };

const DIRECT = new Map(FLOWS.filter((f) => f.route === 'clearnet').flatMap((f) => f.hosts.map((h) => [h, f.name] as const)));

// Chrome also records an image or script that CSP refused, though nothing left the browser.
export function classify(url: string, self: string, refused = false): Omit<LedgerRow, 'count'> | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null; // data: and blob: never leave the device
  if (u.origin === self) return { origin: u.origin, host: u.host, kind: 'page', why: 'This page' };
  if (ROUTED_HOSTS.includes(u.host) && refused)
    return { origin: u.origin, host: u.host, kind: 'blocked', why: 'Refused by the browser before it left (the leak test)' };
  if (ROUTED_HOSTS.includes(u.host)) return { origin: u.origin, host: u.host, kind: 'leak', why: 'A mixnet host reached directly' };
  const d = DIRECT.get(u.host);
  if (d) return { origin: u.origin, host: u.host, kind: 'direct', why: `Direct by design: ${d}` };
  return { origin: u.origin, host: u.host, kind: 'unknown', why: 'Not in the flow table' };
}

/** Calls back with the current rows now and after every new resource the browser records. */
export function watchLedger(onRows: (rows: LedgerRow[]) => void): () => void {
  const self = location.origin;
  const seen: PerformanceEntry[] = [];
  const refused = new Set<string>(); // URLs the browser itself reported as CSP violations
  const add = (entries: PerformanceEntryList) => {
    seen.push(...entries);
    const rows = new Map<string, LedgerRow>();
    for (const e of seen) {
      // A refused entry usually lasts 0 ms, but Chrome sometimes rounds it to 0.1, so the violation decides.
      const c = classify(e.name, self, e.duration === 0 || refused.has(e.name));
      if (!c) continue;
      const key = `${c.origin} ${c.kind}`;
      const r = rows.get(key);
      if (r) r.count++;
      else rows.set(key, { ...c, count: 1 });
    }
    onRows([...rows.values()]);
  };
  performance.setResourceTimingBufferSize(5000);
  add(performance.getEntriesByType('resource'));
  const po = new PerformanceObserver((list) => add(list.getEntries()));
  po.observe({ type: 'resource' });
  const onViolation = (e: SecurityPolicyViolationEvent) => {
    refused.add(e.blockedURI);
    add([]); // the entry can arrive before its violation
  };
  document.addEventListener('securitypolicyviolation', onViolation);
  return () => {
    po.disconnect();
    document.removeEventListener('securitypolicyviolation', onViolation);
  };
}
