// Leak test plus a control run, read from Chrome's DevTools protocol instead of from Muffle's own code.
// Run 1: the wallet's leak test as shipped, CSP on. Run 2: the same test with Chrome told to ignore the CSP.
// If run 2 does not reach the host, the test proves nothing, so that fails too.
//
//   npm run build && npm run muffle -- serve      (in another terminal)
//   npm run leak-control                          (CHROME_PATH=... if Chrome is somewhere else)
//
// No IP address is read or printed.
import puppeteer from 'puppeteer-core';
import { existsSync, writeFileSync } from 'node:fs';

const ORIGIN = process.env.MUFFLE_ORIGIN ?? 'http://127.0.0.1:4173';
const OUT = 'evidence/leak-control-browser.json';
const HOST = 'bsc-testnet-rpc.publicnode.com';
const CHROME =
  process.env.CHROME_PATH ??
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);

// Ubuntu 24.04 runners block the unprivileged namespaces Chrome's sandbox needs.
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: process.env.CI ? ['--no-sandbox'] : [] });
const version = await browser.version();

const PATH_OF = { Fetch: 'fetch', XHR: 'XMLHttpRequest', WebSocket: 'WebSocket', EventSource: 'EventSource', Ping: 'sendBeacon', Image: 'image', Script: 'script tag' };

async function run(ignoreCsp) {
  const page = await browser.newPage();
  await page.setBypassCSP(ignoreCsp);
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  // Each path must reach the network on its own; with the cache on, the XHR is answered from the fetch's cached response.
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  const seen = new Map(); // requestId -> { type, status, error }
  const extra = new Map(); // raw response headers can arrive before requestWillBeSent, so they are joined at the end
  cdp.on('Network.requestWillBeSent', (e) => {
    // A redirect reuses the request id and carries the answer that caused it.
    if (e.redirectResponse && seen.has(e.requestId)) seen.get(e.requestId).status ??= e.redirectResponse.status;
    else if (e.request.url.includes(HOST)) seen.set(e.requestId, { type: e.type });
  });
  cdp.on('Network.webSocketCreated', (e) => e.url.includes(HOST) && seen.set(e.requestId, { type: 'WebSocket' }));
  cdp.on('Network.responseReceived', (e) => seen.has(e.requestId) && (seen.get(e.requestId).status = e.response.status));
  cdp.on('Network.webSocketHandshakeResponseReceived', (e) => seen.has(e.requestId) && (seen.get(e.requestId).status = e.response.status));
  // Headers seen here mean the server answered, even when CORS or ORB then hides the response from the page.
  cdp.on('Network.responseReceivedExtraInfo', (e) => extra.set(e.requestId, e.statusCode));
  cdp.on('Network.loadingFailed', (e) => seen.has(e.requestId) && (seen.get(e.requestId).error = e.blockedReason ? `blocked: ${e.blockedReason}` : e.errorText));

  await page.goto(ORIGIN + '/wallet', { waitUntil: 'networkidle2' });
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Run the test/.test(b.textContent)).click());
  await page.waitForFunction(() => document.querySelectorAll('.panel:has(#leak-h) tbody tr').length === 7, { timeout: 120000, polling: 500 });
  await new Promise((r) => setTimeout(r, 3000));
  const rows = await page.$$eval('.panel:has(#leak-h) tbody tr', (r) => r.map((x) => [...x.cells].map((c) => c.innerText)));
  await page.close();

  const byPath = {};
  for (const [id, s] of seen) {
    const status = s.status ?? extra.get(id);
    const p = (byPath[PATH_OF[s.type] ?? s.type] ??= { status: [], errors: [] });
    if (status !== undefined) p.status.push(status);
    else if (s.error) p.errors.push(s.error);
  }
  return rows.map(([path, guard, csp]) => ({
    path,
    guard,
    appVerdict: csp,
    reachedHost: (byPath[path]?.status.length ?? 0) > 0,
    httpStatus: byPath[path]?.status ?? [],
    errors: [...new Set(byPath[path]?.errors ?? [])],
  }));
}

const withCsp = await run(false);
const controlWithoutCsp = await run(true);
await browser.close();

const reached = (rs) => rs.filter((r) => r.reachedHost).length;
writeFileSync(
  OUT,
  JSON.stringify(
    {
      at: new Date().toISOString(),
      browser: `Chrome ${version.replace(/^\D+/, '')}, headless, driven by puppeteer-core`,
      page: `production build on ${ORIGIN}, with the CSP header`,
      target: `${HOST} (a routed host)`,
      method:
        "The wallet's leak test runs twice. The control run tells Chrome to ignore the CSP (DevTools Page.setBypassCSP). reachedHost is true when the DevTools protocol saw response headers from the host, including responses CORS or ORB then hid from the page. The HTTP cache is off, so every path goes to the network on its own.",
      withCsp,
      controlWithoutCsp,
    },
    null,
    2,
  ) + '\n',
);
console.log(`With the CSP: ${reached(withCsp)} of 7 paths reached ${HOST}.`);
console.log(`Control, CSP ignored: ${reached(controlWithoutCsp)} of 7 reached it.`);
console.log(`Wrote ${OUT}`);
process.exit(reached(withCsp) === 0 && reached(controlWithoutCsp) === 7 ? 0 : 1);
