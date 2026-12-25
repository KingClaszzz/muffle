import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterEach, expect, it, vi } from 'vitest';
import { setMixFetch } from '../src/core/net';
import { write } from '../src/core/wallet';

afterEach(() => setMixFetch(null));

it('stops before signing when the wallet cannot pay the gas', async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const hex = (n: number) => `0x${n.toString(16)}`;
  const reply: Record<string, unknown> = {
    eth_chainId: hex(97),
    eth_getBalance: hex(1000 + 21_000 - 1), // one wei short of the value and the gas
    eth_getTransactionCount: hex(0),
    eth_fillTransaction: { raw: '0x', tx: { type: '0x0', nonce: hex(0), gas: hex(21_000), gasPrice: hex(1), value: hex(1000), to: account.address, input: '0x', chainId: hex(97) } },
  };
  const mix = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    const one = (r: { id: number; method: string }) => ({ jsonrpc: '2.0', id: r.id, result: reply[r.method] });
    return new Response(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
  });
  setMixFetch(mix);
  const steps: string[] = [];
  const p = write('bsc', account, { to: account.address, value: 1000n }, (s) => steps.push(s));
  await expect(p).rejects.toThrow('insufficient funds');
  expect(steps).toEqual(['prepare']);
  expect(mix.mock.calls.every(([url]) => url.includes('bsc-testnet-rpc.publicnode.com'))).toBe(true);
});
