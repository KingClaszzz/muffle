#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { isAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { depositToOpbnb } from '../core/bridge';
import { CHAINS, type ChainKey } from '../core/chains';
import { bnbUsd, gatewayHosts } from '../core/services';
import { onTunnel, startTunnel, stopTunnel, tunnelState } from '../core/tunnel';
import { balances, receipt, send, tokenInfo, type Token } from '../core/wallet';
import { agentCheck, runMcp } from './agent';
import { watchSockets } from './bypass';
import { leakTestNode } from './leaknode';
import { mainnetProof } from './mainnet';
import { runReport } from './report';
import { serveRpc } from './rpc';
import { serveApp } from './serve';

const HELP = `muffle: a BNB Chain testnet wallet whose every request goes through the Nym mixnet

  muffle balance [address] [--chain bsc|opbnb] [--token 0x..]
  muffle send --to 0x.. --amount 0.001 [--chain bsc|opbnb] [--token 0x..]
  muffle bridge --amount 0.0001                   move tBNB from BSC testnet to opBNB testnet
  muffle rpc [--chain bsc|opbnb] [--port 8545]     JSON-RPC on 127.0.0.1 for any wallet or agent
  muffle serve [--port 4173]                      the web wallet from 127.0.0.1
  muffle report [--runs 5] [--baseline] [--send]  write evidence/routing-report.md
  muffle mainnet-proof [--yes]                    one zero-value BSC mainnet transfer to yourself, key from MUFFLE_MAINNET_KEY
  muffle leak-test                                six direct paths tried with the socket lock on, then off
  muffle mcp                                      BNB Chain's MCP server on stdio, every request through the mixnet
  muffle agent-check [--send] [--register]        call that server's tools like an agent; write evidence/agent-report.md

The signing key is read from MUFFLE_TEST_KEY (environment or .env.local). Testnet only, except mainnet-proof.
Add --verbose to see the Nym client's own log lines.`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    chain: { type: 'string', default: 'bsc' },
    to: { type: 'string' },
    amount: { type: 'string' },
    token: { type: 'string' },
    port: { type: 'string' },
    runs: { type: 'string', default: '5' },
    baseline: { type: 'boolean', default: false },
    send: { type: 'boolean', default: false },
    verbose: { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
    register: { type: 'boolean', default: false }, // mints a new ERC-8004 agent on BSC testnet each time
    out: { type: 'string', default: 'evidence' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

// The Nym client logs every handshake step; keep the CLI output readable unless asked.
if (!values.verbose) {
  const noisy = /^\[(smolmix|ipr)\]|^Websocket to|cryptographic keys|registration with gateway|storage will not use|^\[mix-tunnel/;
  for (const k of ['log', 'info', 'warn', 'debug'] as const) {
    const orig = console[k].bind(console);
    console[k] = (...a: unknown[]) => (typeof a[0] === 'string' && noisy.test(a[0]) ? undefined : orig(...a));
  }
}

if (existsSync('.env.local')) process.loadEnvFile('.env.local');

const chain = values.chain as ChainKey;
if (!(chain in CHAINS)) fail(`--chain must be bsc or opbnb`);

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

function account() {
  const k = process.env.MUFFLE_TEST_KEY?.trim();
  if (!k || !/^0x[0-9a-fA-F]{64}$/.test(k)) fail('Set MUFFLE_TEST_KEY to a 0x-prefixed 32-byte testnet private key.');
  return privateKeyToAccount(k as Hex);
}

async function ready() {
  process.stdout.write('Starting the Nym tunnel... ');
  await startTunnel();
  const s = tunnelState();
  console.log(s.state === 'ready' ? `ready in ${(s.setupMs / 1000).toFixed(1)} s` : s.state);
}

async function tokens(): Promise<Token[]> {
  if (!values.token) return [];
  if (!isAddress(values.token)) fail('--token must be an address');
  return [await tokenInfo(chain, values.token)];
}

const cmd = positionals[0];
if (!cmd || values.help) {
  console.log(HELP);
  process.exit(0);
}

switch (cmd) {
  case 'balance': {
    const owner = (positionals[1] ?? account().address) as Address;
    if (!isAddress(owner)) fail('not an address');
    await ready();
    const [list, price] = await Promise.all([tokens().then((t) => balances(chain, owner, t)), bnbUsd()]);
    console.log(`${CHAINS[chain].name}  ${owner}`);
    for (const b of list) console.log(`  ${b.formatted.padStart(24)} ${b.symbol}${b.address ? '' : `  (about $${(Number(b.formatted) * price).toFixed(2)} at mainnet price)`}`);
    await stopTunnel();
    process.exit(0);
  }
  case 'send': {
    if (!values.to || !isAddress(values.to) || !values.amount) fail('send needs --to <address> and --amount <number>');
    const acct = account();
    await ready();
    const [token] = await tokens();
    const hash = await send({ chain, account: acct, to: values.to, amount: values.amount, token });
    console.log(`Broadcast through the mixnet: ${hash}`);
    const r = await receipt(chain, hash);
    console.log(`${r.status} in block ${r.blockNumber}  ${CHAINS[chain].explorer}/tx/${hash}`);
    await stopTunnel();
    process.exit(0);
  }
  case 'bridge': {
    if (!values.amount) fail('bridge needs --amount <tBNB>');
    const acct = account();
    await ready();
    const hash = await depositToOpbnb(acct, values.amount);
    console.log(`Deposit sent through the mixnet: ${hash}`);
    const r = await receipt('bsc', hash);
    console.log(`${r.status} in BSC testnet block ${r.blockNumber}. The tBNB shows up on opBNB testnet at the same address in a few minutes.`);
    await stopTunnel();
    process.exit(0);
  }
  case 'rpc': {
    const port = Number(values.port ?? 8545);
    const watch = watchSockets({ enforce: true });
    await ready();
    watch.setPhase('app');
    watch.allowGateways(await gatewayHosts());
    serveRpc(chain, port);
    // The main tunnel cannot be replaced inside a process (a mix-fetch limit), so a dead exit means starting muffle rpc again.
    onTunnel((s) => {
      if (s.state !== 'failed') return;
      console.error(`The mixnet tunnel failed: ${s.error}. Nothing more is forwarded. Start muffle rpc again for a new tunnel.`);
      process.exit(1);
    });
    console.log(`JSON-RPC for ${CHAINS[chain].name} (chain id ${CHAINS[chain].chain.id}) at http://127.0.0.1:${port}`);
    console.log('Every call goes through the mixnet, and every broadcast leaves from an exit of its own. Point MetaMask (custom network), Foundry (--rpc-url) or an agent at it.');
    break;
  }
  case 'serve': {
    const port = Number(values.port ?? 4173);
    serveApp('dist', port);
    console.log(`Muffle at http://127.0.0.1:${port}. No third-party host serves the page in this mode.`);
    break;
  }
  case 'report': {
    const code = await runReport({
      runs: Math.max(1, Number(values.runs)),
      baseline: values.baseline,
      send: values.send,
      account: process.env.MUFFLE_TEST_KEY ? account() : undefined,
      out: values.out,
    });
    process.exit(code);
  }
  case 'mainnet-proof': {
    const k = process.env.MUFFLE_MAINNET_KEY?.trim();
    if (!k || !/^0x[0-9a-fA-F]{64}$/.test(k)) fail('Set MUFFLE_MAINNET_KEY to the 0x-prefixed private key of a fresh BSC mainnet address holding a little BNB for gas.');
    process.exit(await mainnetProof(privateKeyToAccount(k as Hex), values.yes, values.out));
  }
  case 'leak-test':
    process.exit(await leakTestNode(values.out));
  case 'mcp':
    await runMcp(process.env.MUFFLE_AGENT_LOG);
    break;
  case 'agent-check': {
    const key = process.env.MUFFLE_TEST_KEY ? (account(), process.env.MUFFLE_TEST_KEY.trim() as Hex) : null; // account() checks the format
    if (!key && (values.send || values.register)) fail('agent-check --send and --register need MUFFLE_TEST_KEY.');
    process.exit(await agentCheck(key, values.send, values.register, values.out));
  }
  default:
    console.log(HELP);
    process.exit(1);
}
