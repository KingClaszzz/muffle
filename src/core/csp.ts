// The browser's enforcement layer. The routed hosts are not in connect-src, so the browser refuses any direct connection
// to them whatever code tries it. vercel.json and `muffle serve` send this same header (test/static.test.ts checks).

export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  // Nym entry gateways listen for WebSockets on 9001. Limiting wss to that port keeps a WebSocket to any routed host
  // (all on 443) blocked by CSP, not only by the guard.
  // api4.ipify.org is the direct echo (flow echo-direct), called only after the user agrees.
  "connect-src 'self' wss://*:9001 https://validator.nymtech.net https://api4.ipify.org",
  "img-src 'self' data:",
  "style-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');
