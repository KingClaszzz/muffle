# Muffle: architecture

Muffle is a wallet for BNB Smart Chain and opBNB that sends every network request through the Nym mixnet. RPC providers, price APIs and anyone watching the network path never learn which IP address a wallet belongs to. The wallet shows the route of each request as it happens and generates the routing report from its own traffic.

Status: 23 Dec 2026. The wallet runs on testnet only (BSC testnet 97, opBNB testnet 5611). The CLI also reads BSC mainnet in the routing report, and `muffle mainnet-proof` sends one zero-value transfer there with a separate key.

## 1. What problem this solves

A normal wallet sends every balance check, nonce lookup and signed transaction to an RPC provider over a direct connection. The provider sees the IP address next to the wallet address on every request, and so do the price API and the block explorer the wallet calls. That is enough to tie a wallet to a home, an office or a person, even when the wallet address itself reveals nothing.

Muffle keeps the wallet address public (that is how a chain works) but removes the IP address from the picture: the provider sees a request from a Nym exit gateway, not from the user.

Out of scope, stated plainly: onchain address privacy, MEV protection and swap routing. The chain still links transactions sent from the same address. The track lists these as outside its scope too.

## 2. Surfaces

| Surface | What it is | Why it exists |
|---|---|---|
| Web wallet | Static single-page app. Create or import a key, see balances on two chains, send BNB and BEP-20 tokens, see history, watch every request's route live, try to make it leak. | The product a person uses. |
| `muffle` CLI | Node agent using the same core: `balance`, `send`, `bridge`, `report`, `leak-test`, `mainnet-proof`, `agent-check`. | Runs the same flows headless, and runs the Node bypass check and socket lock, which only work in Node. |
| `muffle rpc` | A JSON-RPC endpoint on `127.0.0.1` that forwards every call through the mixnet. | Any existing wallet, script or agent (MetaMask custom network, Foundry, Hardhat, an AI agent's RPC client) gets the same routing without changing its code. |
| `muffle mcp` | BNB Chain's own MCP server (`@bnb-chain/mcp`, unchanged) on stdio, inside Muffle's process. Its global `fetch` is replaced before it loads: reads go to the read RPC flow, signed transactions to the broadcast RPCs, nym-api calls from the Nym client go to its declared flow, and any other host is refused. | An AI agent in Claude, Cursor or any MCP client gets BNB Chain's 49 tools with every call through the mixnet. `muffle agent-check` drives it the way a client does and writes `evidence/agent-report.md`; with `--register` it also registers the agent's ERC-8004 identity (agent 3419 on BSC testnet). |
| `muffle serve` | Serves the built web wallet from `127.0.0.1`. | Removes the last third-party clearnet flow: run locally, the only direct connections left are Nym's own. |

All five share one core, so the report measures the code the wallet actually runs.

## 2a. Review after the spikes (what changed and why)

A plain "wallet with mixFetch" is what most entries in this track will build. These changes are what make Muffle harder to beat on the four scored criteria:

1. **Leak test anyone can press.** The wallet has a "Try to leak" panel that deliberately opens direct connections to a routed host through seven browser paths: `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, an image and a script tag. Each one must be blocked. CSP blocks them and the page counts every block through the `securitypolicyviolation` event, which covers the paths Nym's documented fetch/XHR guard cannot see.
2. **Any wallet or agent can use it** (`muffle rpc`). Network privacy stops being a feature of one wallet.
3. **No third-party clearnet flow in local mode** (`muffle serve`).
4. **New exit on demand.** A fresh client identity picks a new exit (every test run so far left from a different one). "New exit" stops the tunnel and reloads the page with a new random client id, so nothing tied to the old identity stays in memory; the key stays sealed and the user unlocks again. The wallet holds one account at a time, so one tunnel never carries two accounts. The CLI gets a new identity per process.
   **Each broadcast gets its own exit.** mix-fetch allows one tunnel per WASM instance, so `src/core/nym.ts` loads the module again under a URL with a new fragment, which is a new instance. `src/core/sendexit.ts` opens that tunnel, checks that its address was not used by the reads or an earlier broadcast (three tries, the next one starting next to a slow one after 25 s; if all fail, nothing is sent), and closes it after the broadcast.
5. **Tunnel watch.** An exit can accept the tunnel and then go silent (seen in a browser test on 16 Dec 2026: mix-fetch failed the tunnel 76 s after "ready"). The wallet polls the tunnel state every 3 s and stops sending the moment it fails. `src/core/switchexit.ts` then replaces the exit without a reload (web wallet only). It does the same when the first tunnel is not up after 20 s, or when a request has waited 20 s with no reply of any kind coming back: it opens another tunnel (two at once when the old one is already dead or the first replacement did not answer), moves the reads to the first one that answers, and closes the rest. An extra tunnel that is not up after 45 s is dropped. An exit that did work is replaced at most five times per page. Only when no exit can be reached does the wallet offer Reconnect. `muffle rpc` exits with a message instead of forwarding into a dead tunnel.
6. **Reads and broadcasts go to different providers.** Balance reads use one RPC; a signed transaction is sent to two other RPCs at once. No single provider sees both what the wallet watches and what it sends, and a broadcast survives one provider being down.
7. **Exit shown, not just claimed.** The echo service's view of the exit IP, and the exit's country from a geo lookup made through the mixnet, appear in the wallet.
8. **Report reproducible by a judge with one command**: `npm run muffle -- report --runs 20 --baseline`. GitHub Actions runs the same command daily and on demand on a machine that is not ours (`.github/workflows/routing-report.yml`), and runs the browser leak test with its control run on every push (`.github/workflows/ci.yml`).
9. **The visual is the data.** The mixnet view in the wallet animates real requests from the log (one per request, with its real duration), not a looping decoration.
10. **Only port 443.** viem's default BSC testnet RPC is on port 8545; Nym exits apply a port policy, so every RPC used is an `https://` endpoint on 443.

## 3. Decisions

| Question | Decision | Reason |
|---|---|---|
| Backend server | None. The web wallet is static files. | Any server we ran would be one more party that sees the user's IP. With no server there is nothing to leak to. |
| Database | None. The key stays on the user's device in localStorage, encrypted with their password. The list of transactions sent from this browser sits next to it, unencrypted: hashes, amounts and recipients, all of which are public on chain. | No accounts, no shared state. A database would need a server (see above). |
| AI | None. | It is not scored, and an LLM API call would be another outbound flow carrying user data to a third party. It adds risk and no value here. |
| Fallback to direct connections | Never. If the tunnel is down, the wallet waits and says so. | A silent fallback is the usual way privacy tools leak. Fail closed. |
| Framework | Vite + React + TypeScript for the web, plain Node 22.17+ for the CLI. | Static output, easy CSP headers, no server functions. |
| Chain library | viem, with its HTTP transport's `fetchFn` set to `mixFetch`. | viem is the standard; one swap of the fetch function routes every RPC call. |
| Hosting | Vercel static, CSP set in `vercel.json`. | Free, and the CSP header is the enforcement layer (section 6). |

## 4. Architecture

```
 user's device
 ┌───────────────────────────────────────────────────────────────┐
 │ UI (React)                                                    │
 │   │                                                           │
 │ core                                                          │
 │   ├─ keystore      key encrypted with the user's password     │
 │   ├─ chains        BSC testnet, opBNB testnet (viem clients)   │
 │   ├─ routed()      the only network function: mixFetch + log   │
 │   ├─ flows         registry of every allowed destination       │
 │   └─ guard         traps any direct request, CSP backs it up   │
 │   │                                                           │
 │ mix-fetch (WASM worker) ── wss:9001 ──► Nym entry gateway      │
 └───────────────────────────────────────────────────────────────┘
                                   │ mixnet (3 mix layers)
                                   ▼
                         Nym exit (IPR) ──► RPC / price API / echo
```

Rules the code follows:
- `routed(flowId, url, init)` is the only way core code reaches the network. It refuses a URL whose host is not registered under that flow.
- Each call records flow, host, method, bytes, duration and result into an in-memory log. The UI's Routes panel and the report read the same log.
- The main tunnel, used for every read, comes up once at unlock (setup is 4 to 30 s), followed by one warm-up request. Each broadcast uses a second, short-lived tunnel, opened when a send becomes likely. The UI shows the tunnel state the whole time.

## 5. Outbound flows

Every destination the app talks to. This table becomes part 1 of the routing report.

| ID | Destination | Route | What goes over it |
|---|---|---|---|
| F1 | BSC testnet read RPC (`bsc-testnet-rpc.publicnode.com`) | mixnet | chain id, balances, nonce, gas, token balances (Multicall3), receipts, token transfer logs |
| F2 | BSC testnet broadcast RPCs (`bsc-testnet-dataseed.bnbchain.org`, `bsc-testnet.bnbchain.org`) | mixnet | signed transactions only |
| F3 | opBNB testnet read RPC (`opbnb-testnet.publicnode.com`) | mixnet | same as F1 for opBNB |
| F4 | opBNB testnet broadcast RPC (`opbnb-testnet-rpc.bnbchain.org`) | mixnet | signed transactions only |
| F5 | Price API (`data-api.binance.vision`) | mixnet | BNB/USD, once a minute while the wallet is open |
| F6 | Echo service (`api.ipify.org`) | mixnet | the IP address a server sees, on demand |
| F7 | Geo lookup of the exit IP | mixnet | the exit's country, on demand |
| F8 | Echo service, direct (`api4.ipify.org`) | clearnet | only when the user presses Reveal or the CLI runs `report --baseline`; asks first, because it shows the real IP to the echo service. A different host from F6, so `api.ipify.org` stays mixnet-only in CSP and the guard |
| F9 | Nym API topology (`validator.nymtech.net`) | clearnet | gateway list before the tunnel exists; Nym says every report has this flow |
| F10 | Nym entry gateway (`wss://…:9001`) | clearnet | the encrypted mixnet traffic itself |
| F11 | App host (Vercel) | clearnet | loading the static files, once, before any wallet data exists; no keys, addresses or requests pass through it. Gone in `muffle serve` mode |

Not present on purpose: analytics, error tracking, web fonts from a CDN (fonts are bundled), explorer APIs (history comes from RPC). Explorer links only open when the user clicks one, and the link says it leaves the mixnet.

DNS: mix-fetch resolves host names inside the mixnet (Nym mix-dns docs), so the local resolver never sees the RPC or price host. The library asks 9.9.9.9 first. On 25 December 2026 that resolver had no answer for `bsc-testnet-rpc.publicnode.com` in three of three tries, which cost every first balance read 5 to 8 seconds, so Muffle asks 1.1.1.1 first, then 8.8.8.8, then 9.9.9.9.

## 6. Leak prevention and detection

Nine layers, because each one alone has holes:

1. **Design**: core code can only call `routed()`. A lint rule bans `fetch`, `XMLHttpRequest` and `WebSocket` outside the network module.
2. **Detection (browser)**: at startup, wrap `window.fetch` and `XMLHttpRequest.prototype.open`. A direct request to any registered host is blocked and logged as a leak in the Routes panel. Per Nym's browser-routing guide, this does not see beacons, EventSource, WebSocket or image and script tags, so layer 3 covers those.
3. **Enforcement (browser)**: CSP `connect-src 'self' wss://*:9001 https://validator.nymtech.net https://api4.ipify.org; worker-src 'self' blob:`. WebSockets are limited to port 9001, where Nym gateways listen; every routed host is on 443. The RPC, price and echo hosts are not in the list, so the browser refuses any direct connection to them, whatever code tries it.
4. **Detection (Node CLI)**: subscribe to the `net.client.socket` and `udp.socket` diagnostics channels before the tunnel starts. Any socket opened during the app phase to a host the tunnel did not use is a bypass, except an entry gateway in nym-api's list (a broadcast's own tunnel connects to one), and so is any UDP socket, since Muffle makes no UDP requests. Prints PASS or FAIL and exits non-zero on FAIL. Needs Node 22.17 or later (older versions can print PASS for a real bypass).
5. **Detection (browser, independent)**: the wallet reads `performance.getEntriesByType('resource')`, a record the browser keeps on its own, and lists every origin the page loaded from. If any routed host shows up there, the panel says so. Requests made inside the mixnet worker (the gateway list and the gateway WebSocket) are not in this record. Chrome also records an image or script that CSP refused, with a duration of 0; those are shown as refused, not as a leak.
6. **Control run (browser)**: `npm run leak-control` runs the wallet's leak test in Chrome twice and reads the result from the DevTools protocol, not from Muffle's code: once as shipped, and once with Chrome told to ignore the CSP. With the CSP, none of the seven paths reached the RPC; with it ignored, all seven did. Without the control, a test that blocks everything could also be a test that never sends anything.
7. **Enforcement (Node)**: with the tunnel up, a lock on `net.Socket.prototype.connect` and `dgram.Socket.prototype.send` refuses a connection to any host other than nym-api, the gateway used during setup and the entry gateways nym-api lists, and every UDP send, before a packet leaves. Loopback stays open for `muffle rpc`. `muffle report`, `muffle rpc`, `muffle mcp` and `mainnet-proof` all run with it.
8. **Control run (Node)**: `muffle leak-test` tries six ways out of the process (fetch, https.request, tls.connect, net.connect, WebSocket, UDP DNS) with the lock on, then off. A path reached the host if it got an answer or Node reported a new connection to the host. On 24 Dec 2026 none got out with the lock and all six did without it (`evidence/leak-test-node.json`).
9. **Enforcement outside the process (Linux)**: `scripts/box.py` runs commands in a network namespace behind a packet filter that lets through nym-api and Nym entry gateways only, DNS refused. It tries direct paths on purpose, repeats them without the filter as a control, and captures every packet that leaves. GitHub Actions runs the report and the agent check in it; on 24 Dec 2026 none of ten direct paths got out, all ten did in the control, and all 11,729 packets Muffle sent went to Nym (`evidence/box-report.md`).

Positive proof goes one step further than comparing addresses: the report and the wallet look up the address the echo service saw in nym-api's list of described nodes (`/api/v1/nym-nodes/described`), as Nym's integration guide asks, and name the Nym exit gateway that owns it.

Known limits, copied into the report: the Node check sees new TCP sockets and every UDP socket the process creates (`udp.socket`), but not reused keep-alive sockets, the operating system resolver or worker threads; the browser guard sees fetch and XHR only. CSP is the backstop for the browser, and the socket lock for Node. The lock cannot stop a native addon that opens its own sockets; the network box can.

## 7. Latency

Measured on 16 Dec 2026 from Jakarta with `@nymproject/mix-fetch` 3.1.2:

| Step | Direct | Mixnet |
|---|---|---|
| Tunnel setup | none | 10.3 s |
| First request | 0.5 s | 10.2 s |
| BSC testnet `eth_blockNumber`, first | 0.3 s | 9.9 s |
| Same, second | | 0.8 s |

Second run, a real transfer through viem with `fetchFn` set to the routed function (tx `0xf3d1446e683b2501ec679666c3c19b99ddf2076af9c184354b155b7841df5e14`, BSC testnet block 148740780):

| Step | Mixnet |
|---|---|
| Tunnel setup | 20.7 s |
| `eth_getBalance` (first request) | 13.9 s |
| `eth_fillTransaction` | 0.8 s |
| `eth_sendRawTransaction` | 0.7 s |
| `eth_getTransactionReceipt` | 0.75 s |
| Click to confirmed receipt | 2.4 s |

What the design does about it:
- Start the tunnel at unlock and send a warm-up request, so the first screen does not wait twice.
- One batched JSON-RPC request for the dashboard (viem `batch: true`) and Multicall3 for token balances, instead of one request per token.
- At most 3 requests in flight. Nym's docs say concurrent requests queue at the sender anyway.
- No dependent chains of requests on the send path: nonce, gas price and gas estimate go in one batch.

## 8. Keys

- Created in the browser with viem, or imported (private key or 12-word phrase).
- Stored encrypted: AES-GCM with a key derived from the user's password (PBKDF2, 600k iterations, WebCrypto). Never sent anywhere.
- Testnet only in the app. It refuses mainnet chain ids, and the UI says so. `muffle mainnet-proof` reads a separate key, `MUFFLE_MAINNET_KEY`, and only sends a zero-value transfer to that key's own address.
- Export shows the key once, after the password.

## 9. Threat model

| Who | Sees without Muffle | Sees with Muffle |
|---|---|---|
| RPC provider | user IP + wallet address + every query | exit gateway IP + wallet address + every query |
| Price API | user IP | exit gateway IP |
| ISP / local network | which RPC and price hosts the user talks to (DNS, TLS SNI) | a connection to a Nym gateway, nothing more |
| Nym exit (IPR) | n/a | destination IP and port, TLS-encrypted content; not the user's IP, not the host name |
| App host | user IP on page load | same, once, before any wallet data exists |
| Chain observers | address links | address links (out of scope) |

Things Muffle does not claim: hiding that the user runs Nym, protecting against a global observer correlating timing, or unlinking addresses onchain.

## 10. BNB Chain use

- Two chains, BSC testnet and opBNB testnet, switchable, each with its own routed RPC flow and latency numbers.
- Native BNB and BEP-20 transfers, signed locally, broadcast through the mixnet.
- Multicall3 for balances; token transfer logs for history.
- opBNB bridge deposit from BSC testnet through the L1StandardBridge, routed.
- BNB Chain's MCP server (`@bnb-chain/mcp`) run unchanged through the mixnet by `muffle mcp`, testnet transactions and BSC mainnet reads.
- BSC mainnet reads of the NYM token contract in the routing report.

## 11. Routing report

Generated by `muffle report` (Node) in the format of Nym's routing-report page:

1. Outbound flows: the table in section 5, with request counts from the run.
2. Source IP: echo through the mixnet vs direct, with the direct IP replaced by a documentation address before it is saved.
3. Bypass check: hosts and connection counts per phase, PASS or FAIL, and the limits.
4. Latency: tunnel setup on its own line, then the median of N runs per flow, mixnet vs direct.

The web wallet shows the same four parts live in its Routes panel, from the same log.

## 12. Testing

- Unit (Vitest): flow registry refuses unknown hosts; guard blocks direct requests to registered hosts; keystore round trip and wrong-password failure; testnet-only chain check.
- Browser (Puppeteer): CSP blocks a direct `fetch` to the RPC host; the app stays fail-closed when the tunnel is down.
- Live: `muffle report` against the real mixnet and both testnets, output committed to `evidence/`.
