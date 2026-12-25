import net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BlockedConnection, watchSockets } from '../src/cli/bypass';
import { routed, setMixFetch } from '../src/core/net';
import { ANSWER_MS, findExit, LATE_MS } from '../src/core/sendexit';
import { matchGateways } from '../src/core/services';
import { SILENT_MS, switchExit } from '../src/core/switchexit';
import { stopTunnel, tunnelState, useAsMain, type SideTunnel } from '../src/core/tunnel';

const tunnel = () => ({ fetch: vi.fn(), tunnel: 'broadcast', setupMs: 1, status: async () => ({ state: 'ready' }), alive: async () => true, close: vi.fn() }) as unknown as SideTunnel & { close: ReturnType<typeof vi.fn> };

describe('the exit of a broadcast', () => {
  it('skips the exit the reads use and one an earlier broadcast used, and closes those tunnels', async () => {
    const opened = [tunnel(), tunnel(), tunnel()];
    const ips = ['1.1.1.1', '2.2.2.2', '3.3.3.3'];
    let i = 0;
    const got = await findExit({ open: async () => opened[i++], ip: async (t) => ips[opened.indexOf(t as never)], readIp: async () => '1.1.1.1', used: new Set(['2.2.2.2']) });
    expect(got.ip).toBe('3.3.3.3');
    expect(opened.map((t) => t.close.mock.calls.length)).toEqual([1, 1, 0]);
  });

  it('moves on to the next exit when one does not answer in time', async () => {
    vi.useFakeTimers();
    const opened = [tunnel(), tunnel()];
    let i = 0;
    const got = findExit({ open: async () => opened[i++], ip: (t) => (t === opened[0] ? new Promise(() => {}) : Promise.resolve('3.3.3.3')), readIp: async () => '1.1.1.1', used: new Set() });
    await vi.advanceTimersByTimeAsync(ANSWER_MS + 10);
    vi.useRealTimers();
    expect((await got).ip).toBe('3.3.3.3');
    expect(opened.map((t) => t.close.mock.calls.length)).toEqual([1, 0]);
  });

  it('opens the next one next to an exit that is slow to come up, and closes the one that is not used', async () => {
    vi.useFakeTimers();
    const opened = [tunnel(), tunnel()];
    let i = 0;
    const open = () => (i++ === 0 ? new Promise<SideTunnel>((r) => setTimeout(() => r(opened[0]), LATE_MS + 5_000)) : Promise.resolve(opened[1]));
    const got = findExit({ open, ip: async (t) => (t === opened[0] ? '2.2.2.2' : '3.3.3.3'), readIp: async () => '1.1.1.1', used: new Set() });
    await vi.advanceTimersByTimeAsync(LATE_MS + 10);
    expect((await got).ip).toBe('3.3.3.3');
    await vi.advanceTimersByTimeAsync(10_000);
    vi.useRealTimers();
    expect(opened.map((t) => t.close.mock.calls.length)).toEqual([1, 0]);
  });

  it('sends nothing when no separate exit is found', async () => {
    const t = tunnel();
    await expect(findExit({ open: async () => t, ip: async () => '1.1.1.1', readIp: async () => '1.1.1.1', used: new Set() })).rejects.toThrow('nothing was sent');
    expect(t.close).toHaveBeenCalledTimes(3);
  });

  it('uses the given tunnel, not the main one, and still checks the host', async () => {
    const main = vi.fn(async () => new Response('{}'));
    const side = vi.fn(async () => new Response('{}'));
    setMixFetch(main);
    await routed('bsc-send', 'https://bsc-testnet.bnbchain.org', { method: 'POST', body: '{}' }, { fetch: side, tunnel: 'broadcast' });
    expect([main.mock.calls.length, side.mock.calls.length]).toEqual([0, 1]);
    await expect(routed('bsc-send', 'https://evil.example', {}, { fetch: side, tunnel: 'broadcast' })).rejects.toThrow('not a destination');
    setMixFetch(null);
  });
});

describe('gateways a broadcast tunnel may reach', () => {
  it('are the entry gateways with a TLS WebSocket port in nym-api', () => {
    const node = (hostname: string | null, wss_port: number | null, entry = true) => ({ node_id: 1, description: { mixnet_websockets: { wss_port }, host_information: { hostname }, declared_role: { entry } } });
    expect(matchGateways([node('Gate.example', 9001), node(null, 9001), node('b.example', null), node('c.example', 9001, false)])).toEqual(['gate.example:9001']);
  });
  it('are the only new hosts the lock lets through', async () => {
    const w = watchSockets({ enforce: true });
    w.setPhase('app');
    w.allowGateways(['192.0.2.1:9001']);
    const ok = net.connect({ host: '192.0.2.1', port: 9001 }).on('error', () => {});
    const err = await new Promise<Error>((resolve) => net.connect({ host: '192.0.2.1', port: 443 }).on('error', resolve));
    ok.destroy();
    expect(err).toBeInstanceOf(BlockedConnection);
    const f = w.finish();
    expect(f.blocked).toEqual(['192.0.2.1:443']);
    expect(f.bypasses).toEqual([]);
  });
});

describe('a main exit that never answers', () => {
  const ECHO = 'https://api.ipify.org';
  let off = () => {};
  afterEach(async () => {
    off();
    await stopTunnel();
    vi.useRealTimers();
  });
  const start = (fetch: () => Promise<Response>, next: SideTunnel | null) => {
    vi.useFakeTimers();
    const find = vi.fn(async () => {
      if (!next) throw new Error('none');
      return { ...next, ip: '2.2.2.2' };
    });
    off = switchExit(find);
    const first = { ...tunnel(), fetch } as unknown as SideTunnel & { close: ReturnType<typeof vi.fn> };
    useAsMain(first);
    return { first, find };
  };
  const good = () => ({ ...tunnel(), fetch: vi.fn(async () => new Response('ok')) }) as unknown as SideTunnel & { close: ReturnType<typeof vi.fn> };

  it('is replaced, and the waiting request is sent again through the new one', async () => {
    const next = good();
    const { first } = start(() => new Promise(() => {}), next);
    const reply = routed('echo', ECHO);
    await vi.advanceTimersByTimeAsync(SILENT_MS + 10);
    expect(await (await reply).text()).toBe('ok');
    expect(next.fetch).toHaveBeenCalledTimes(1);
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(tunnelState().state).toBe('ready');
  });

  it('does not hold up another tunnel, even with every slot taken', async () => {
    const { first } = start(() => new Promise(() => {}), null);
    for (let i = 0; i < 5; i++) void routed('echo', ECHO).catch(() => {});
    await vi.advanceTimersByTimeAsync(1);
    const side = good();
    expect((await routed('echo', ECHO, undefined, side)).status).toBe(200);
    useAsMain(good()); // releases the five
    expect(first.close).toHaveBeenCalledTimes(1);
  });

  it('is kept when it did answer', async () => {
    const { first, find } = start(async () => new Response('ok'), good());
    await routed('echo', ECHO);
    await vi.advanceTimersByTimeAsync(SILENT_MS * 2);
    expect(find).not.toHaveBeenCalled();
    expect(first.close).not.toHaveBeenCalled();
  });

  it('is kept when it wakes up while the other tunnel opens', async () => {
    let answer = (_: Response) => {};
    const next = good();
    const { first, find } = start(() => new Promise((r) => (answer = r)), next);
    find.mockImplementation(async () => {
      answer(new Response('late'));
      await reply;
      return { ...next, ip: '2.2.2.2' };
    });
    const reply = routed('echo', ECHO);
    await vi.advanceTimersByTimeAsync(SILENT_MS + 10);
    expect(next.close).toHaveBeenCalledTimes(1);
    expect(first.close).not.toHaveBeenCalled();
  });

  it('sends nothing direct when no other exit answers either', async () => {
    const direct = vi.spyOn(globalThis, 'fetch');
    const { first } = start(() => new Promise(() => {}), null);
    void routed('echo', ECHO).catch(() => {});
    await vi.advanceTimersByTimeAsync(SILENT_MS * 2);
    expect(first.close).not.toHaveBeenCalled();
    expect(direct).not.toHaveBeenCalled();
  });
});
