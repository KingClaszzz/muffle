# Muffle: network privacy for BNB Chain wallets over the Nym mixnet

Version 1.5, 25 December 2026. The wallet runs on BSC testnet (chain 97) and opBNB testnet (chain 5611); the routing report also reads BSC mainnet (chain 56) through the mixnet, and the CLI sent one BSC mainnet transaction through it.

## Abstract

A blockchain wallet talks to servers all the time. It asks an RPC provider for balances, nonces and gas prices, asks a price API what a token is worth, and hands its signed transactions to the same providers. Every one of those requests carries the user's IP address. An RPC provider that sees a balance check for an address, from an IP, shortly before a transaction from that address arrives from the same IP, can link the address to a person's network location without reading anything on chain.

Muffle is a BNB Chain wallet that sends every one of those requests through the Nym mixnet. RPC providers, the price API and every other service see a Nym exit gateway, never the user. The wallet refuses to fall back to a direct connection, blocks direct connections in the browser and in Node, and shows the user evidence of all of this from records its own code does not write. Each transaction leaves from a different exit than the reads before it. A command line tool produces a routing report with the four parts Nym's guidance asks for, a local JSON-RPC endpoint lets MetaMask, Foundry or an agent use the same routing, and BNB Chain's own MCP server runs inside Muffle with every call it makes sent through the mixnet.

This paper describes the problem, the design, how the routing is enforced and verified, what we measured, and what Muffle does not protect.

## 1. The problem: what a wallet's traffic gives away

On chain privacy and network privacy are different problems. A transaction's sender, receiver and amount are public on any EVM chain; that is not what Muffle addresses. Muffle addresses what the network layer reveals before anything reaches the chain.

A typical session of a light wallet looks like this to the RPC provider it uses:

| Request | What the provider learns |
| --- | --- |
| `eth_call` to Multicall3 `getEthBalance(addr)` and `balanceOf(addr)` | The addresses this IP cares about, and when |
| `eth_getTransactionCount(addr)`, `eth_estimateGas`, `eth_feeHistory` | That this IP is about to send from `addr` |
| `eth_sendRawTransaction(raw)` | The signed transaction, before any other node sees it, from this IP |
| `eth_getLogs` for transfers to and from `addr` | The address's history, requested by this IP |

The provider does not need to be malicious for this to matter. Request logs are kept, shared with analytics vendors, subpoenaed or breached. The same IP checking several addresses ties those addresses together. A price API, an IP lookup service or a font CDN learns the same IP with every page load.

A VPN moves this knowledge from the RPC provider to the VPN operator, who sees both the user's IP and every destination. A mixnet is built so that no single relay sees both.

## 2. Goals and non-goals

Goals:

1. No request that carries wallet data leaves the device except through the Nym mixnet.
2. If the mixnet is unavailable, requests wait and then fail. They are never retried over the clearnet.
3. Every outbound flow is declared in one table, with a reason for each one that does not use the mixnet.
4. The user, and anyone reviewing the project, can check the routing from evidence that does not depend on trusting Muffle's code.
5. Existing wallets and tools can use the routing without being rewritten.

Non-goals:

- Hiding addresses, amounts or the transaction graph on chain.
- Hiding traffic the browser itself makes (Chrome's update and safe browsing checks), or traffic from other tabs and applications.
- Mainnet. This release refuses any chain other than BSC testnet and opBNB testnet.

## 3. Threat model

| Party | Sees without Muffle | Sees with Muffle |
| --- | --- | --- |
| RPC provider, price API, echo service | User IP, every request, timing | A Nym exit gateway's IP, the requests, timing at the exit |
| User's ISP or local network | Every destination host (DNS, TLS SNI) | A WebSocket to one Nym entry gateway on port 9001; packets of fixed size |
| Nym entry gateway | Not involved | The user's IP; not the destination |
| Nym mix nodes (three layers) | Not involved | Only the previous and next hop |
| Nym exit gateway | Not involved | The destination host and port, and the TLS stream; not the user's IP |
| nym-api (`validator.nymtech.net`) | Not involved | The user's IP and that they use Nym (needed to fetch the gateway list) |
| The host serving the page (Vercel for the public build) | The user's IP, once, when the page loads | Same. Running `muffle serve` on 127.0.0.1 removes this party |

Muffle trusts the Nym network to behave as documented: layered encryption with the Sphinx packet format, mixing and delays at each mix node, and no single node learning both ends of a route. TLS to RPC providers is negotiated inside mix-fetch on the device, so the exit gateway relays an encrypted stream. As Nym's documentation notes, the exit still sees the destination address and port.

Out of scope: a compromised device, a malicious browser extension, and a global passive adversary able to watch the user's link and every exit at once. The mixnet raises the cost of the last one; it does not claim to remove it.

## 4. Architecture

```mermaid
flowchart LR
  subgraph device["User device"]
    W["Web wallet (React, viem)"]
    C["muffle CLI (Node 22)"]
    M["MetaMask, Foundry, agents"] -->|"JSON-RPC on 127.0.0.1:8545"| R["muffle rpc"]
    W --> N["src/core/net.ts"]
    C --> N
    R --> N
    N --> T["mix-fetch tunnel"]
  end
  T -->|"wss, port 9001"| G["Entry gateway"]
  G --> L1["Mix layer 1"] --> L2["Mix layer 2"] --> L3["Mix layer 3"] --> X["Exit gateway (IPR)"]
  X --> R1["BSC testnet read RPC"]
  X --> R2["BSC testnet broadcast RPCs"]
  X --> R3["opBNB testnet RPCs"]
  X --> P["Binance price API"]
  X --> E["Echo, exit country"]
  N -.->|"declared clearnet"| API["nym-api"]
```

The code is split so that the part that touches the network is small and shared by every front end:

| Module | Role |
| --- | --- |
| [`src/core/flows.ts`](../src/core/flows.ts) | The table of every destination, its route and its reason |
| [`src/core/net.ts`](../src/core/net.ts) | The only module allowed to open a connection. `routed()` and `direct()` |
| [`src/core/tunnel.ts`](../src/core/tunnel.ts) | Starts the mix-fetch tunnel, watches it for a silent exit, and opens the extra tunnels for broadcasts |
| [`src/core/sendexit.ts`](../src/core/sendexit.ts) | Finds an unused exit for each broadcast |
| [`src/core/wallet.ts`](../src/core/wallet.ts) | Balances, history, sending, broadcasting, built on viem over `routed()` |
| [`src/core/keystore.ts`](../src/core/keystore.ts) | Encrypts the private key with the user's password |
| [`src/web/guard.ts`](../src/web/guard.ts), [`src/core/csp.ts`](../src/core/csp.ts) | Browser leak guard and Content Security Policy |
| [`src/web/ledger.ts`](../src/web/ledger.ts) | The connection ledger, read from the browser's Resource Timing record |
| [`src/cli/report.ts`](../src/cli/report.ts), [`src/cli/bypass.ts`](../src/cli/bypass.ts) | The routing report and the Node bypass check |
| [`src/cli/rpc.ts`](../src/cli/rpc.ts) | The local JSON-RPC endpoint for other wallets |
| [`scripts/box.py`](../scripts/box.py) | Runs any of this in a network that can reach only Nym |

There is no backend. The web wallet is static files; the key is encrypted in the browser and never leaves it.

## 5. Routing

### 5.1 One table of flows

Every destination is declared once, in [`src/core/flows.ts`](../src/core/flows.ts). A flow has a route (`mixnet` or `clearnet`), the hosts it may reach, what it carries, and, for clearnet flows, why it cannot use the mixnet. The routing report's first section is generated from this table, so the report cannot drift from the code.

| Flow | Route | Hosts |
| --- | --- | --- |
| BSC testnet read RPC | mixnet | `bsc-testnet-rpc.publicnode.com` |
| BSC testnet broadcast RPC | mixnet | `bsc-testnet-dataseed.bnbchain.org`, `bsc-testnet.bnbchain.org` |
| opBNB testnet read RPC | mixnet | `opbnb-testnet.publicnode.com` |
| opBNB testnet broadcast RPC | mixnet | `opbnb-testnet-rpc.bnbchain.org` |
| BNB/USD price | mixnet | `data-api.binance.vision` |
| Echo service | mixnet | `api.ipify.org` |
| Exit country lookup | mixnet | `api.country.is` |
| Echo service, direct | clearnet | `api4.ipify.org`, only after the user agrees, to show the difference |
| Nym API topology | clearnet | `validator.nymtech.net`, needed before each tunnel exists |
| Nym entry gateway | clearnet | `*:9001`, the mixnet connection itself |
| App host | clearnet | the site serving the page; none with `muffle serve` |

The clearnet entries are the minimum any Nym client has, plus one consented comparison. Each one is written out with its reason:

```ts
  {
    id: 'echo-direct',
    name: 'Echo service, direct',
    route: 'clearnet',
    // A different host from the routed echo, so the CSP and the guard can keep api.ipify.org mixnet-only.
    hosts: ['api4.ipify.org'],
    carries: 'the real IP address, for comparison',
    why: 'Only on request, to prove the mixnet hides the real address. The user is asked first.',
  },
```

The direct echo uses a different host name from the routed echo on purpose. If both used `api.ipify.org`, the browser policy would have to allow that host, and a direct request to the routed echo would no longer be blocked.

### 5.2 One door, closed by default

Every request in Muffle goes through one of two functions in [`src/core/net.ts`](../src/core/net.ts#L158-L181):

```ts
/** Send a request through the mixnet. Fails closed: if the tunnel never becomes ready, nothing goes out. */
export async function routed(id: FlowId, url: string, init?: RequestInit, via?: Via): Promise<Response> {
  if (flow(id).route !== 'mixnet') throw new HostNotAllowed(`flow ${id} is not a mixnet flow`);
  checkHost(id, url);
  for (let repeated = false; ; ) {
    const f = via?.fetch ?? (await waitReady());
    try {
      return await send(id, 'mixnet', url, init, f, via?.tunnel);
    } catch (err) {
      // The first request to a host through the mixnet sometimes times out. A read is safe to repeat once, through the
      // tunnel only. A broadcast is not repeated here: it already goes to several RPCs at once.
      if (rpcMethods(init?.body)?.includes('eth_sendRawTransaction')) throw err;
      if (err instanceof ExitSwitched) continue; // the exit's fault, so it does not use up the one repeat
      if (repeated || via || !mix) throw err; // a tunnel that fails while it is being tried is replaced, not retried
      repeated = true;
    }
  }
}

/** A direct request, only for flows the table marks clearnet, and only when the caller passes the user's consent. */
export async function direct(id: FlowId, url: string, consent: { userAgreed: true }, init?: RequestInit): Promise<Response> {
  if (flow(id).route !== 'clearnet' || !consent.userAgreed) throw new HostNotAllowed(`flow ${id} may not go direct`);
  return send(id, 'clearnet', url, init, platformFetch);
}
```

Three properties follow from this code:

1. **A host has to be declared.** `checkHost` refuses any host not listed under the flow the caller named. A bug that builds a URL to the wrong host fails loudly instead of sending.
2. **No fallback.** `waitReady()` waits up to 90 seconds for the tunnel and then throws `TunnelDown`. There is no branch that calls `fetch` when the tunnel is missing. Nym's integration guide warns that "a retry helper three layers down" can turn a private integration into a public one; the only retry here goes through the same tunnel.
3. **A broadcast is never repeated by the retry.** Repeating `eth_sendRawTransaction` is harmless on chain but would send the transaction to the same provider twice. Broadcasts get their redundancy differently (section 5.4).

A static test enforces the single door. It fails the build if any file outside `net.ts`, the leak test and the guard calls a network API ([`test/static.test.ts`](../test/static.test.ts#L22)):

```ts
  const banned = /\bfetch\(|XMLHttpRequest|new WebSocket\(|new EventSource\(|sendBeacon\(/;
```

### 5.3 viem on top of the mixnet

The wallet uses viem for everything on chain. Its HTTP transport accepts a custom fetch function, which is set to `routed()`, so every viem call, including batched JSON-RPC and Multicall3 reads, goes through the same door. Each chain client is created only after `assertTestnet(chainId)` passes, so the code cannot be pointed at mainnet by changing a URL.

### 5.4 Reads and broadcasts on different providers

Reads (balances, nonce, gas, receipts, logs) use one provider. Signed transactions go to a different set of providers, all at once ([`src/core/wallet.ts`](../src/core/wallet.ts#L119-L138)):

```ts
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
```

The provider that watched an address's balance checks is not the one that receives its transaction. Since both paths leave from Nym exits, neither provider learns the user's IP; splitting them also keeps a single provider from holding the full sequence of reads followed by the send. The hash is computed locally from the signed bytes, so the wallet does not depend on any one provider's answer.

The first request to a new host through the mixnet pays for a TLS handshake over five hops, 6 to 16 seconds in our runs. The wallet opens the broadcast tunnel and its connections in the background (`warmSend`) while the user is still filling in the form, so most of that cost is not paid when they press Send.

### 5.5 Every broadcast has its own exit

Two providers are not enough if both see the same exit address at about the same time. Nym's limitations page says it plainly: "Requests through one exit gateway stay linkable to each other at the destination" [15]. Its advice is to rotate the exit.

mix-fetch allows one tunnel per WebAssembly instance, and does not say how to rotate. Muffle loads the client module a second time under a URL with a new fragment ([`src/core/nym.ts`](../src/core/nym.ts)). Both browsers and Node treat that as a separate module with its own WebAssembly memory, so a second tunnel runs next to the first with its own random client identity. In a browser the file must come from the cache: if the page host were asked for it again, that host would see the user's own address at the moment of every transaction. An early version did exactly that. The built files are now served with an immutable cache header, and in a check with Chrome on 24 December 2026, opening a broadcast tunnel and sending made no request to the page host.

For each broadcast Muffle opens such a tunnel, asks the echo service through both which address it comes out at, and accepts it only if neither the reads nor an earlier broadcast in the session used that address. Each candidate gets 20 seconds to answer, and it tries three. When one is not ready after 25 seconds, the next opens next to it and the first to answer is used. If none qualifies, it sends nothing and says so. The signed transaction goes out through the new tunnel, which is then closed ([`src/core/sendexit.ts`](../src/core/sendexit.ts)):

```ts
      const opening = d.open().then((x) => (t = x));
      const [readIp, ip] = await Promise.all([d.readIp(), opening.then(d.ip)]);
      if (ip !== readIp && !d.used.has(ip)) return { ...t!, ip };
```

The wallet, the CLI, `muffle rpc` and `muffle mcp` all broadcast through this function. A tunnel takes about 7 to 30 seconds to open, so it is opened when a send becomes likely: when the send form has a funded account, or when a connected wallet or agent asks for a gas estimate or a nonce.

Measured on 24 December 2026, every address found in nym-api:

| Transaction | Reads left from | It left from |
| --- | --- | --- |
| Routing report, BSC testnet, [0x05e757be…96fa](https://testnet.bscscan.com/tx/0x05e757beda99e56ae121bcce532340b8e7735093fe99d6c1b12094d1e2c396fa) | 91.226.227.29, node 3264 | 152.53.82.11, node 2989 |
| Routing report, opBNB testnet, [0x40182eed…acf2](https://testnet.opbnbscan.com/tx/0x40182eed34b31105fb731c5e123325060415a465a6fa7190994c7ebd7b25acf2) | 91.226.227.29, node 3264 | 128.140.106.90, node 2542 |
| Agent transfer, [0x254014af…3f38](https://testnet.bscscan.com/tx/0x254014af6e81f51aee8f3ee073fb3abe28d7bad046e5a83086e88bfb46ba3f38) | 185.100.86.123, node 2910 | 46.62.247.165, node 2832 |
| Agent registration, [0xa24b01a3…6ded](https://testnet.bscscan.com/tx/0xa24b01a325f01ce279402624b24c3038c6881df090b6ad2bf808d546ccc66ded) | 185.100.86.123, node 2910 | 46.29.238.235, node 1910 |

This removes one link, not all of them. The broadcast provider cannot tie the transaction to the balance checks, or to another transaction, by address. The echo service sees that both exits asked for their address, but gets no wallet data. The sender's address inside the transaction is still public on chain, and a provider that serves both could still compare addresses and timing, which is why the reads and the broadcast also go to different providers.

### 5.6 Leaving a slow or silent exit

Some exits complete the handshake and then return nothing. In our browser tests on 24 December 2026 this happened at least twice, and the wallet sat there until the user pressed New exit. Now the wallet acts in three cases: the first tunnel is not up after 20 seconds, a request has waited 20 seconds while no reply of any kind came back, or the Nym client reports that the tunnel failed. It opens another tunnel ([`src/core/switchexit.ts`](../src/core/switchexit.ts)), or two at once when the old one is already dead or the first replacement did not answer. We tried shorter limits first, but every tunnel sends cover traffic, so opening extras too early slowed down healthy exits. The first to return a block number from the BSC read RPC wins: the reads move to it, the requests still waiting are sent again through it, and the other tunnels are closed. If the first exit wakes up in the meantime, it is kept. An exit that did work is replaced at most five times per page, so a server that is down cannot make the wallet hop forever. Nothing goes direct at any point.

We tested this in Chrome on 25 December 2026 with a relay between the browser and the Nym gateways. After the balances were in, the relay went dead without closing its connections. In three runs the wallet was on a new exit after 57, 57 and 39 seconds, and had read the balances on both chains again after 81, 78 and 53 seconds, without a reload and without a new unlock. Only the web wallet does this; the command line tools keep the exit they start with.

Moving has a cost: the read RPC sees the same wallet address from both exits, so it can tie the two together. A broadcast never uses either of them.

### 5.7 A failed read is an error, not a zero

During testing an exit stopped answering and every read failed. The wallet showed a balance of 0. The cause was Multicall3 with `allowFailure: true`: when the request itself fails, viem marks every call as failed instead of throwing, and the code mapped a failed call to `0n`. A privacy tool that shows wrong data when the network misbehaves teaches users to distrust it, so a failed native balance read now throws, and the wallet shows the error with a Refresh button:

```ts
  // With allowFailure, a failed request marks every call failed instead of throwing. Showing that as 0 would be a lie.
  if (res[0].status !== 'success') throw res[0].error;
```

A unit test serves an HTTP 502 through a fake tunnel and checks that `balances()` rejects. It fails on the earlier code.

## 6. Enforcement in the browser

Nym's browser routing guide lists the ways a page can open a connection that a fetch wrapper does not see: `sendBeacon`, `EventSource`, `WebSocket`, image and script tags, prefetch hints. Muffle uses two independent layers.

**Layer 1, the guard.** At startup [`src/web/guard.ts`](../src/web/guard.ts) wraps `fetch`, `XMLHttpRequest.prototype.open`, `WebSocket`, `EventSource` and `navigator.sendBeacon`. A call to any routed host throws `LeakBlocked` and is recorded. The mixnet runs in its own Web Worker, so wrapping the page's globals never touches it.

**Layer 2, Content Security Policy.** The browser refuses any connection the policy does not list ([`src/core/csp.ts`](../src/core/csp.ts)):

```
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:;
connect-src 'self' wss://*:9001 https://validator.nymtech.net https://api4.ipify.org;
img-src 'self' data:; style-src 'self'; font-src 'self'; object-src 'none';
base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

No routed host appears in it. Nym gateways listen for WebSockets on port 9001, so `wss` is limited to that port; every routed host is on 443, so a WebSocket to a routed host is blocked by the policy as well as by the guard. A test checks that `connect-src` never allows a routed host and that `vercel.json` sends exactly this header.

**The leak test.** The wallet has a button that tries seven ways to reach the BSC RPC directly, first through the guard and then around it, using the browser's original functions saved before the guard wrapped them, so only CSP stands:

| Path | Guard | CSP | Control, CSP ignored |
| --- | --- | --- | --- |
| fetch | Blocked | Blocked | Reached, HTTP 200 |
| XMLHttpRequest | Blocked | Blocked | Reached, HTTP 301 |
| WebSocket | Blocked | Blocked | Reached, HTTP 101 |
| EventSource | Blocked | Blocked | Reached, HTTP 301 |
| sendBeacon | Blocked | Blocked | Reached, HTTP 400 |
| image | Not covered | Blocked | Reached, HTTP 404 |
| script tag | Not covered | Blocked | Reached, HTTP 404 |

This is the result against the production build, saved in [`evidence/leak-test-browser.json`](../evidence/leak-test-browser.json), and the same result we got on the public deployment at muffle-mu.vercel.app. The page counts CSP blocks through the `securitypolicyviolation` event.

**The control run.** A test that reports every path blocked could also be a test whose requests never leave. So the same test runs twice in Chrome ([`scripts/leak-control.mjs`](../scripts/leak-control.mjs)), and the verdict comes from the DevTools protocol, not from Muffle's code: once as shipped, and once with Chrome told to ignore the CSP (`Page.setBypassCSP`). A path counts as having reached the host when DevTools saw response headers from it, including answers that CORS or opaque-response blocking then hid from the page. The HTTP cache is off, so each path goes to the network on its own; with it on, the XHR was answered from the cached response to the earlier fetch and never left the browser, which we only noticed because the control showed six of seven. With the CSP, none of the seven paths reached the RPC; with it ignored, all seven did ([`evidence/leak-control-browser.json`](../evidence/leak-control-browser.json)). The last column above is that control. GitHub Actions runs both on every push and fails the build if a path leaks or the control stops reaching the RPC.

## 7. Verification

Nym's integration guide asks for three kinds of check: detection (routing code ran), positive proof (the request left from somewhere else), and enforcement (the direct path is removed). Section 6 covers enforcement. This section covers the rest, with one rule: wherever possible the evidence comes from a record Muffle's own code does not write.

### 7.1 Positive proof, and confirming the exit

The routing report asks the same echo service for the source address twice, once through the mixnet and once directly, and compares them. In the wallet, the direct comparison runs only after the user agrees, and the real address is never stored.

Two different addresses only show that the request left from somewhere else. Nym's guide goes further: "To confirm a Nym exit, compare the address with the exit gateway's IP address." Muffle looks the echoed address up in nym-api's list of described nodes and names the node that owns it ([`src/core/services.ts`](../src/core/services.ts#L53-L62)):

```ts
/** Find the registered Nym node that owns an address, in nym-api's list of described nodes. */
export function matchExit(nodes: Described[], ip: string): ExitNode | null {
  const n = nodes.find((x) => x.description?.host_information?.ip_address?.includes(ip));
  return n ? { nodeId: n.node_id, hostname: n.description?.host_information?.hostname ?? null, exitIpr: !!n.description?.declared_role?.exit_ipr } : null;
}
```

The lookup uses the same nym-api host the tunnel already contacted during setup, so it tells that host nothing new. It is declared in the flow table. In the bypass check's records it is part of the app-phase connections to `validator.nymtech.net`; the rest come from the broadcast tunnels, which fetch the gateway list when they open.

Every exit we checked was a registered Nym node with the IPR exit role:

| Exit address | Nym node | Host name | Seen in |
| --- | --- | --- | --- |
| 91.226.227.29 | 3264 | node-06.privacymeow.fyi | Routing report, 24 Dec |
| 185.99.2.145 | 3091 | nym-exit.bosnia.nymtech.net.ar | Routing report, 23 Dec (last run) |
| 185.254.197.122 | 3477 | nym-exit.ua12.bhsysmx.st | Routing report, 23 Dec (earlier run) |
| 37.221.208.171 | 2307 | nym-exit.hungary.vornebo.link | Routing report, 23 Dec (first run) |
| 128.127.180.238 | 2769 | stake-07.turquoiselab.io | Routing report, 16 Dec |
| 31.97.111.152 | 1867 | nym-exit.indonesia.turquoiselab.io | Routing report, 16 Dec |
| 57.129.203.159 | 2719 | nym-exit.gb-node1.oceanus.li | Routing report, 16 Dec |
| 148.113.203.3 | 3070 | (none published) | Browser test |
| 91.226.227.44 | 3268 | node-10.privacymeow.fyi | Browser test |
| 159.195.150.134 | 3413 | margerethe.onchainaustria.at | Browser test |
| 103.82.101.72 | 2205 | pulse1.nymgateway.com | Browser test |
| 185.100.84.186 | 3225 | nym-exit.ro-5.lunardao.net | Browser test |
| 57.131.13.223 | 2775 | nym-exit-it01.hermes-stakepool.de | Browser test, wallet display |
| 193.200.238.106 | 3084 | mundgjerda.onchainaustria.at | Browser test, wallet display |
| 92.223.62.202 | 3045 | nym-exit.node12.supermeia.com | Wallet display |
| 185.253.118.108 | 2763 | (none published) | Mainnet proof, 24 Dec |
| 103.82.101.73 | 2749 | pulse16.nymgateway.com | Public deployment |

### 7.2 Detection and blocking in Node

The CLI subscribes to Node's `diagnostics_channel` before the tunnel starts and records every new TCP socket (`net.client.socket`) and every UDP socket (`udp.socket`), tagged by phase ([`src/cli/bypass.ts`](../src/cli/bypass.ts#L40-L66)). Hosts seen while the tunnel is being set up are the tunnel. Any other host contacted while the app runs is a bypass, except an entry gateway in nym-api's list, which a broadcast's own tunnel connects to. So is any UDP socket, since Muffle makes no UDP requests; a stray UDP socket would most likely be DNS or QUIC outside the mixnet.

```ts
  // Muffle makes no UDP requests, so any UDP socket after setup (QUIC, DNS) is a bypass.
  const onUdp = () => seen.push({ phase, host: 'UDP socket' });

  dc.subscribe('net.client.socket', onSocket);
  dc.subscribe('udp.socket', onUdp);
```

Nym notes that this channel needs Node 22.17 or later; earlier versions can report PASS for a real bypass. The report refuses to call a run on an older Node a pass and prints UNSUPPORTED instead. Our report run used Node 22.24.0 and passed. A unit test opens a UDP socket in the app phase and checks that it is reported as a bypass.

Detection alone tells you after the fact. Node has no CSP, so Muffle adds a lock in the same module ([`src/cli/bypass.ts`](../src/cli/bypass.ts#L70-L80)). Once the tunnel is up, `net.Socket.prototype.connect` refuses any host:port that is neither one the tunnel used during setup nor an entry gateway in nym-api's list, before a packet leaves, and `dgram.Socket.prototype.send` refuses every UDP send. http, https, tls, undici's fetch and Node's WebSocket all connect through that method, so one check covers them. Loopback stays open, because `muffle rpc` and `muffle mcp` talk to local clients.

```ts
    net.Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
      const dest = connectTarget(args);
      if (locked && phase === 'app' && dest && !LOOPBACK.test(dest) && !gateways.has(dest.toLowerCase()) && !seen.some((s) => s.phase === 'setup' && s.host === dest)) {
        blocked.push(dest);
        process.nextTick(() => this.destroy(new BlockedConnection(`Muffle blocked a direct connection to ${dest}`)));
        return this;
      }
      return (connect as (...a: unknown[]) => Socket).apply(this, args);
    } as typeof connect;
```

`muffle leak-test` checks the lock the way the browser control run checks the CSP: six ways out of the process, tried after the tunnel is up, first with the lock and then without it. A path counts as reaching the host if it got an answer or Node reported a new connection to the host. On Node 22.24.0, 24 Dec 2026:

| Path | Lock on | Lock off (control) |
| --- | --- | --- |
| fetch | Blocked | Reached (HTTP 200) |
| https.request | Blocked | Reached (HTTP 200) |
| tls.connect | Blocked | Reached (TLS handshake done) |
| net.connect | Blocked | Reached (TCP connected) |
| WebSocket | Blocked | Reached (WebSocket open) |
| UDP (DNS to 8.8.8.8) | Blocked | Reached (DNS answer) |

The record is [`evidence/leak-test-node.json`](../evidence/leak-test-node.json). The lock covers this process only, and cannot stop a native addon that opens its own sockets.

### 7.3 Enforcement from outside the process

Nym's integration guide is direct about this limit: in Node, "no in-process mechanism gives enforcement" [1]. A lock written in JavaScript can only hold code that goes through JavaScript.

[`scripts/box.py`](../scripts/box.py) puts the wall outside. It creates a Linux network namespace whose only route leads through a second namespace with a packet filter. The filter lets through nym-api and the entry gateway addresses nym-api lists, on their WebSocket port, and refuses everything else, for every program and every user inside, DNS included. The commands given to it run in that box: the routing report and the agent check. If Muffle needed any other host, they would fail.

Three things make the result checkable:

- Ten direct paths are tried on purpose from inside: curl, curl as root after flushing the box's own firewall, Python, OpenSSL, bash, the system resolver, a UDP DNS query, and Node's fetch, a worker thread and a child process, all without Muffle's lock.
- The same paths run first in an identical box without the filter, and all have to get out. Otherwise the test proves nothing and fails.
- Every packet that passes the filter is captured and counted by destination. One packet to an address that is not Nym's fails the run.

The run of 24 December 2026 on a GitHub runner ([report](../evidence/box-report.md), [run](https://github.com/KingClaszzz/muffle/actions/runs/51560134667)):

| Check | Result |
| --- | --- |
| Direct paths that got out of the box | 0 of 10 |
| Direct paths that got out of the control | 10 of 10 |
| Routing report and agent check inside the box | both finished |
| Muffle's packets the filter had to refuse | 0 |
| Packets that left while they ran | 11,729 |
| Of those, to three Nym entry gateways | 10,925 |
| Of those, to nym-api | 804 |
| To any other host | 0 |

Two earlier runs that day failed because Muffle could not write its report into a folder owned by root; the filter's results in the one we read were the same. GitHub Actions repeats the check every day ([`routing-report.yml`](../.github/workflows/routing-report.yml)). The box covers IPv4 and has no IPv6 at all, and it trusts nym-api's list to say which addresses are gateways.

### 7.4 Detection in the browser: three records

**The connection ledger.** The wallet reads `performance.getEntriesByType('resource')`, the browser's own record of what the page loaded, and checks each origin against the flow table ([`src/web/ledger.ts`](../src/web/ledger.ts#L12-L27)). A routed host in that record is a leak. One detail mattered: Chrome also records an image or script that CSP refused, with a duration of 0. Without handling it, pressing the leak test made the ledger report a leak that never happened:

```ts
  if (ROUTED_HOSTS.includes(u.host) && duration === 0)
    return { origin: u.origin, host: u.host, kind: 'blocked', why: 'Refused by the browser before it left (the leak test)' };
  if (ROUTED_HOSTS.includes(u.host)) return { origin: u.origin, host: u.host, kind: 'leak', why: 'A mixnet host reached directly' };
```

The ledger does not see requests made inside the mixnet worker, which are the gateway list and the gateway WebSocket.

**A Chrome NetLog.** We ran a complete wallet session (two tunnels, four transactions, the leak test and Reveal) in Chrome with `--log-net-log`, which records every connection the browser makes, including those from workers. The summary is in [`evidence/browser-netlog.json`](../evidence/browser-netlog.json). The page connected to its own host, `validator.nymtech.net`, one Nym gateway per tunnel on port 9001, and, after consent, the direct echo. None of the eight routed hosts the browser uses was contacted directly. Chrome itself contacted nine Google origins for its own services; Muffle cannot route those and says so.

**The request log.** The wallet lists every request with its route, host, RPC methods and time, and keeps a running count of mixnet and direct requests. Pressing Reveal adds exactly one direct request.

## 8. Using Muffle from other wallets and agents

`muffle rpc --chain bsc` starts a JSON-RPC endpoint on 127.0.0.1:8545. Reads go to the read RPC and `eth_sendRawTransaction` goes to every broadcast RPC, all through the mixnet. MetaMask, Rabby, Foundry (`--rpc-url`), a viem script or an AI agent can use it as a normal RPC.

Two details made this work with a real wallet. MetaMask validates a custom network by calling `eth_chainId` from its extension origin, which needs CORS; the first attempt failed with "Invalid RPC URL". The endpoint now answers wallet extensions and refuses web pages, so a site the user visits cannot use their local RPC ([`src/cli/rpc.ts`](../src/cli/rpc.ts#L33)):

```ts
export const walletOrigin = (o: string | undefined) => !!o && /^(chrome-extension|moz-extension):\/\//.test(o);
```

Requests with any other `Origin` header get HTTP 403. The chain id and `net_version` are answered locally, since they are known and wallets ask for them first; this keeps MetaMask's validation fast instead of waiting on a cold mixnet route.

We sent a transfer from MetaMask with this endpoint as its network RPC. The server log showed every MetaMask call (balance, nonce, gas estimates, fee history, receipt) arriving through it, and the broadcast going through the mixnet.

### 8.1 BNB Chain's MCP server

Agents increasingly reach a chain through MCP tools rather than an RPC URL. BNB Chain publishes its own MCP server, [`@bnb-chain/mcp`](https://github.com/bnb-chain/bnbchain-mcp) [14], with 49 tools for BSC, opBNB and Greenfield. It picks its RPC from a built-in list and has no setting to change it, and its BSC testnet default is on port 8545, which Nym exits do not carry.

`muffle mcp` runs that server unchanged, inside Muffle's process ([`src/cli/agent.ts`](../src/cli/agent.ts#L37-L57)). Before the server loads, its global `fetch` is replaced: a call to one of its BNB RPCs goes to the matching read flow, `eth_sendRawTransaction` to the broadcast RPCs, the Nym client's own nym-api calls to their declared flow, and any other host is refused. The socket lock runs too. stdout carries the MCP protocol, so every log line goes to stderr.

`muffle agent-check` starts `muffle mcp` the way an MCP client does and calls its tools. In the run on 24 Dec 2026, the tunnel came up in 9.6 s with exit `185.100.86.123` (Nym node 2910). Block and balance reads on BSC testnet, opBNB testnet and BSC mainnet went through the mixnet; a balance read on Ethereum was refused because its RPC is not in the flow table; and a 0.00001 tBNB transfer, previewed and confirmed through the server's own tools, was broadcast through the mixnet ([0x254014af…3f38](https://testnet.bscscan.com/tx/0x254014af6e81f51aee8f3ee073fb3abe28d7bad046e5a83086e88bfb46ba3f38), block 150314503). The bypass check passed and nothing else was written to stdout. The record is [`evidence/agent-report.md`](../evidence/agent-report.md).

### 8.2 An identity for the agent

ERC-8004 gives an agent an on-chain identity: a token in a registry that points to a file describing the agent [16]. In the same run, the server's own `register_erc8004_agent` tool registered Muffle's agent on BSC testnet as [agent 3419](https://testnet.bscscan.com/tx/0xa24b01a325f01ce279402624b24c3038c6881df090b6ad2bf808d546ccc66ded), and `get_erc8004_agent` read it back. The registration left through an exit of its own, so the registry learns the agent's address and the RPC does not learn where the agent runs. The registration file is [`public/agent.json`](../public/agent.json), served by the site. It lists no public endpoint, because `muffle mcp` runs on the user's machine.

## 9. Key handling

The private key is encrypted with the user's password before it is stored in `localStorage` ([`src/core/keystore.ts`](../src/core/keystore.ts)): PBKDF2 with SHA-256 and 600,000 iterations (OWASP's 2023 guidance) derives an AES-GCM 256 key from the password and a random 16-byte salt, with a random 12-byte IV per encryption. The key is decrypted only in memory while the wallet is unlocked, and transactions are signed on the device with viem. Nothing is sent to a server; there is none.

## 10. Results

### 10.1 Latency

From the routing report of 24 December 2026, Node 22.24.0, `@nymproject/mix-fetch` 3.1.2, 20 runs per call, p95 by nearest rank ([`evidence/routing-report.md`](../evidence/routing-report.md)):

| Flow | Call | Mixnet median | Mixnet p95 | Direct median |
| --- | --- | --- | --- | --- |
| BSC testnet read RPC | `eth_blockNumber` | 0.69 s | 0.92 s | 0.19 s |
| BSC testnet read RPC | balances (Multicall3 `eth_call`) | 0.67 s | 0.80 s | not measured |
| opBNB testnet read RPC | `eth_blockNumber` | 0.65 s | 1.05 s | 0.22 s |
| BSC mainnet read RPC | `eth_blockNumber` | 0.63 s | 0.81 s | 0.10 s |
| BNB/USD price | `GET ticker/price` | 0.82 s | 1.00 s | 0.09 s |
| Echo service | `GET ip` | 0.70 s | 0.93 s | 0.27 s |
| BSC testnet broadcast | sign, prepare and broadcast | 1.66 s | one sample | not measured |
| opBNB testnet broadcast | sign, prepare and broadcast | 1.84 s | one sample | not measured |

Setting up the tunnel took 6.9 seconds in that run, and the first request after it 4.7 seconds; the 20 samples per call are taken after that first request. The broadcast rows do not include the broadcast's own tunnel, which was opened while the transaction was being prepared and took 7.9 and 9.0 seconds. In the web wallet, a transfer sent the same day was confirmed 12.0 seconds after pressing Send, most of it the first connection from the new exit. Over the routing report runs so far, setup in Node has ranged from 6.9 to 36.8 seconds; one agent check waited 221 seconds for its tunnel. In browser runs the tunnel took between 15 and 59 seconds; on the public deployment it took 20.9 seconds. After the first request, calls cost roughly 0.4 to 1 second more than direct ones. For a wallet, where a person reads a balance and then decides, that is usable; for trading it would not be, which is why the Nym track excludes MEV-sensitive swaps.

### 10.2 Transactions sent through the mixnet

| What | Chain | Transaction |
| --- | --- | --- |
| Zero-value transfer to its own address from a fresh key, `muffle mainnet-proof`, 24 Dec | BSC mainnet | [0x5d0c1edf…9b0d](https://bscscan.com/tx/0x5d0c1edf8cb18e56fb777626ad3f7507e052a01d0f3875007c76882efff89b0d) |
| tBNB transfer from the routing report, 24 Dec | BSC testnet | [0x05e757be…96fa](https://testnet.bscscan.com/tx/0x05e757beda99e56ae121bcce532340b8e7735093fe99d6c1b12094d1e2c396fa) |
| tBNB transfer from the routing report, 24 Dec | opBNB testnet | [0x40182eed…acf2](https://testnet.opbnbscan.com/tx/0x40182eed34b31105fb731c5e123325060415a465a6fa7190994c7ebd7b25acf2) |
| tBNB transfer from the web wallet, with its own exit, 24 Dec | BSC testnet | [0xeb3f8f03…3236](https://testnet.bscscan.com/tx/0xeb3f8f03ffe3bb2e3066e6ee06ca79b15e6bef7d39a7fae46c7f059395f23236) |
| Transfer by BNB Chain's MCP server, via `muffle mcp`, 24 Dec | BSC testnet | [0x254014af…3f38](https://testnet.bscscan.com/tx/0x254014af6e81f51aee8f3ee073fb3abe28d7bad046e5a83086e88bfb46ba3f38) |
| ERC-8004 registration of agent 3419, via `muffle mcp`, 24 Dec | BSC testnet | [0xa24b01a3…6ded](https://testnet.bscscan.com/tx/0xa24b01a325f01ce279402624b24c3038c6881df090b6ad2bf808d546ccc66ded) |
| tBNB transfer from the routing report, 23 Dec | BSC testnet | [0x5b7e30d0…b658](https://testnet.bscscan.com/tx/0x5b7e30d0786a63a94fc62184b8143860aa934aff81e04baab4a6ff173649b658) |
| tBNB transfer from the routing report, 23 Dec | opBNB testnet | [0xd32bdd8b…7db9](https://testnet.opbnbscan.com/tx/0xd32bdd8b7d3259e05d66a57ca5a8435ec5489ff785dc4683038eb07b53fb7db9) |
| tBNB transfer from an earlier routing report, 23 Dec | BSC testnet | [0xa660cb92…851d](https://testnet.bscscan.com/tx/0xa660cb92eacb76e84fed76a557a44e8b6387890f257e0351a50aff6369c2851d) |
| tBNB transfer from an earlier routing report, 23 Dec | opBNB testnet | [0x52d1ce9b…4784](https://testnet.opbnbscan.com/tx/0x52d1ce9bd2b5937197e6383f005d8d8e99cb36f7b5c027b270f50b284d424784) |
| tBNB transfer from the routing report, 16 Dec | BSC testnet | [0x0fd0433c…ecb7](https://testnet.bscscan.com/tx/0x0fd0433c0a291f4dc54b126689027c161fb4ad18ebe11ee2e6f09945d417ecb7) |
| tBNB transfer from the routing report, 16 Dec | opBNB testnet | [0x060238fd…9add](https://testnet.opbnbscan.com/tx/0x060238fdf3716d61f1f36eb56555051180b5de5de4305ccb8e1321ff9ffc9add) |
| Transfer by BNB Chain's MCP server, via `muffle mcp`, 23 Dec | BSC testnet | [0xe12880ba…0f86](https://testnet.bscscan.com/tx/0xe12880ba3c47f745760bef1abba8381c14ad32035437033aa0c608c4618c0f86) |
| Transfer by BNB Chain's MCP server, first agent check, 23 Dec | BSC testnet | [0xc04138f4…0574](https://testnet.bscscan.com/tx/0xc04138f4ccdd3c6b4898ef5c78985f75490dff055d1bf502ce1678abd11d0574) |
| Transfer signed in MetaMask, via `muffle rpc` | BSC testnet | [0xaf99d51b…b6aa](https://testnet.bscscan.com/tx/0xaf99d51b98a6ace2b1759f261dd03f809302156c7e03f7185c94ec6f25bab6aa) |
| Transfer from a viem script, via `muffle rpc` | BSC testnet | [0x0b56a492…c4e0](https://testnet.bscscan.com/tx/0x0b56a4928ec903eed2f45f86a14a7461b5afdee13f5ff0dfc238a63e7bcac4e0) |
| Bridge deposit from the web wallet, BSC to opBNB | BSC testnet | [0x55106aae…d16f](https://testnet.bscscan.com/tx/0x55106aae29450115bb3e7b849e9cf9241d271c08cbb16ff54db7820fe480d16f) |
| MTT mint from the web wallet | opBNB testnet | [0xe5ec5683…f1f9](https://testnet.opbnbscan.com/tx/0xe5ec5683158c4babdacaf31350a9a9ee0dde873b05cc0d2a92f2ab396dc1f1f9) |
| Bridge deposit from the CLI | BSC testnet | [0x01801599…146d](https://testnet.bscscan.com/tx/0x018015998163c77eaa4acc0c1dda2bd5e4bc3f9b85c21407c35b75b8e07e146d) |
| MTT transfer | BSC testnet | [0x436408df…82bf](https://testnet.bscscan.com/tx/0x436408dffbd38b79becab0299b7afd64eb6a73745e2dfbeb932df517c99682bf) |
| Muffle Test Token deploy | BSC testnet | [0xe05f692a…a661](https://testnet.bscscan.com/tx/0xe05f692a9e251d7a279581ee22e0544a8cfef4691ca8b0efe17ba5d346eaa661) |
| Muffle Test Token deploy | opBNB testnet | [0x9a454e19…999f](https://testnet.opbnbscan.com/tx/0x9a454e19adb22246c59b12bbbcf228d721df138b17003d1894c762755dc7999f) |

The Muffle Test Token (MTT) lets anyone test token transfers without asking for tokens: anyone can mint up to 1,000 per call. It is deployed at [`0x1941e72b…5bd4`](https://testnet.bscscan.com/address/0x1941e72b7242665c010bb72a68b8e61850fe5bd4) on BSC testnet and [`0xe399c427…2701`](https://testnet.opbnbscan.com/address/0xe399c427832090228300f76ba65f5b1acd132701) on opBNB testnet. Bridge deposits go to the opBNB L1StandardBridge proxy at `0x677311Fd2cCc511Bbc0f581E8d9a07B033D5E840`; the address the opBNB documentation lists as L1StandardBridge is an older implementation contract, which we confirmed on chain before using the proxy.

### 10.3 Tests

82 automated tests cover the fail-closed behaviour, the single retry, the host allow-list, the in-flight limit, the static ban on network calls outside `net.ts`, the CSP, the keystore, testnet-only chains, the log query range, the connection ledger, the exit check, the UDP bypass, the RPC endpoint's origin rule, a failed balance read, the report format with its p95, the socket lock (a blocked connect, every form of `Socket#connect` arguments, Node restored afterwards, only listed gateways let through), the separate exit for each broadcast (a shared exit is refused, and nothing is sent when no other is found), replacing an exit that is slow, silent or dead, and where `muffle mcp` sends each kind of request. GitHub Actions runs them on every push, then builds the site and runs the browser leak test with its control run. We also ran a browser test script against the production build: 54 checks from creating a wallet to sending, minting, bridging, the leak test, Reveal and a new exit. Its most recent run passed 53; the one failure was the script looking for the exit country before the lookup had returned. The script drives a local Chrome with our test key, so it is not part of the repository.

## 11. Limitations

- **The wallet is testnet only.** It refuses other chain ids. Mainnet appears only in the CLI: reads in the routing report, and `muffle mainnet-proof`, which sends one zero-value transfer to its own address from a separate key. A mainnet wallet needs a review of the RPC providers and a decision on how to fund the user's first transaction without linking it to their identity.
- **Latency and exits vary.** Tunnel setup ranged from 15 to 59 seconds in our tests. Once, five exits in a row failed to answer and setup failed; the wallet now tries up to ten. An exit that is slow, silent or dead is replaced on its own (section 5.6), which took 39 to 57 seconds in our three tests. When no exit can be reached, for example on a network that blocks port 9001, the wallet says so and offers a reconnect.
- **The exit sees destinations.** The exit gateway knows which RPC host is being contacted and sees an encrypted TLS stream. Request sizes and timing at the exit are not padded by Muffle.
- **The page host and nym-api see the user's IP.** The page host sees it once when the page loads; running `muffle serve` locally removes that. If the browser has dropped the Nym client from its cache by the time you send, it is fetched from the page host again. nym-api sees it when the tunnel fetches the gateway list, as for every Nym client.
- **The browser is not the page.** Muffle routes the page's own requests. The browser's own traffic and other tabs are untouched. Explorer links open outside the mixnet, and the wallet says so next to them.
- **History is recent only.** Public RPCs cap log queries (10,000 blocks on BSC testnet), so on-chain history covers about 70 minutes on BSC testnet and 2.8 hours on opBNB testnet. The wallet keeps its own list of what it sent.
- **The Node lock covers this process.** It works on Node's socket methods, so a native addon or a child process that opens its own sockets is outside it. Muffle starts neither. The network box (section 7.3) has no such gap, but it needs Linux and root, so it is a test and a server setup, not something the wallet's user runs.
- **A separate exit does not hide the sender.** It removes the link by IP address between reads and a broadcast. The address that signed the transaction is on chain for everyone.
- **A broadcast costs a second tunnel.** If it is not ready when the user presses Send, the send waits for it.
- **`muffle mcp` routes BNB RPC calls only.** Tools that need another host, such as Greenfield storage providers, ENS on Ethereum or the dApp search, are refused rather than sent direct.

## 12. Next steps

- Choose exits on purpose, using nym-api's node descriptions that Muffle already reads, so a user can avoid an exit that is slow or in a jurisdiction they do not want.
- Run the CLI and `muffle rpc` on `smolmix`, Nym's TCP and UDP tunnel, which would let agents route raw sockets and DNS, not only HTTPS.
- A mainnet build of the wallet with the same checks, after the provider review above.
- Run `muffle rpc` in the network box as a small self-hosted gateway for a team or a group of agents.

## References

1. Nym, *Planning an integration: prove the traffic went through the mixnet*. https://nym.com/docs/developers/integrating
2. Nym, *Browser routing checks*. https://nym.com/docs/developers/browser-routing
3. Nym, *mix-fetch*. https://nym.com/docs/developers/mix-fetch
4. Nym, *smolmix*. https://nym.com/docs/developers/smolmix
5. BNB Chain, *JSON-RPC endpoints*. https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/
6. BNB Chain, *opBNB network information*. https://docs.bnbchain.org/bnb-opbnb/get-started/network-info/
7. OWASP, *Password Storage Cheat Sheet* (PBKDF2 iteration guidance). https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
8. Node.js, *Diagnostics Channel*. https://nodejs.org/api/diagnostics_channel.html
9. Nym, *Routing report*. https://nym.com/docs/developers/routing-report
10. BNB Chain, *BNB Chain Privacy Whitepaper: Selective Visibility for Open Finance*, December 2026. https://bnbchain.ghost.io/content/files/2026/12/1207_BNB_Chain_Privacy_Whitepaper.pdf
11. Nym, *NYM token is now live on Binance Smart Chain* (forum announcement with the BSC contract address), September 2025. https://forum.nym.com/t/nym-token-is-now-live-on-binance-smart-chain/1853
12. Chrome DevTools Protocol, *Page.setBypassCSP* and the *Network* domain. https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-setBypassCSP
13. Nym, *Integration guidance* (on rotating the exit or IPR per request). https://zcash-sdk.nym.com/guidance
14. BNB Chain, *bnbchain-mcp*, the MCP server published as `@bnb-chain/mcp`. https://github.com/bnb-chain/bnbchain-mcp
15. Nym, *Limitations* (on requests that share an exit gateway). https://nym.com/docs/developers/limitations
16. *ERC-8004: Trustless Agents*. https://eips.ethereum.org/EIPS/eip-8004
