import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CSP } from '../src/core/csp';
import { ROUTED_HOSTS } from '../src/core/flows';
import { seal, unseal } from '../src/core/keystore';
import { median, percentile, renderReport } from '../src/core/report';
import { assertTestnet } from '../src/core/chains';
import { LOG_RANGE } from '../src/core/wallet';
import { classify } from '../src/web/ledger';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(p) ? [p] : [];
  });
}

describe('no direct network calls outside net.ts', () => {
  // The two leak tests open direct connections on purpose, to prove the CSP and the socket lock block them.
  const allowed = [join('src', 'core', 'net.ts'), join('src', 'web', 'leaktest.ts'), join('src', 'web', 'guard.ts'), join('src', 'cli', 'leaknode.ts')];
  const banned = /\bfetch\(|XMLHttpRequest|new WebSocket\(|new EventSource\(|sendBeacon\(/;
  for (const f of files('src')) {
    if (allowed.some((a) => f.endsWith(a))) continue;
    it(f, () => {
      const lines = readFileSync(f, 'utf8').split('\n').filter((l) => banned.test(l) && !/^\s*(\/\/|\*)/.test(l));
      expect(lines).toEqual([]);
    });
  }
});

describe('CSP', () => {
  it('never allows a direct connection to a routed host', () => {
    const connect = CSP.split('; ').find((d) => d.startsWith('connect-src'))!;
    for (const h of ROUTED_HOSTS) expect(connect).not.toContain(h);
    // The only wildcard allowed is Nym's gateway WebSocket port; every routed host is https on 443.
    const sources = connect.split(' ').slice(1);
    expect(sources.filter((s) => s.includes('*'))).toEqual(['wss://*:9001']);
    expect(sources).not.toContain('https:');
    expect(sources).not.toContain('wss:');
  });

  it('is the header vercel.json sends', () => {
    const v = JSON.parse(readFileSync('vercel.json', 'utf8'));
    const all = v.headers.flatMap((h: { headers: { key: string; value: string }[] }) => h.headers);
    expect(all.find((h: { key: string }) => h.key === 'Content-Security-Policy')?.value).toBe(CSP);
  });

  // Each broadcast loads the Nym client again. If the browser had to ask the page host for it, the host would see the
  // user's own address at the moment of every transaction.
  it('comes with an immutable cache for the built files, so a broadcast does not contact the page host', () => {
    const v = JSON.parse(readFileSync('vercel.json', 'utf8'));
    const assets = v.headers.find((h: { source: string }) => h.source === '/assets/(.*)');
    expect(assets.headers[0]).toEqual({ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' });
  });
});

// PBKDF2 at 600k iterations is slow on purpose: each seal or unseal takes about a second, more on a busy machine.
describe('keystore', { timeout: 30_000 }, () => {
  const key = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as const; // a well-known Hardhat test key
  it('round-trips with the right password', async () => {
    const s = await seal(key, 'correct horse');
    expect(s.data).not.toContain(key.slice(2, 12));
    expect(await unseal(s, 'correct horse')).toBe(key);
  });
  it('fails with the wrong password', async () => {
    const s = await seal(key, 'correct horse');
    await expect(unseal(s, 'wrong horse!')).rejects.toThrow('Wrong password.');
  });
  it('refuses short passwords', async () => {
    await expect(seal(key, 'short')).rejects.toThrow();
  });
});

describe('testnet only', () => {
  it('refuses BSC mainnet', () => {
    expect(() => assertTestnet(56)).toThrow();
    expect(() => assertTestnet(97)).not.toThrow();
    expect(() => assertTestnet(5611)).not.toThrow();
  });
});

describe('report', () => {
  it('takes medians', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(3);
    expect(median([])).toBeNull();
  });

  it('takes nearest-rank p95', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(percentile(twenty, 0.95)).toBe(19);
    expect(percentile([7], 0.95)).toBe(7);
    expect(percentile([3, 1, 2], 0.95)).toBe(3);
    expect(percentile([], 0.95)).toBeNull();
  });
  it('renders the four parts Nym asks for and flags clearnet flows', () => {
    const md = renderReport({
      runtime: 'Node test', mixFetch: '0', at: 'now', setupMs: 1000, firstRequestMs: 2000, requests: { 'bsc-read': 2 },
      sourceIp: { mixnet: '198.51.100.1', direct: '203.0.113.7', exitCountry: 'DE' },
      bypass: { mechanism: 'm', rows: [{ phase: 'app', host: 'x:443', connections: 1 }], result: 'FAIL', bypasses: ['x:443'], limits: ['l'] },
      latency: [{ flow: 'bsc-read', call: 'eth_blockNumber', mixnetMs: [1000, 3000], directMs: [100] }],
      txs: [],
    });
    for (const h of ['## 1. Outbound flows', '## 2. Source IP', '## 3. Bypass check', '## 4. Latency']) expect(md).toContain(h);
    expect(md).toContain('**FAIL**');
    expect(md).toContain('the addresses differ');
    expect(md).toContain('| BSC testnet read RPC | eth_blockNumber | 2.00 s | 3.00 s | 0.10 s | 0.10 s | 2 |');
  });
});

describe('log reads', () => {
  it('keep each BSC testnet query under the read RPC cap of 10,000 blocks', () => {
    expect(LOG_RANGE.bsc).toBeLessThan(10_000n);
  });
});

describe('connection ledger', () => {
  const self = 'http://127.0.0.1:4173';
  it('marks a routed host reached directly as a leak', () => {
    expect(classify('https://bsc-testnet-rpc.publicnode.com/', self)?.kind).toBe('leak');
    expect(classify('https://bsc-testnet-rpc.publicnode.com/img', self, true)?.kind).toBe('blocked');
  });
  it('accepts the page, and direct flows by design', () => {
    expect(classify(`${self}/assets/a.js`, self)?.kind).toBe('page');
    expect(classify('https://validator.nymtech.net/api/v1/nym-nodes', self)?.kind).toBe('direct');
    expect(classify('https://api4.ipify.org/?format=json', self)?.kind).toBe('direct');
  });
  it('flags hosts outside the flow table and skips data: URLs', () => {
    expect(classify('https://example.com/x', self)?.kind).toBe('unknown');
    expect(classify('data:image/png;base64,AA', self)).toBeNull();
  });
});

describe('muffle rpc CORS', () => {
  it('serves wallet extensions, not web pages', async () => {
    const { walletOrigin } = await import('../src/cli/rpc');
    expect(walletOrigin('chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn')).toBe(true);
    expect(walletOrigin('moz-extension://abc')).toBe(true);
    expect(walletOrigin('https://evil.example')).toBe(false);
    expect(walletOrigin(undefined)).toBe(false);
  });
});

describe('exit check and UDP bypass', () => {
  it('finds the Nym node that owns the exit address', async () => {
    const { matchExit } = await import('../src/core/services');
    const nodes = [{ node_id: 1867, description: { host_information: { ip_address: ['31.97.111.152'], hostname: 'nym-exit.example' }, declared_role: { exit_ipr: true } } }];
    expect(matchExit(nodes, '31.97.111.152')).toEqual({ nodeId: 1867, hostname: 'nym-exit.example', exitIpr: true });
    expect(matchExit(nodes, '203.0.113.7')).toBeNull();
  });
  it('flags a UDP socket opened after setup', async () => {
    const { watchSockets } = await import('../src/cli/bypass');
    const dgram = await import('node:dgram');
    const w = watchSockets();
    w.setPhase('app');
    dgram.createSocket('udp4').close();
    expect(w.finish().bypasses).toEqual(['UDP socket']);
  });
});
