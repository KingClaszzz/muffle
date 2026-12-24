// `muffle rpc`: a JSON-RPC endpoint on 127.0.0.1 for any wallet, script or agent. Reads go to the chain's read RPC and
// signed transactions to its broadcast RPCs, all through the mixnet.

import { createServer, type IncomingMessage } from 'node:http';
import type { Hex } from 'viem';
import { CHAINS, type ChainKey } from '../core/chains';
import { routed } from '../core/net';
import { beforeSend, broadcasts, prepareSendExit } from '../core/sendexit';
import { broadcast } from '../core/wallet';

const MAX_BODY = 1_000_000;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('request too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

type RpcReq = { jsonrpc: '2.0'; id: unknown; method: string; params?: unknown[] };

// Wallet extensions call from their own origin and need CORS. Web pages do not get it: a site you visit should not
// be able to use your local RPC.
export const walletOrigin = (o: string | undefined) => !!o && /^(chrome-extension|moz-extension):\/\//.test(o);

export function serveRpc(chain: ChainKey, port: number) {
  const info = CHAINS[chain];
  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (walletOrigin(origin)) {
      res.setHeader('access-control-allow-origin', origin!);
      res.setHeader('access-control-allow-methods', 'POST, OPTIONS');
      res.setHeader('access-control-allow-headers', 'content-type');
    } else if (origin) return res.writeHead(403).end();
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST') return reply(405, { error: 'POST a JSON-RPC request' });
    try {
      const text = await readBody(req);
      const parsed = JSON.parse(text) as RpcReq | RpcReq[];
      const single = !Array.isArray(parsed) ? parsed : null;
      console.log([parsed].flat().map((r) => r.method).join(', '));
      // Known without asking anyone, and wallets ask for them first, so answer here at once.
      if (single?.method === 'eth_chainId') return reply(200, { jsonrpc: '2.0', id: single.id, result: `0x${info.chain.id.toString(16)}` });
      if (single?.method === 'net_version') return reply(200, { jsonrpc: '2.0', id: single.id, result: String(info.chain.id) });
      if (single?.method === 'eth_sendRawTransaction') {
        const hash = await broadcast(chain, (single.params?.[0] ?? '0x') as Hex);
        console.log(`broadcast ${hash} through the mixnet, from exit ${broadcasts.at(-1)?.sendExit}; reads use ${broadcasts.at(-1)?.readExit}`);
        return reply(200, { jsonrpc: '2.0', id: single.id, result: hash });
      }
      if (Array.isArray(parsed) && parsed.some((r) => r.method === 'eth_sendRawTransaction')) {
        return reply(200, parsed.map((r) => ({ jsonrpc: '2.0', id: r.id, error: { code: -32600, message: 'Send eth_sendRawTransaction on its own, not in a batch.' } })));
      }
      if ([parsed].flat().some((r) => beforeSend(r.method))) prepareSendExit().catch(() => {}); // the send itself reports a failure
      const up = await routed(info.readFlow, info.readUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: text });
      res.writeHead(up.status, { 'content-type': 'application/json' });
      res.end(await up.text());
    } catch (err) {
      console.error(`failed: ${err instanceof Error ? err.message : String(err)}`);
      reply(200, { jsonrpc: '2.0', id: null, error: { code: -32603, message: err instanceof Error ? err.message : String(err) } });
    }
  });
  server.listen(port, '127.0.0.1');
  return server;
}
