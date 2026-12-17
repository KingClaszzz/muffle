import { createPublicClient, http, type Chain, type PublicClient } from 'viem';
import { bscTestnet, opBNBTestnet } from 'viem/chains';
import type { FlowId } from './flows';
import { routed } from './net';

export type ChainKey = 'bsc' | 'opbnb';

export type ChainInfo = {
  key: ChainKey;
  name: string;
  chain: Chain;
  readFlow: FlowId;
  sendFlow: FlowId;
  readUrl: string;
  sendUrls: string[];
  explorer: string;
};

// Every endpoint is https on 443: Nym exits apply a port policy, and viem's default BSC testnet RPC uses 8545.
export const CHAINS: Record<ChainKey, ChainInfo> = {
  bsc: {
    key: 'bsc',
    name: 'BSC testnet',
    chain: bscTestnet,
    readFlow: 'bsc-read',
    sendFlow: 'bsc-send',
    readUrl: 'https://bsc-testnet-rpc.publicnode.com',
    sendUrls: ['https://bsc-testnet-dataseed.bnbchain.org', 'https://bsc-testnet.bnbchain.org'],
    explorer: 'https://testnet.bscscan.com',
  },
  opbnb: {
    key: 'opbnb',
    name: 'opBNB testnet',
    chain: opBNBTestnet,
    readFlow: 'opbnb-read',
    sendFlow: 'opbnb-send',
    readUrl: 'https://opbnb-testnet.publicnode.com',
    sendUrls: ['https://opbnb-testnet-rpc.bnbchain.org'],
    explorer: 'https://testnet.opbnbscan.com',
  },
};

const TESTNET_IDS = new Set(Object.values(CHAINS).map((c) => c.chain.id));

/** Muffle is a testnet wallet. Anything else is refused before a client exists. */
export function assertTestnet(chainId: number) {
  if (!TESTNET_IDS.has(chainId)) throw new Error(`Chain ${chainId} is not a supported testnet. Muffle only runs on BSC testnet (97) and opBNB testnet (5611).`);
}

const clients = new Map<ChainKey, PublicClient>();

/** A viem client whose every call goes through routed(). Calls made in the same tick are batched into one request. */
export function reader(key: ChainKey): PublicClient {
  let c = clients.get(key);
  if (!c) {
    const info = CHAINS[key];
    assertTestnet(info.chain.id);
    c = createPublicClient({
      chain: info.chain,
      transport: http(info.readUrl, {
        fetchFn: (url, init) => routed(info.readFlow, String(url), init),
        timeout: 90_000,
        batch: { wait: 16 },
        retryCount: 1,
      }),
    }) as PublicClient;
    clients.set(key, c);
  }
  return c;
}
