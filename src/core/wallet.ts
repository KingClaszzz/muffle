import {
  encodeFunctionData,
  erc20Abi,
  formatUnits,
  keccak256,
  parseAbi,
  parseUnits,
  type Address,
  type ContractFunctionParameters,
  type Hex,
  type LocalAccount,
  type TransactionReceipt,
} from 'viem';
import { CHAINS, reader, type ChainKey } from './chains';
import type { FlowId } from './flows';
import { routed } from './net';
import { broadcasts, prepareSendExit, readExit, takeSendExit } from './sendexit';

export type Token = { chain: ChainKey; address: Address; symbol: string; decimals: number };

export type Balance = { symbol: string; address: Address | null; raw: bigint; decimals: number; formatted: string };

const MULTICALL3: Address = '0xcA11bde05977b3631167028862bE2a173976CA11';
const multicallAbi = parseAbi(['function getEthBalance(address addr) view returns (uint256 balance)']);

/** Native and token balances in one eth_call through Multicall3. */
export async function balances(chain: ChainKey, owner: Address, tokens: Token[]): Promise<Balance[]> {
  const c = reader(chain);
  const list = tokens.filter((t) => t.chain === chain);
  const res = await c.multicall({
    allowFailure: true,
    multicallAddress: MULTICALL3,
    contracts: [
      { address: MULTICALL3, abi: multicallAbi, functionName: 'getEthBalance', args: [owner] },
      ...list.map((t) => ({ address: t.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] })),
    ] as ContractFunctionParameters[],
  });
  // With allowFailure, a failed request marks every call failed instead of throwing. Showing that as 0 would be a lie.
  if (res[0].status !== 'success') throw res[0].error;
  const native = res[0].result as bigint;
  return [
    { symbol: 'tBNB', address: null, raw: native, decimals: 18, formatted: formatUnits(native, 18) },
    ...list.map((t, i) => {
      const r = res[i + 1];
      const raw = r.status === 'success' ? (r.result as bigint) : 0n;
      return { symbol: t.symbol, address: t.address, raw, decimals: t.decimals, formatted: formatUnits(raw, t.decimals) };
    }),
  ];
}

/** Read a BEP-20's symbol and decimals in one call, to add it to the wallet. */
export async function tokenInfo(chain: ChainKey, address: Address): Promise<Token> {
  const c = reader(chain);
  const [symbol, decimals] = await c.multicall({
    allowFailure: false,
    multicallAddress: MULTICALL3,
    contracts: [
      { address, abi: erc20Abi, functionName: 'symbol' },
      { address, abi: erc20Abi, functionName: 'decimals' },
    ],
  });
  return { chain, address, symbol, decimals };
}

/** Why an amount cannot be sent, or null. Compared in wei, the way it will be signed, not as rounded decimals. */
export function amountError(amount: string, have?: Balance): string | null {
  if (!amount) return null;
  if (!/^\d*\.?\d+$/.test(amount)) return 'Use digits and a dot, like 0.001.';
  const decimals = have?.decimals ?? 18;
  if ((amount.split('.')[1]?.length ?? 0) > decimals) return `Use at most ${decimals} digits after the dot.`;
  const raw = parseUnits(amount, decimals);
  if (raw === 0n) return 'Enter an amount above zero.';
  if (have && raw > have.raw) return 'That is more than this wallet holds.';
  return null;
}

export type Step = 'prepare' | 'sign' | 'broadcast';
export type Call = { to: Address; data?: Hex; value?: bigint };

/**
 * Prepare with the read RPC, sign on this device, then send the raw transaction to every broadcast RPC at once.
 * The read provider never sees the signed transaction leave, one broadcast provider being down does not matter, and the
 * broadcast leaves from a Nym exit of its own (sendexit.ts), so the two sides cannot be matched by address either.
 */
export async function write(chain: ChainKey, account: LocalAccount, call: Call, onStep?: (s: Step) => void): Promise<Hex> {
  onStep?.('prepare');
  // Asked in the same batch, so it costs no extra trip. The RPC fills in a transaction the wallet cannot pay for without a
  // word, and the refusal would only come from the broadcast, after a new exit was opened and used.
  const [prepared, have] = await Promise.all([
    reader(chain).prepareTransactionRequest({ account, chain: CHAINS[chain].chain, ...call }),
    reader(chain).getBalance({ address: account.address }),
  ]);
  if (have < (call.value ?? 0n) + prepared.gas * (prepared.maxFeePerGas ?? prepared.gasPrice ?? 0n)) throw new Error('insufficient funds for gas and value');
  onStep?.('sign');
  const raw = await account.signTransaction(prepared as Parameters<LocalAccount['signTransaction']>[0]);
  onStep?.('broadcast');
  return broadcast(chain, raw);
}

export type SendInput = { chain: ChainKey; account: LocalAccount; to: Address; amount: string; token?: Token; onStep?: (s: Step) => void };

export function send({ chain, account, to, amount, token, onStep }: SendInput): Promise<Hex> {
  const call: Call = token
    ? { to: token.address, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, parseUnits(amount, token.decimals)] }) }
    : { to, value: parseUnits(amount, 18) };
  return write(chain, account, call, onStep);
}

const mintAbi = parseAbi(['function mint(address to, uint256 amount)']);

/** Mint Muffle Test Token to this wallet. The contract lets anyone mint up to 1,000 per call. */
export function mintTest(token: Token, account: LocalAccount, amount: string, onStep?: (s: Step) => void): Promise<Hex> {
  const data = encodeFunctionData({ abi: mintAbi, functionName: 'mint', args: [account.address, parseUnits(amount, token.decimals)] });
  return write(token.chain, account, { to: token.address, data }, onStep);
}

export const broadcast = (chain: ChainKey, raw: Hex): Promise<Hex> => broadcastTo(CHAINS[chain].sendFlow, CHAINS[chain].sendUrls, raw);

export async function broadcastTo(flow: FlowId, urls: string[], raw: Hex): Promise<Hex> {
  const exit = await takeSendExit();
  const readIp = await readExit(); // asked before anything is sent: a failure here must not make a sent transaction look failed
  const hash = keccak256(raw);
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [raw] });
  const sent = urls.map(async (url) => {
    const res = await routed(flow, url, { method: 'POST', headers: { 'content-type': 'application/json' }, body }, exit);
    const j = (await res.json()) as { error?: { message?: string } };
    // A second provider that already has the transaction from the first is not a failure.
    if (j.error && !/already known|already imported/i.test(j.error.message ?? '')) throw new Error(j.error.message ?? 'broadcast failed');
  });
  Promise.allSettled(sent).then(() => exit.close());
  try {
    await Promise.any(sent); // one provider is enough, so a slow or dead one holds nobody up
  } catch (err) {
    throw (err as AggregateError).errors[0];
  }
  broadcasts.push({ hash, flow, readExit: readIp, sendExit: exit.ip, setupMs: exit.setupMs, at: Date.now() });
  return hash;
}

/**
 * Open the broadcast's own tunnel, and its connections to the broadcast RPCs, before the user presses send. A new tunnel
 * takes 10 to 30 s and the first request to a new host about 8 s more; this moves that cost off the send.
 */
export async function warmSend(chain: ChainKey): Promise<void> {
  const info = CHAINS[chain];
  const exit = await prepareSendExit();
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] });
  await Promise.allSettled(info.sendUrls.map((url) => routed(info.sendFlow, url, { method: 'POST', headers: { 'content-type': 'application/json' }, body }, exit)));
}

export function receipt(chain: ChainKey, hash: Hex): Promise<TransactionReceipt> {
  return reader(chain).waitForTransactionReceipt({ hash, pollingInterval: 2_000, timeout: 120_000 });
}

export type Transfer = { chain: ChainKey; hash: Hex; block: bigint; symbol: string; from: Address; to: Address; formatted: string };

// The read RPCs cap log queries: BSC testnet's takes at most 10,000 blocks a query and prunes logs older than about
// 15,000 blocks; opBNB testnet's serves 40,000. At 0.45 s and 0.25 s blocks that is about 70 minutes and 2.8 hours.
// shortcut: recent transfers only; full history needs an indexer.
export const LOG_RANGE: Record<ChainKey, bigint> = { bsc: 9_500n, opbnb: 40_000n };

/** Incoming and outgoing BEP-20 transfers for the wallet's tokens, from logs. Native BNB history needs an indexer, so it comes from the local record of sends. */
export async function tokenTransfers(chain: ChainKey, owner: Address, tokens: Token[]): Promise<Transfer[]> {
  const c = reader(chain);
  const list = tokens.filter((t) => t.chain === chain);
  if (!list.length) return [];
  const head = await c.getBlockNumber();
  const fromBlock = head > LOG_RANGE[chain] ? head - LOG_RANGE[chain] : 0n;
  const event = erc20Abi.find((x) => x.type === 'event' && x.name === 'Transfer')!;
  const addresses = list.map((t) => t.address);
  const [inbound, outbound] = await Promise.all([
    c.getLogs({ address: addresses, event, args: { to: owner }, fromBlock, toBlock: head }),
    c.getLogs({ address: addresses, event, args: { from: owner }, fromBlock, toBlock: head }),
  ]);
  // A transfer to yourself matches both queries; keep each log once.
  const logs = new Map([...inbound, ...outbound].map((l) => [`${l.transactionHash}:${l.logIndex}`, l]));
  return [...logs.values()]
    .map((l) => {
      const t = list.find((x) => x.address.toLowerCase() === l.address.toLowerCase())!;
      return { chain, hash: l.transactionHash!, block: l.blockNumber!, symbol: t.symbol, from: l.args.from!, to: l.args.to!, formatted: formatUnits(l.args.value!, t.decimals) };
    })
    .sort((a, b) => Number(b.block - a.block));
}
