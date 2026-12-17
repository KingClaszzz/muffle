<p><img src="public/favicon.svg" width="64" height="64" alt="Muffle logo, a pixel letter M"></p>

# Muffle

A BNB Chain testnet wallet that sends every network request through the Nym mixnet, and shows the proof from its own traffic.

![Muffle landing page: "Send BNB without sending your IP", with a 3D lane of Nym gateways replaying real requests](docs/img/landing.png)

Built for the BNB Chain Privacy Hackathon, Nym track. Testnet only: BSC testnet (97) and opBNB testnet (5611).

Live: [muffle-mu.vercel.app](https://muffle-mu.vercel.app). Whitepaper: [docs/WHITEPAPER.md](docs/WHITEPAPER.md).

## What is different

A wallet that "uses Nym" is easy to claim and hard to check. Muffle is built so each claim can be checked by someone who does not trust us.

- **No silent fallback.** If the tunnel is down, requests wait and then fail. Nothing retries over the clearnet. A test fails the build if any file outside `src/core/net.ts` calls a network API (the leak test and its guard are the two allowed exceptions, and they exist to be blocked).
- **The exit is confirmed, not assumed.** Comparing two IP addresses only shows they differ. Muffle also looks the exit address up in nym-api and names the Nym node that owns it, as Nym's integration guide asks. All 12 exits we checked so far were registered Nym exit gateways.
- **Proof from records Muffle does not write.** The browser's Resource Timing record, a Chrome NetLog of a full session, and Node's own socket events (TCP and UDP). A direct request from the page or the CLI would show up in them; the limits of each are listed below and in the report.
- **A leak test anyone can press.** The wallet tries seven ways to reach the BSC RPC directly, through the guard and around it. CSP blocks all seven.
- **Your existing wallet can use it.** `muffle rpc` serves JSON-RPC on 127.0.0.1 through the mixnet. We sent a transaction from MetaMask this way. Foundry and agents can use the same endpoint.
- **Reads and broadcasts go to different providers**, both through the mixnet, so the RPC that sees your balance checks is not the one that sees your transaction.
- **Two BNB chains and the bridge between them**: BSC testnet, opBNB testnet and the opBNB L1 bridge deposit, with a test token anyone can mint.
- **No server.** The wallet is static files. Keys are encrypted in the browser.

## What it proves

From the routing report run on 16 Dec 2026 ([evidence/routing-report.md](evidence/routing-report.md)):

- The RPC, the price API and the echo service saw `128.127.180.238`, not our address. nym-api lists that address as Nym node 2769 (`stake-07.turquoiselab.io`), an IPR exit gateway in Belgium.
- Through the mixnet a call took about 1 s (BSC `eth_blockNumber` median 1.28 s); direct, 0.29 s. Setting up the tunnel took 36.8 s, and the first request to each new host took 10 to 14.5 s.
- A tBNB transfer on each chain was prepared, signed and broadcast through the mixnet: BSC [0x0fd0433c…ecb7](https://testnet.bscscan.com/tx/0x0fd0433c0a291f4dc54b126689027c161fb4ad18ebe11ee2e6f09945d417ecb7), opBNB [0x060238fd…9add](https://testnet.opbnbscan.com/tx/0x060238fdf3716d61f1f36eb56555051180b5de5de4305ccb8e1321ff9ffc9add).
- The bypass check passed on Node 22.24.0. It watches new TCP sockets and every UDP socket. While the app ran, the only new socket was the declared nym-api lookup; the other direct sockets were the baseline calls, which go direct on purpose.

From the browser leak test against the production build ([evidence/leak-test-browser.json](evidence/leak-test-browser.json)): seven ways a page can reach the BSC RPC directly (fetch, XMLHttpRequest, WebSocket, EventSource, sendBeacon, image, script tag). The CSP header blocked all seven. The page's guard blocked the first five on its own.

From a Chrome NetLog of a full wallet session, two tunnels and four transactions included ([evidence/browser-netlog.json](evidence/browser-netlog.json)): the page connected only to its own host, the Nym API, the Nym gateway of each tunnel and, after consent, the direct echo. None of the eight routed hosts was contacted directly.

Other transactions sent through the mixnet: the Muffle Test Token deploys on [BSC testnet](https://testnet.bscscan.com/tx/0xe05f692a9e251d7a279581ee22e0544a8cfef4691ca8b0efe17ba5d346eaa661) and [opBNB testnet](https://testnet.opbnbscan.com/tx/0x9a454e19adb22246c59b12bbbcf228d721df138b17003d1894c762755dc7999f), a [bridge deposit](https://testnet.bscscan.com/tx/0x018015998163c77eaa4acc0c1dda2bd5e4bc3f9b85c21407c35b75b8e07e146d) from BSC testnet to opBNB testnet, an [MTT transfer](https://testnet.bscscan.com/tx/0x436408dffbd38b79becab0299b7afd64eb6a73745e2dfbeb932df517c99682bf), and a [transfer signed in MetaMask](https://testnet.bscscan.com/tx/0xaf99d51b98a6ace2b1759f261dd03f809302156c7e03f7185c94ec6f25bab6aa) with `muffle rpc` as its network RPC.

## Screens

The wallet after the tunnel came up: balances on both chains read through the mixnet, the live request lane, and the exit with the Nym node that owns it. The real address stays hidden until you press Reveal.

![Muffle wallet with balances, the request lane and the Nym exit confirmed in nym-api](docs/img/wallet.png)

| The leak test | The browser's own record |
| --- | --- |
| ![Leak test: seven direct paths to the BSC RPC, all blocked by CSP](docs/img/leak-test.png) | ![Connection ledger from Resource Timing: no mixnet host reached directly](docs/img/ledger.png) |

The evidence section on the landing page shows the code every request passes through, Chrome's network log and the socket events from the last report run.

![Evidence section: net.ts excerpt, Chrome network log, socket events](docs/img/evidence.png)

<img src="docs/img/mobile.png" width="300" alt="Muffle landing page on a phone">

## How the pieces fit

```mermaid
flowchart LR
  subgraph device["Your device"]
    W["Web wallet"]
    C["muffle CLI"]
    M["MetaMask, Foundry, agents"] -->|"JSON-RPC, 127.0.0.1:8545"| R["muffle rpc"]
  end
  W --> N["net.ts routed()"]
  C --> N
  R --> N
  N -->|mix-fetch| G["Nym entry gateway"]
  G --> L["Three mix layers"]
  L --> X["Nym exit gateway"]
  X --> BSC["BSC testnet RPCs"]
  X --> OP["opBNB testnet RPCs"]
  X --> P["Binance price API"]
  X --> E["Echo and exit country"]
  N -.->|"declared clearnet: gateway list, exit check"| API["nym-api"]
  N -.->|"only after you agree"| D["Direct echo"]
```

Solid lines go through the mixnet. Dotted lines are the only direct connections, each listed with its reason in [src/core/flows.ts](src/core/flows.ts) and in the routing report.

## Run it

Node 22 or newer.

```sh
npm install
npm run build
npm run muffle -- serve          # the wallet at http://127.0.0.1:4173, no third-party host involved
```

The CLI reads a test key from `MUFFLE_TEST_KEY` (environment or `.env.local`):

```sh
npm run muffle -- balance
npm run muffle -- send --to 0x... --amount 0.0001 [--chain opbnb] [--token 0x...]
npm run muffle -- bridge --amount 0.0001
npm run muffle -- rpc --chain bsc    # JSON-RPC on 127.0.0.1:8545 for MetaMask, Rabby, Foundry or an agent
npm run muffle -- report --runs 5 --baseline --send
```

`report` writes `evidence/routing-report.md` and `.json`. Its bypass check uses Node's `net.client.socket` diagnostics channel, which needs Node 22.17+, 24.2+ or 25+; on older Node it reports UNSUPPORTED rather than a pass.

## How it works

- `src/core/net.ts` is the only module allowed to touch the network. `routed()` sends a request through mix-fetch, refuses any host not listed for its flow, and waits for the tunnel instead of falling back to a direct connection. A test fails the build if any other file calls `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` or `sendBeacon`.
- `src/core/flows.ts` lists every destination. Seven flows go through the mixnet: a read flow and a broadcast flow for each chain (five RPC hosts in all), price, echo and exit country. Four are direct, each with its reason: the Nym gateway list, the gateway connection itself, the page host, and the direct echo that only runs after the user agrees.
- Reads and broadcasts use different providers. A transaction is prepared with the read RPC, signed on the device, then sent to every broadcast RPC at once.
- In the browser, two layers stop a direct request to a routed host: a guard that wraps the page's network APIs, and a CSP whose `connect-src` lists none of those hosts. The leak test in the wallet tries each layer on its own.
- The wallet also shows the browser's own record of the connections the page made (the Resource Timing API, which Muffle's code does not write) and checks it against the routed hosts. The mixnet worker fetches its gateway list and opens the gateway connection itself, so those do not appear there; the Chrome NetLog above covers them. The wallet also looks up the exit address in nym-api and shows which Nym node owns it. An image or script that CSP refused is listed as refused, not as a leak.
- Keys are encrypted with the user's password (PBKDF2-SHA256, 600,000 iterations, AES-GCM) and stay in the browser.
- No server, database, analytics, third-party fonts or scripts.

The whitepaper, [docs/WHITEPAPER.md](docs/WHITEPAPER.md), explains the problem, threat model, design, verification and results in one place, with the code it relies on. The design notes and flow table are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Contracts

Muffle Test Token (MTT), 18 decimals. Anyone can mint up to 1,000 per call, so you can test token sends without asking us for tokens.

| Network | Address |
| --- | --- |
| BSC testnet | [0x1941e72b7242665c010bb72a68b8e61850fe5bd4](https://testnet.bscscan.com/address/0x1941e72b7242665c010bb72a68b8e61850fe5bd4) |
| opBNB testnet | [0xe399c427832090228300f76ba65f5b1acd132701](https://testnet.opbnbscan.com/address/0xe399c427832090228300f76ba65f5b1acd132701) |

The opBNB testnet bridge deposit goes to the L1StandardBridge proxy `0x677311Fd2cCc511Bbc0f581E8d9a07B033D5E840`. The address listed as L1StandardBridge in the opBNB docs (`0xddB9…5B46`) is an older implementation contract; we checked both on chain.

## Limits

- Testnet only. Muffle refuses any other chain id.
- The mixnet hides who sends a request, not what is on chain: addresses and amounts are public as on any EVM chain.
- Nym exits vary. In our browser tests the tunnel took 15 to 59 seconds to come up. Once, five exits in a row did not answer and the setup failed (the wallet now tries up to ten). Once, an exit accepted the tunnel and then went silent; the wallet notices within seconds, stops sending and offers Reconnect, which reloads the page with a new Nym identity.
- Explorer links open outside the mixnet, and the wallet says so next to them.
- Muffle routes the page's own requests, not the browser's: in the same NetLog, Chrome itself called Google for updates, autofill and its password leak check.
- On-chain history covers recent blocks only, because the public RPCs cap log queries: about 70 minutes on BSC testnet and 2.8 hours on opBNB testnet. The wallet keeps its own list of what it sent.

## Tests

```sh
npm test
```

46 tests: fail-closed behaviour, a failed balance read reported as an error rather than 0, one retry of a failed read through the tunnel (never direct, never for a broadcast), the host allow-list, the in-flight limit, no network calls outside `net.ts`, CSP never allowing a routed host and matching `vercel.json`, the keystore, testnet-only chains, the log query range, the connection ledger, the exit check against nym-api, a UDP socket caught by the bypass check, `muffle rpc` serving wallet extensions but not web pages, and the report format.

## References

- [Nym: prove the traffic went through the mixnet](https://nym.com/docs/developers/integrating)
- [Nym: browser routing checks](https://nym.com/docs/developers/browser-routing)
- [Nym: mix-fetch](https://nym.com/docs/developers/mix-fetch)
- [BNB Chain: JSON-RPC endpoints](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/)
- [BNB Chain Privacy Hackathon](https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon)
