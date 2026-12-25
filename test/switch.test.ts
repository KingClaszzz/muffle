import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { unseal } from '../src/core/keystore';
import { routed } from '../src/core/net';
import type { SendExit } from '../src/core/sendexit';
import { SILENT_MS, SLOW_MS, switchExit } from '../src/core/switchexit';
import { OPEN_MS, openTunnel, startTunnel, stopTunnel, tunnelState } from '../src/core/tunnel';

const nym = vi.hoisted(() => ({
  setupMixTunnel: vi.fn(),
  disconnectMixTunnel: vi.fn(async () => {}),
  getTunnelState: vi.fn(async (): Promise<unknown> => ({ state: 'ready' })),
  mixFetch: vi.fn(async () => new Response('first')),
  newClient: vi.fn(),
}));
vi.mock('../src/core/nym', () => nym);

const ECHO = 'https://api.ipify.org';
const other = () => ({ fetch: vi.fn(async () => new Response('second')), tunnel: 'broadcast', setupMs: 1, status: async () => ({ state: 'ready' }), alive: async () => true, close: vi.fn(), ip: '2.2.2.2' }) as unknown as SendExit & { close: ReturnType<typeof vi.fn> };
const ask = async () => (await routed('echo', ECHO)).text();

let off = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  nym.disconnectMixTunnel.mockClear();
  nym.setupMixTunnel.mockReset().mockResolvedValue(undefined);
  nym.getTunnelState.mockReset().mockResolvedValue({ state: 'ready' });
});
afterEach(async () => {
  off();
  await stopTunnel();
  vi.useRealTimers();
});

it('a slow start gets a second tunnel next to it, and the late one is closed', async () => {
  let up = () => {};
  nym.setupMixTunnel.mockReturnValue(new Promise<void>((r) => (up = r)));
  const second = other();
  off = switchExit(async () => second);
  const started = startTunnel();
  const reply = ask();
  await vi.advanceTimersByTimeAsync(SLOW_MS + 10);
  expect(await reply).toBe('second');
  up();
  await started;
  expect(nym.disconnectMixTunnel).toHaveBeenCalledTimes(1);
  expect(second.close).not.toHaveBeenCalled();
  expect(await ask()).toBe('second');
});

it('a quick start never opens a second tunnel', async () => {
  const find = vi.fn(async () => other());
  off = switchExit(find);
  await startTunnel();
  expect(await ask()).toBe('first');
  await vi.advanceTimersByTimeAsync((SLOW_MS + SILENT_MS) * 3);
  expect(find).not.toHaveBeenCalled();
});

it('a tunnel that dies later is replaced, and waiting requests go through the new one', async () => {
  off = switchExit(async () => other());
  await startTunnel();
  expect(await ask()).toBe('first');
  nym.getTunnelState.mockResolvedValue({ state: 'failed', reason: { kind: 'exit_silent' } });
  await vi.advanceTimersByTimeAsync(3_010);
  expect(tunnelState().state).toBe('ready');
  expect(await ask()).toBe('second');
});

it('an exit that stops answering in the middle of a session is replaced, and the hanging request is answered', async () => {
  const find = vi.fn(async () => other());
  off = switchExit(find);
  await startTunnel();
  expect(await ask()).toBe('first');
  await vi.advanceTimersByTimeAsync(SILENT_MS * 5);
  expect(find).not.toHaveBeenCalled(); // idle is not silent
  nym.mixFetch.mockReturnValueOnce(new Promise(() => {}));
  const reply = ask();
  await vi.advanceTimersByTimeAsync(SILENT_MS + 10);
  expect(await reply).toBe('second');
});

it('exits that keep dying after one reply are replaced five times, not forever', async () => {
  const once = () => vi.fn().mockResolvedValueOnce(new Response('ok')).mockRejectedValue(new Error('dead'));
  const find = vi.fn(async () => ({ ...other(), fetch: once() }) as unknown as SendExit);
  off = switchExit(find);
  await startTunnel();
  nym.mixFetch.mockReset().mockResolvedValueOnce(new Response('ok')).mockRejectedValue(new Error('dead'));
  for (let i = 0; i < 100; i++) {
    await ask().catch(() => {});
    await vi.advanceTimersByTimeAsync(SILENT_MS / 2);
  }
  expect(find).toHaveBeenCalledTimes(5);
  nym.mixFetch.mockReset().mockImplementation(async () => new Response('first'));
});

it('says so once when no exit can be reached at all, and sends nothing direct', async () => {
  const direct = vi.spyOn(globalThis, 'fetch');
  nym.setupMixTunnel.mockRejectedValue(new Error('no route'));
  const find = vi.fn(async () => {
    throw new Error('none');
  });
  off = switchExit(find);
  await startTunnel().catch(() => {});
  await vi.advanceTimersByTimeAsync(SLOW_MS * 4);
  expect(tunnelState()).toEqual({ state: 'failed', error: 'no route', final: true });
  expect(find).toHaveBeenCalledTimes(3); // the last one after a pause
  expect(direct).not.toHaveBeenCalled();
});

it('a broadcast never leaves from the exit the reads moved to, or from the one they had before', async () => {
  vi.resetModules();
  const ips = ['9.9.9.1', '9.9.9.2', '9.9.9.1', '9.9.9.2', '9.9.9.3'];
  const asked: string[] = [];
  vi.doMock('../src/core/services', () => ({ exitIp: async (via?: unknown) => (via ? asked[asked.push(ips[asked.length + 2]) - 1] : main) }));
  let main = '9.9.9.1';
  const tunnel = await import('../src/core/tunnel');
  vi.spyOn(tunnel, 'openTunnel').mockImplementation(async () => other());
  const { readExit, takeSendExit } = await import('../src/core/sendexit');
  tunnel.useAsMain(other());
  expect(await readExit()).toBe('9.9.9.1');
  main = '9.9.9.2';
  tunnel.useAsMain(other());
  expect(await readExit()).toBe('9.9.9.2');
  expect((await takeSendExit()).ip).toBe('9.9.9.3');
  expect(asked).toEqual(['9.9.9.1', '9.9.9.2', '9.9.9.3']);
  await tunnel.stopTunnel();
  vi.doUnmock('../src/core/services');
});

it('a second tunnel that hangs is given up on, and closed if it comes up late', async () => {
  let up = () => {};
  const client = { setupMixTunnel: () => new Promise<void>((r) => (up = r)), disconnectMixTunnel: vi.fn(async () => {}) };
  nym.newClient.mockResolvedValue(client);
  const opening = expect(openTunnel()).rejects.toThrow('did not come up');
  await vi.advanceTimersByTimeAsync(OPEN_MS + 10);
  await opening;
  expect(client.disconnectMixTunnel).not.toHaveBeenCalled();
  up();
  await vi.advanceTimersByTimeAsync(1);
  expect(client.disconnectMixTunnel).toHaveBeenCalledTimes(1);
});

it('a damaged saved wallet is called damaged, not a wrong password', async () => {
  await expect(unseal({} as never, 'password')).rejects.toThrow('damaged');
});
