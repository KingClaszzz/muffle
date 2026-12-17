import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROUTED_HOSTS } from '../src/core/flows';
import { direct, events, HostNotAllowed, routed, setMixFetch, TunnelDown } from '../src/core/net';

afterEach(() => {
  setMixFetch(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('routed()', () => {
  it('refuses a host that is not listed under the flow', async () => {
    setMixFetch(async () => new Response('{}'));
    await expect(routed('bsc-read', 'https://evil.example/rpc')).rejects.toBeInstanceOf(HostNotAllowed);
    await expect(routed('price', 'https://bsc-testnet-rpc.publicnode.com')).rejects.toBeInstanceOf(HostNotAllowed);
  });

  it('refuses to send a clearnet flow through routed()', async () => {
    await expect(routed('echo-direct', 'https://api.ipify.org')).rejects.toBeInstanceOf(HostNotAllowed);
  });

  it('fails closed: with no tunnel it never falls back to a direct request', async () => {
    vi.useFakeTimers();
    const direct = vi.spyOn(globalThis, 'fetch');
    const p = routed('bsc-read', 'https://bsc-testnet-rpc.publicnode.com');
    const check = expect(p).rejects.toBeInstanceOf(TunnelDown);
    await vi.advanceTimersByTimeAsync(91_000);
    await check;
    expect(direct).not.toHaveBeenCalled();
  });

  it('waits for the tunnel, then sends through mixFetch and logs the call', async () => {
    const mix = vi.fn(async () => new Response('{"jsonrpc":"2.0","id":1,"result":"0x61"}'));
    const p = routed('bsc-read', 'https://bsc-testnet-rpc.publicnode.com', { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId"}' });
    setMixFetch(mix);
    const res = await p;
    expect(await res.json()).toMatchObject({ result: '0x61' });
    expect(mix).toHaveBeenCalledOnce();
    const e = events.at(-1)!;
    expect(e).toMatchObject({ flow: 'bsc-read', route: 'mixnet', host: 'bsc-testnet-rpc.publicnode.com', rpc: ['eth_chainId'], status: 200 });
  });

  it('repeats a failed read once through the tunnel, never directly', async () => {
    const direct = vi.spyOn(globalThis, 'fetch');
    const mix = vi.fn().mockRejectedValueOnce(new Error('operation timed out')).mockResolvedValueOnce(new Response('{"ip":"1.2.3.4"}'));
    setMixFetch(mix);
    const res = await routed('echo', 'https://api.ipify.org?format=json');
    expect(await res.json()).toEqual({ ip: '1.2.3.4' });
    expect(mix).toHaveBeenCalledTimes(2);
    expect(direct).not.toHaveBeenCalled();
  });

  it('does not repeat a broadcast', async () => {
    const mix = vi.fn().mockRejectedValue(new Error('operation timed out'));
    setMixFetch(mix);
    const body = '{"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x00"]}';
    await expect(routed('bsc-send', 'https://bsc-testnet-dataseed.bnbchain.org', { method: 'POST', body })).rejects.toThrow('operation timed out');
    expect(mix).toHaveBeenCalledOnce();
  });

  it('lets at most 3 requests through at once', async () => {
    let live = 0;
    let peak = 0;
    setMixFetch(async () => {
      peak = Math.max(peak, ++live);
      await new Promise((r) => setTimeout(r, 20));
      live--;
      return new Response('ok');
    });
    await Promise.all(Array.from({ length: 8 }, () => routed('echo', 'https://api.ipify.org?format=json')));
    expect(peak).toBe(3);
  });
});

describe('direct()', () => {
  it('only works for clearnet flows', async () => {
    await expect(direct('bsc-read', 'https://bsc-testnet-rpc.publicnode.com', { userAgreed: true })).rejects.toBeInstanceOf(HostNotAllowed);
  });
});

describe('flow table', () => {
  it('routes every RPC, price and echo host through the mixnet', () => {
    for (const h of ['bsc-testnet-rpc.publicnode.com', 'bsc-testnet-dataseed.bnbchain.org', 'opbnb-testnet.publicnode.com', 'data-api.binance.vision', 'api.ipify.org']) {
      expect(ROUTED_HOSTS).toContain(h);
    }
  });
});

describe('balances()', () => {
  it('fails when the read fails, instead of showing a zero balance', async () => {
    setMixFetch(async () => new Response('bad gateway', { status: 502 }));
    const { balances } = await import('../src/core/wallet');
    await expect(balances('bsc', '0x0E77Cc008bB1e06093E2EC224D8ad4b4779F163F', [])).rejects.toBeTruthy();
  }, 30_000);
});
