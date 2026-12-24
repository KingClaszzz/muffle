// One proof transaction on BSC mainnet: a zero-value transfer to your own address, prepared, signed and broadcast
// through the mixnet, with the bypass check running. It costs gas only. Without --yes it stops before signing.
// The key comes from MUFFLE_MAINNET_KEY and is used for nothing else; the wallet itself stays on testnet.

import { mkdirSync, writeFileSync } from 'node:fs';
import { createPublicClient, formatEther, http, keccak256, type Hex, type LocalAccount } from 'viem';
import { bsc } from 'viem/chains';
import { routed } from '../core/net';
import { exitCountry, exitIp, exitNode } from '../core/services';
import { startTunnel, stopTunnel, tunnelState } from '../core/tunnel';
import { bypassCheckSupported, watchSockets } from './bypass';

// Reads and the broadcast go to different providers, as on testnet.
const READ = 'https://bsc-dataseed.bnbchain.org';
const SEND = 'https://bsc-rpc.publicnode.com';

export async function mainnetProof(account: LocalAccount, go: boolean, out: string): Promise<number> {
  const watch = watchSockets({ enforce: true });
  console.log('Starting the Nym tunnel...');
  await startTunnel();
  const st = tunnelState();
  console.log(`Tunnel ready in ${st.state === 'ready' ? (st.setupMs / 1000).toFixed(1) : '?'} s`);
  watch.setPhase('app');

  const client = createPublicClient({
    chain: bsc,
    transport: http(READ, { fetchFn: (url, init) => routed('bsc-mainnet-read', String(url), init), timeout: 90_000, retryCount: 1 }),
  });
  const ip = await exitIp();
  const [country, node] = await Promise.all([exitCountry().catch(() => undefined), exitNode(ip).catch(() => null)]);
  console.log(`Exit: ${ip}${country ? ` (${country})` : ''}${node ? `, Nym node ${node.nodeId}` : ''}`);

  // A plain transfer to an account costs 21,000 gas. Checked before preparing, because viem refuses to estimate for an empty account.
  const [balance, gasPrice] = await Promise.all([client.getBalance({ address: account.address }), client.getGasPrice()]);
  const maxFee = 21_000n * gasPrice;
  console.log(`Address ${account.address}, balance ${formatEther(balance)} BNB, this transaction costs about ${formatEther(maxFee)} BNB in gas.`);
  if (balance < maxFee) {
    console.error('Not enough BNB for the gas. Nothing was signed.');
    await stopTunnel();
    return 1;
  }
  if (!go) {
    console.log('Dry run: nothing was signed or sent. Add --yes to send it.');
    await stopTunnel();
    return 0;
  }

  const prepared = await client.prepareTransactionRequest({ account, chain: bsc, to: account.address, value: 0n });
  const raw = await account.signTransaction(prepared as Parameters<LocalAccount['signTransaction']>[0]);
  const hash = keccak256(raw);
  const t0 = performance.now();
  const res = await routed('bsc-mainnet-send', SEND, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [raw] }),
  });
  const j = (await res.json()) as { result?: Hex; error?: { message?: string } };
  if (j.error) throw new Error(`broadcast refused: ${j.error.message}`);
  const broadcastMs = Math.round(performance.now() - t0);
  console.log(`Broadcast through the mixnet in ${(broadcastMs / 1000).toFixed(1)} s: ${hash}`);
  const r = await client.waitForTransactionReceipt({ hash, timeout: 180_000, pollingInterval: 3_000 });
  const fee = r.gasUsed * r.effectiveGasPrice;
  console.log(`${r.status} in block ${r.blockNumber}, fee ${formatEther(fee)} BNB  https://bscscan.com/tx/${hash}`);

  const { rows, bypasses, blocked } = watch.finish();
  await stopTunnel();
  const result = !bypassCheckSupported() ? 'UNSUPPORTED' : bypasses.length ? 'FAIL' : 'PASS';
  mkdirSync(out, { recursive: true });
  writeFileSync(
    `${out}/mainnet-proof.json`,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        runtime: `Node ${process.versions.node} (${process.platform})`,
        chain: 'BSC mainnet (56)',
        what: 'A zero-value transfer to the sender, prepared with the read RPC, signed on this machine and broadcast to a different RPC, both through the Nym mixnet.',
        hash,
        url: `https://bscscan.com/tx/${hash}`,
        from: account.address,
        status: r.status,
        block: String(r.blockNumber),
        feeBnb: formatEther(fee),
        broadcastMs,
        readHost: new URL(READ).host,
        sendHost: new URL(SEND).host,
        exit: { ip, country, node },
        bypass: { result, rows, bypasses, blocked },
      },
      null,
      2,
    ) + '\n',
  );
  console.log(`Bypass check: ${result}. Wrote ${out}/mainnet-proof.json`);
  return r.status === 'success' && result === 'PASS' ? 0 : 1;
}
