import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { routeFor } from '../src/cli/agent';
import { BlockedConnection, connectTarget, watchSockets } from '../src/cli/bypass';

const rpc = (method: string) => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] });

describe('BNB Chain MCP routing', () => {
  it('sends reads to the read RPC and transactions to the broadcast RPCs', () => {
    expect(routeFor('https://data-seed-prebsc-1-s1.binance.org:8545', rpc('eth_getBalance'))).toEqual({ to: 'read', flow: 'bsc-read', url: 'https://bsc-testnet-rpc.publicnode.com' });
    expect(routeFor('https://data-seed-prebsc-1-s1.binance.org:8545', rpc('eth_sendRawTransaction'))).toEqual({ to: 'send', chain: 'bsc' });
    expect(routeFor('https://opbnb-testnet-rpc.bnbchain.org', rpc('eth_call'))).toMatchObject({ to: 'read', flow: 'opbnb-read' });
    expect(routeFor('https://bsc-dataseed.binance.org', rpc('eth_blockNumber'))).toMatchObject({ to: 'read', flow: 'bsc-mainnet-read' });
  });
  it('refuses mainnet broadcasts, batched broadcasts and hosts outside the table', () => {
    expect(routeFor('https://bsc-dataseed.binance.org', rpc('eth_sendRawTransaction')).to).toBe('refuse');
    expect(routeFor('https://data-seed-prebsc-1-s1.binance.org:8545', `[${rpc('eth_call')},${rpc('eth_sendRawTransaction')}]`).to).toBe('refuse');
    expect(routeFor('https://eth.llamarpc.com', rpc('eth_getBalance')).to).toBe('refuse');
    expect(routeFor('https://gnfd-testnet-sp1.bnbchain.org/', undefined).to).toBe('refuse');
  });
  it("lets the Nym client read nym-api", () => {
    expect(routeFor('https://validator.nymtech.net/api/v1/epoch/key-rotation-info', undefined).to).toBe('nym-api');
  });
});

describe('socket lock', () => {
  it('reads host and port from every form of Socket#connect', () => {
    expect(connectTarget([{ host: 'a.example', port: 443 }])).toBe('a.example:443');
    expect(connectTarget([[{ host: 'b.example', port: '8545' }, () => {}]])).toBe('b.example:8545');
    expect(connectTarget([443, 'c.example'])).toBe('c.example:443');
    expect(connectTarget([{ path: '\\\\.\\pipe\\x' }])).toBeNull();
  });
  it('blocks a connect once the app phase starts, and restores Node afterwards', async () => {
    const original = net.Socket.prototype.connect;
    const w = watchSockets({ enforce: true });
    w.setPhase('app');
    const err = await new Promise<Error>((resolve) => net.connect({ host: '192.0.2.1', port: 9 }).on('error', resolve));
    expect(err).toBeInstanceOf(BlockedConnection);
    expect(w.finish().blocked).toEqual(['192.0.2.1:9']);
    expect(net.Socket.prototype.connect).toBe(original);
  });
});
