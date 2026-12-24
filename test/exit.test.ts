import net from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { BlockedConnection, watchSockets } from '../src/cli/bypass';
import { routed, setMixFetch } from '../src/core/net';
import { findExit } from '../src/core/sendexit';
import { matchGateways } from '../src/core/services';
import type { SideTunnel } from '../src/core/tunnel';

const tunnel = () => ({ fetch: vi.fn(), tunnel: 'broadcast', setupMs: 1, alive: async () => true, close: vi.fn() }) as unknown as SideTunnel & { close: ReturnType<typeof vi.fn> };

describe('the exit of a broadcast', () => {
  it('skips the exit the reads use and one an earlier broadcast used, and closes those tunnels', async () => {
    const opened = [tunnel(), tunnel(), tunnel()];
    const ips = ['1.1.1.1', '2.2.2.2', '3.3.3.3'];
    let i = 0;
    const got = await findExit({ open: async () => opened[i++], ip: async (t) => ips[opened.indexOf(t as never)], readIp: async () => '1.1.1.1', used: new Set(['2.2.2.2']) });
    expect(got.ip).toBe('3.3.3.3');
    expect(opened.map((t) => t.close.mock.calls.length)).toEqual([1, 1, 0]);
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
