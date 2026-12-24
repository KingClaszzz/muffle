// `muffle serve`: the built wallet from 127.0.0.1, with the same CSP as the hosted site. No third-party host is involved.

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { CSP } from '../core/csp';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
};

export function serveApp(dir: string, port: number) {
  const root = resolve(dir);
  if (!existsSync(join(root, 'index.html'))) throw new Error(`No build in ${root}. Run npm run build first.`);
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname));
    let file = join(root, path);
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'content-security-policy': CSP,
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      // Same as vercel.json: a broadcast's own tunnel loads the Nym client again, and that must not reach the page host.
      ...(file.startsWith(join(root, 'assets')) && { 'cache-control': 'public, max-age=31536000, immutable' }),
    });
    createReadStream(file).pipe(res);
  });
  server.listen(port, '127.0.0.1');
  return server;
}
