// Every destination Muffle talks to. The routed() function refuses any host not listed under the flow it is called with,
// and the routing report's first part is generated from this table.

export type Route = 'mixnet' | 'clearnet';

export type FlowId =
  | 'bsc-read'
  | 'bsc-send'
  | 'opbnb-read'
  | 'opbnb-send'
  | 'price'
  | 'echo'
  | 'geo'
  | 'echo-direct'
  | 'nym-topology'
  | 'nym-gateway'
  | 'app-host';

export type Flow = {
  id: FlowId;
  name: string;
  route: Route;
  hosts: string[];
  carries: string;
  why?: string; // required for every clearnet flow
};

export const FLOWS: Flow[] = [
  {
    id: 'bsc-read',
    name: 'BSC testnet read RPC',
    route: 'mixnet',
    hosts: ['bsc-testnet-rpc.publicnode.com'],
    carries: 'balances, nonce, gas, token balances, receipts, transfer logs',
  },
  {
    id: 'bsc-send',
    name: 'BSC testnet broadcast RPC',
    route: 'mixnet',
    hosts: ['bsc-testnet-dataseed.bnbchain.org', 'bsc-testnet.bnbchain.org'],
    carries: 'signed transactions only',
  },
  {
    id: 'opbnb-read',
    name: 'opBNB testnet read RPC',
    route: 'mixnet',
    hosts: ['opbnb-testnet.publicnode.com'],
    carries: 'balances, nonce, gas, token balances, receipts, transfer logs',
  },
  {
    id: 'opbnb-send',
    name: 'opBNB testnet broadcast RPC',
    route: 'mixnet',
    hosts: ['opbnb-testnet-rpc.bnbchain.org'],
    carries: 'signed transactions only',
  },
  { id: 'price', name: 'BNB/USD price', route: 'mixnet', hosts: ['data-api.binance.vision'], carries: 'one price request a minute' },
  { id: 'echo', name: 'Echo service', route: 'mixnet', hosts: ['api.ipify.org'], carries: 'the IP address a server sees' },
  { id: 'geo', name: 'Exit country lookup', route: 'mixnet', hosts: ['api.country.is'], carries: "the exit's country" },
  {
    id: 'echo-direct',
    name: 'Echo service, direct',
    route: 'clearnet',
    // A different host from the routed echo, so the CSP and the guard can keep api.ipify.org mixnet-only.
    hosts: ['api4.ipify.org'],
    carries: 'the real IP address, for comparison',
    why: 'Only on request, to prove the mixnet hides the real address. The user is asked first.',
  },
  {
    id: 'nym-topology',
    name: 'Nym API topology',
    route: 'clearnet',
    hosts: ['validator.nymtech.net'],
    carries: 'the list of Nym gateways, and that list again to check the exit address',
    why: 'The client needs the gateway list before a tunnel exists. Present in every Nym routing report. Muffle reads the same list once more to confirm the exit is a Nym node.',
  },
  {
    id: 'nym-gateway',
    name: 'Nym entry gateway',
    route: 'clearnet',
    hosts: ['*:9001'],
    carries: 'encrypted mixnet packets',
    why: 'This is the mixnet connection itself; nothing in it is readable by the network.',
  },
  {
    id: 'app-host',
    name: 'App host',
    route: 'clearnet',
    hosts: ['(the site serving Muffle)'],
    carries: 'the static app files, before any wallet data exists',
    why: 'A browser has to load the page before it can start a tunnel. Gone when the app is served from 127.0.0.1 with `muffle serve`.',
  },
];

export function flow(id: FlowId): Flow {
  const f = FLOWS.find((x) => x.id === id);
  if (!f) throw new Error(`unknown flow ${id}`);
  return f;
}

/** Hosts that must never be reached directly. Used by the browser guard and the CSP. */
export const ROUTED_HOSTS = [...new Set(FLOWS.filter((f) => f.route === 'mixnet').flatMap((f) => f.hosts))];
