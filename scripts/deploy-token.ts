// Compile and deploy MuffleTestToken to BSC testnet and opBNB testnet, every RPC call through the mixnet,
// then mint 1,000 MTT to the deployer. Writes deployments/testnet.json.
// Run: npx tsx scripts/deploy-token.ts [bsc|opbnb]

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import solc from 'solc';
import { encodeFunctionData, parseEther, type Abi, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { CHAINS, reader, type ChainKey } from '../src/core/chains';
import { startTunnel, stopTunnel } from '../src/core/tunnel';
import { broadcast, receipt } from '../src/core/wallet';

const chain = (process.argv[2] ?? 'bsc') as ChainKey;
if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const account = privateKeyToAccount(process.env.MUFFLE_TEST_KEY!.trim() as Hex);

const source = readFileSync('contracts/MuffleTestToken.sol', 'utf8');
const out = JSON.parse(
  solc.compile(
    JSON.stringify({
      language: 'Solidity',
      sources: { 'MuffleTestToken.sol': { content: source } },
      settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
    }),
  ),
);
const errors = (out.errors ?? []).filter((e: { severity: string }) => e.severity === 'error');
if (errors.length) throw new Error(errors.map((e: { formattedMessage: string }) => e.formattedMessage).join('\n'));
const c = out.contracts['MuffleTestToken.sol'].MuffleTestToken;
const abi = c.abi as Abi;
const bytecode = ('0x' + c.evm.bytecode.object) as Hex;
console.log(`compiled with solc ${solc.version()}, ${bytecode.length / 2 - 1} bytes`);

await startTunnel();
const r = reader(chain);
const info = CHAINS[chain];

async function sendRaw(req: { to?: Hex; data: Hex }) {
  const prepared = await r.prepareTransactionRequest({ account, chain: info.chain, ...req });
  const raw = await account.signTransaction(prepared as never);
  const hash = await broadcast(chain, raw);
  const rc = await receipt(chain, hash);
  if (rc.status !== 'success') throw new Error(`${hash} reverted`);
  return rc;
}

const deploy = await sendRaw({ data: bytecode });
const token = deploy.contractAddress!;
console.log(`${info.name}: MTT at ${token} (tx ${deploy.transactionHash})`);
const mint = await sendRaw({ to: token, data: encodeFunctionData({ abi, functionName: 'mint', args: [account.address, parseEther('1000')] }) });
console.log(`minted 1000 MTT (tx ${mint.transactionHash})`);

mkdirSync('deployments', { recursive: true });
const file = 'deployments/testnet.json';
const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
all[chain] = { chainId: info.chain.id, MuffleTestToken: token, deployTx: deploy.transactionHash, mintTx: mint.transactionHash, block: String(deploy.blockNumber), solc: solc.version(), routedThroughNym: true };
writeFileSync(file, JSON.stringify(all, null, 2) + '\n');
mkdirSync('src/core/generated', { recursive: true });
writeFileSync('src/core/generated/token-abi.json', JSON.stringify(abi, null, 2) + '\n');
await stopTunnel();
process.exit(0);
