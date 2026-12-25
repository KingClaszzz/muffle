<p><img src="public/favicon.svg" width="64" height="64" alt="Muffle logo, a pixel letter M"></p>

# Muffle

[![CI](https://github.com/KingClaszzz/muffle/actions/workflows/ci.yml/badge.svg)](https://github.com/KingClaszzz/muffle/actions/workflows/ci.yml)

A BNB Chain testnet wallet that sends every network request through the Nym mixnet, and shows the proof from its own traffic.

![Muffle landing page: "Send BNB without sending your IP", with a 3D lane of Nym gateways replaying real requests](docs/img/landing.png)

Built for the BNB Chain Privacy Hackathon, Nym track. The wallet runs on BSC testnet (97) and opBNB testnet (5611). On BSC mainnet, the routing report reads through the mixnet and the CLI sent one transaction through it: [0x5d0c1edf…9b0d](https://bscscan.com/tx/0x5d0c1edf8cb18e56fb777626ad3f7507e052a01d0f3875007c76882efff89b0d).

Live: [muffle-mu.vercel.app](https://muffle-mu.vercel.app). Whitepaper: [docs/WHITEPAPER.md](docs/WHITEPAPER.md).

## Where each judging criterion is shown

| Criterion | Where to check it |
| --- | --- |
| Network-flow coverage (30%) | Every destination with its route and, for each direct one, the reason: [src/core/flows.ts](src/core/flows.ts), part 1 of the [routing report](evidence/routing-report.md), and the first table on the [live site](https://muffle-mu.vercel.app/#routes). `routed()` refuses any host not listed for its flow and never falls back to a direct connection. In the browser, CSP and a guard block direct requests; the [control run](evidence/leak-control-browser.json) shows the same seven paths do reach the RPC once the CSP is ignored. In Node, a socket lock refuses any host that is not nym-api or a Nym entry gateway; `muffle leak-test` shows six paths blocked with it and all six getting out without it ([result](evidence/leak-test-node.json)). From outside the process, [scripts/box.py](scripts/box.py) runs Muffle in a network that can reach only Nym ([result](evidence/box-report.md): 11,729 packets left, none to another host). |
| Routing report (25%) | [evidence/routing-report.md](evidence/routing-report.md), from one command. All four parts Nym asks for, the exit confirmed as a Nym node in nym-api, the separate exit of each broadcast, a bypass check on TCP and UDP sockets, median and p95 over 20 runs. GitHub Actions runs it [daily and on demand](.github/workflows/routing-report.yml) on a machine that is not ours, with the Node leak test and the agent check, and repeats it inside the network box. |
| End-to-end on BNB (25%) | The [live wallet](https://muffle-mu.vercel.app/wallet) sends tBNB and a BEP-20 token on BSC testnet and opBNB testnet, mints, and bridges BSC to opBNB, all through the mixnet. MetaMask sent a transaction through `muffle rpc`, BNB Chain's own MCP server sent one through `muffle mcp` ([agent report](evidence/agent-report.md)), and `muffle mainnet-proof` sent one on BSC mainnet ([0x5d0c1edf…9b0d](https://bscscan.com/tx/0x5d0c1edf8cb18e56fb777626ad3f7507e052a01d0f3875007c76882efff89b0d)). Every transaction is listed below with its explorer link. |
| BNB stack (20%) | BSC testnet and opBNB testnet, BNB Chain's own dataseed RPCs for broadcasts, a BEP-20 token deployed on both chains, Multicall3 for balances, the opBNB L1StandardBridge, BSC mainnet reads of the NYM token contract through the mixnet, and BNB Chain's MCP server (`@bnb-chain/mcp`, 49 tools) run unchanged with every request through Nym. Through that server Muffle's agent registered an ERC-8004 identity, [agent 3419](https://testnet.bscscan.com/tx/0xa24b01a325f01ce279402624b24c3038c6881df090b6ad2bf808d546ccc66ded). |

## What is different

A wallet that "uses Nym" is easy to claim and hard to check. Muffle is built so each claim can be checked by someone who does not trust us.

- **No silent fallback.** If the tunnel is down, requests wait and then fail. Nothing retries over the clearnet. A test fails the build if any file outside `src/core/net.ts` calls a network API (the leak test and its guard are the two allowed exceptions, and they exist to be blocked).
- **The exit is confirmed, not assumed.** Comparing two IP addresses only shows they differ. Muffle also looks the exit address up in nym-api and names the Nym node that owns it, as Nym's integration guide asks. Every exit we checked was a registered Nym exit gateway; [the whitepaper lists them](docs/WHITEPAPER.md#71-positive-proof-and-confirming-the-exit).
- **Proof from records Muffle does not write.** The browser's Resource Timing record, a Chrome NetLog of a full session, and Node's own socket events (TCP and UDP). A direct request from the page or the CLI would show up in them; the limits of each are listed below and in the report.
- **Every broadcast leaves from an exit of its own.** Nym's docs warn that "requests through one exit gateway stay linkable to each other at the destination". So Muffle opens a second tunnel for each transaction, with a new Nym identity, checks that it comes out at an address the reads and earlier broadcasts did not use, sends the transaction and closes it. If it cannot find one, it sends nothing. In the wallet, the CLI, `muffle rpc` and `muffle mcp` alike ([src/core/sendexit.ts](src/core/sendexit.ts)).
- **Enforced from outside the process.** Nym's guide says that in Node "no in-process mechanism gives enforcement". [scripts/box.py](scripts/box.py) runs the report and the agent check in a Linux network that can reach nym-api and the entry gateways it lists, and nothing else, DNS included. It captures every packet that gets out, tries ten direct paths on purpose, and repeats them without the filter as a control. On a GitHub runner, none of the ten got out, all ten did in the control, and Muffle's own run sent 11,729 packets, all of them to Nym ([report](evidence/box-report.md), [run](https://github.com/KingClaszzz/muffle/actions/runs/51560134667)). GitHub Actions repeats it [daily](.github/workflows/routing-report.yml).
- **Blocked in Node too, with a control.** Once the tunnel is up, the CLI refuses a connection to any host that is not nym-api or a Nym entry gateway, and every UDP send, before a packet leaves. `muffle leak-test` tries fetch, https.request, tls.connect, net.connect, WebSocket and a UDP DNS query: none got out with the lock, all six did with it off.
- **A leak test anyone can press, with a control.** The wallet tries seven ways to reach the BSC RPC directly, through the guard and around it. CSP blocks all seven. A control run in Chrome, read from the DevTools protocol rather than from Muffle's code, shows all seven reach the RPC once the CSP is ignored, so the test measures real leaks.
- **Your existing wallet can use it.** `muffle rpc` serves JSON-RPC on 127.0.0.1 through the mixnet. We sent a transaction from MetaMask this way. Foundry and agents can use the same endpoint.
- **So can an AI agent.** `muffle mcp` runs BNB Chain's own MCP server inside Muffle and replaces its `fetch` before it loads, so Claude, Cursor or any MCP client gets BNB Chain's tools with every call through Nym. Its hardcoded RPCs are swapped for the flow table's, and any other host is refused rather than sent direct. The agent has an [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) identity on BSC testnet, registered through the mixnet.
- **Reads and broadcasts go to different providers**, both through the mixnet, so the RPC that sees your balance checks is not the one that sees your transaction.
- **Two BNB chains and the bridge between them**: BSC testnet, opBNB testnet and the opBNB L1 bridge deposit, with a test token anyone can mint.
- **No server.** The wallet is static files. Keys are encrypted in the browser.

## What it proves

From the routing report run on 24 Dec 2026 ([evidence/routing-report.md](evidence/routing-report.md)):

- The RPCs, the price API and the echo service saw `91.226.227.29`, not our address. nym-api lists that address as Nym node 3264 (`node-06.privacymeow.fyi`), an IPR exit gateway.
- Over 20 runs, a BSC testnet `eth_blockNumber` took 0.69 s through the mixnet (p95 0.92 s) against 0.19 s direct. Setting up the tunnel took 6.9 s, and the first request after it 4.7 s.
- A tBNB transfer on each chain was prepared and signed on our machine and broadcast from an exit of its own: BSC [0x05e757be…96fa](https://testnet.bscscan.com/tx/0x05e757beda99e56ae121bcce532340b8e7735093fe99d6c1b12094d1e2c396fa) from `152.53.82.11` (Nym node 2989), opBNB [0x40182eed…acf2](https://testnet.opbnbscan.com/tx/0x40182eed34b31105fb731c5e123325060415a465a6fa7190994c7ebd7b25acf2) from `128.140.106.90` (Nym node 2542). Opening those tunnels took 7.9 s and 9.0 s.
- One BSC mainnet transaction went through the mixnet on 24 Dec 2026: [0x5d0c1edf…9b0d](https://bscscan.com/tx/0x5d0c1edf8cb18e56fb777626ad3f7507e052a01d0f3875007c76882efff89b0d), block 141177191, fee 0.00000105 BNB. A zero-value transfer to its own address from a fresh key, prepared with `bsc-dataseed.bnbchain.org` and broadcast to `bsc-rpc.publicnode.com`, both through exit `185.253.118.108` (Nym node 2763); this run was before broadcasts got an exit of their own. The bypass check passed with the socket lock on ([evidence/mainnet-proof.json](evidence/mainnet-proof.json)).
- BSC mainnet was read through the same tunnel: block 141188027 and the [NYM token contract on BSC](https://bscscan.com/token/0x31d0e332ccef98b583e40e0cefbb7502c9a6b3f8), 0.63 s per call.
- The bypass check passed on Node 22.24.0. It watches new TCP sockets and every UDP socket. While the app ran, the only new sockets went to nym-api and to the two entry gateways of the broadcast tunnels; the other direct sockets were the baseline calls, which go direct on purpose. The socket lock was on and had nothing to block.

From the agent check ([evidence/agent-report.md](evidence/agent-report.md)): BNB Chain's MCP server, started the way an MCP client starts it, read blocks and balances on BSC testnet, opBNB testnet and BSC mainnet through the mixnet (exit `185.100.86.123`, Nym node 2910), had its Ethereum call refused because that RPC is not in the flow table, and sent a tBNB transfer through its own preview and confirm tools: [0x254014af…3f38](https://testnet.bscscan.com/tx/0x254014af6e81f51aee8f3ee073fb3abe28d7bad046e5a83086e88bfb46ba3f38). Its `register_erc8004_agent` tool then registered agent 3419 in the [ERC-8004 identity registry](https://testnet.bscscan.com/address/0x8004A818BFB912233c491871b3d84c89A494BD9e): [0xa24b01a3…6ded](https://testnet.bscscan.com/tx/0xa24b01a325f01ce279402624b24c3038c6881df090b6ad2bf808d546ccc66ded), with [this registration file](https://muffle-mu.vercel.app/agent.json). Each of the two left from a different exit. Nothing else was written to stdout, and the bypass check passed.

From the network box ([evidence/box-report.md](evidence/box-report.md)), on a GitHub runner on 24 Dec 2026: the routing report and the agent check both finished with nothing reachable but nym-api and Nym's entry gateways. 11,729 packets left, to three gateways and nym-api. The filter refused none of Muffle's packets, so it never tried another host.

From the Node leak test ([evidence/leak-test-node.json](evidence/leak-test-node.json)): with the socket lock on, fetch, https.request, tls.connect, net.connect, WebSocket and a UDP DNS query all failed to reach the BSC RPC or the resolver. With it off, as a control, all six did.

From the browser leak test against the production build ([evidence/leak-test-browser.json](evidence/leak-test-browser.json)): seven ways a page can reach the BSC RPC directly (fetch, XMLHttpRequest, WebSocket, EventSource, sendBeacon, image, script tag). The CSP header blocked all seven. The page's guard blocked the first five on its own. In the control run ([evidence/leak-control-browser.json](evidence/leak-control-browser.json)), Chrome ignored the CSP and all seven reached the RPC, as recorded by the DevTools protocol.

From a Chrome NetLog of a full wallet session, two tunnels and four transactions included ([evidence/browser-netlog.json](evidence/browser-netlog.json)): the page connected only to its own host, the Nym API, the Nym gateway of each tunnel and, after consent, the direct echo. None of the eight routed hosts the browser uses was contacted directly.

Other transactions sent through the mixnet: a [transfer from the web wallet](https://testnet.bscscan.com/tx/0xeb3f8f03ffe3bb2e3066e6ee06ca79b15e6bef7d39a7fae46c7f059395f23236) that read from `141.227.148.103` and left from `141.227.129.27`, the transfers from earlier report runs (BSC [0x5b7e30d0…b658](https://testnet.bscscan.com/tx/0x5b7e30d0786a63a94fc62184b8143860aa934aff81e04baab4a6ff173649b658), opBNB [0xd32bdd8b…7db9](https://testnet.opbnbscan.com/tx/0xd32bdd8b7d3259e05d66a57ca5a8435ec5489ff785dc4683038eb07b53fb7db9), BSC [0xa660cb92…851d](https://testnet.bscscan.com/tx/0xa660cb92eacb76e84fed76a557a44e8b6387890f257e0351a50aff6369c2851d), opBNB [0x52d1ce9b…4784](https://testnet.opbnbscan.com/tx/0x52d1ce9bd2b5937197e6383f005d8d8e99cb36f7b5c027b270f50b284d424784), BSC [0x0fd0433c…ecb7](https://testnet.bscscan.com/tx/0x0fd0433c0a291f4dc54b126689027c161fb4ad18ebe11ee2e6f09945d417ecb7), opBNB [0x060238fd…9add](https://testnet.opbnbscan.com/tx/0x060238fdf3716d61f1f36eb56555051180b5de5de4305ccb8e1321ff9ffc9add), BSC [0x4e4ab343…2a3f](https://testnet.bscscan.com/tx/0x4e4ab343d1de0f7d2ae020849ba6f990b16afcacfc2f118ff80f0ddafaf22a3f), opBNB [0x017ffd4c…28a9](https://testnet.opbnbscan.com/tx/0x017ffd4c146dfe15ed97966a4f87c5d9987a22df9614d6b9c5162e05046728a9)), the Muffle Test Token deploys on [BSC testnet](https://testnet.bscscan.com/tx/0xe05f692a9e251d7a279581ee22e0544a8cfef4691ca8b0efe17ba5d346eaa661) and [opBNB testnet](https://testnet.opbnbscan.com/tx/0x9a454e19adb22246c59b12bbbcf228d721df138b17003d1894c762755dc7999f), a [bridge deposit](https://testnet.bscscan.com/tx/0x018015998163c77eaa4acc0c1dda2bd5e4bc3f9b85c21407c35b75b8e07e146d) from BSC testnet to opBNB testnet, an [MTT transfer](https://testnet.bscscan.com/tx/0x436408dffbd38b79becab0299b7afd64eb6a73745e2dfbeb932df517c99682bf), a [transfer signed in MetaMask](https://testnet.bscscan.com/tx/0xaf99d51b98a6ace2b1759f261dd03f809302156c7e03f7185c94ec6f25bab6aa) with `muffle rpc` as its network RPC, and earlier transfers by the MCP server ([0xe12880ba…0f86](https://testnet.bscscan.com/tx/0xe12880ba3c47f745760bef1abba8381c14ad32035437033aa0c608c4618c0f86), [0xc04138f4…0574](https://testnet.bscscan.com/tx/0xc04138f4ccdd3c6b4898ef5c78985f75490dff055d1bf502ce1678abd11d0574)).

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
    A["Claude, Cursor, any MCP client"] -->|"MCP over stdio"| B["muffle mcp: BNB Chain MCP server"]
  end
  W --> N["net.ts routed()"]
  C --> N
  R --> N
  B --> N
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
npm run muffle -- report --runs 20 --baseline --send
npm run muffle -- leak-test          # six direct paths out of Node, lock on then off; writes evidence/leak-test-node.json
npm run muffle -- agent-check [--send]   # BNB Chain's MCP server through the mixnet; writes evidence/agent-report.md
npm run muffle -- agent-check --register # also register the agent's ERC-8004 identity; writes evidence/agent-identity.json
```

To give an AI agent BNB Chain's tools through Nym, add `muffle mcp` to your MCP client. For Claude Desktop or Cursor (`claude_desktop_config.json` or `.cursor/mcp.json`), with the path to this folder:

```json
{
  "mcpServers": {
    "bnb-through-nym": {
      "command": "node",
      "args": ["/path/to/muffle/bin/muffle.mjs", "mcp"],
      "env": { "PRIVATE_KEY": "0x... a testnet key" }
    }
  }
}
```

The first tool call waits for the tunnel, usually 10 to 40 seconds. Tools that need a host outside the flow table (Greenfield storage, Ethereum, the dApp search) return an error instead of going direct.

One BSC mainnet transaction through the mixnet, from a separate key in `MUFFLE_MAINNET_KEY` (a fresh address with a little BNB). It sends zero BNB to its own address, so it costs gas only, about 0.000001 BNB at 0.05 gwei. Without `--yes` it stops before signing:

```sh
npm run muffle -- mainnet-proof          # dry run: exit, balance, gas cost
npm run muffle -- mainnet-proof --yes    # sign, broadcast, wait for the receipt, write evidence/mainnet-proof.json
```

The leak test and its control run, in Chrome, against the build served by `muffle serve`:

```sh
npm run leak-control                 # writes evidence/leak-control-browser.json, exits 1 if a path leaks or the control does not reach the RPC
```

The network box, on Linux with Node, as root (it adds network namespaces and firewall rules and removes them when it ends):

```sh
sudo -E env "PATH=$PATH" python3 scripts/box.py --out box -- node --import tsx src/cli/index.ts report --runs 5 --out box
```

`report` writes `evidence/routing-report.md` and `.json`. It also reads BSC mainnet through the mixnet: the block number and the [NYM token contract on BSC](https://forum.nym.com/t/nym-token-is-now-live-on-binance-smart-chain/1853). Its bypass check uses Node's `net.client.socket` diagnostics channel, which needs Node 22.17+, 24.2+ or 25+; on older Node it reports UNSUPPORTED rather than a pass.

## How it works

- `src/core/net.ts` is the only module allowed to touch the network. `routed()` sends a request through mix-fetch, refuses any host not listed for its flow, and waits for the tunnel instead of falling back to a direct connection. A test fails the build if any other file calls `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` or `sendBeacon`.
- `src/core/flows.ts` lists every destination. Nine flows go through the mixnet: a read flow and a broadcast flow for each testnet (five RPC hosts in all), a BSC mainnet read flow and broadcast flow used only by the CLI, price, echo and exit country. Four are direct, each with its reason: the Nym gateway list, the gateway connection itself, the page host, and the direct echo that only runs after the user agrees.
- Reads and broadcasts use different providers. A transaction is prepared with the read RPC, signed on the device, then sent to every broadcast RPC at once, through a tunnel opened for that transaction and closed after it. Opening it takes 7 to 30 s, so the wallet starts while you fill in the form, and `muffle rpc` starts when a wallet asks for a gas estimate or a nonce.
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

- The wallet is testnet only and refuses any other chain id. Mainnet appears in two places only: reads in the routing report, and `muffle mainnet-proof`, which sends one zero-value transfer to its own address with a separate key.
- The mixnet hides who sends a request, not what is on chain: addresses and amounts are public as on any EVM chain. A separate exit per broadcast stops a server matching your reads to your transaction by address; it does not hide who signed it.
- Nym exits vary. In our browser tests the tunnel took 15 to 59 seconds to come up. Once, five exits in a row did not answer and the setup failed (the wallet now tries up to ten). If the first tunnel is not up after 20 seconds, or a request waits 20 seconds while nothing comes back, the wallet opens another one and moves your requests to it once it answers, without a reload. We cut the Nym connection in the middle of a session three times on 25 Dec 2026: the wallet was on a new exit 39 to 57 seconds later, still unlocked. Some networks block port 9001, which Nym needs; the wallet then says so. The command line tools do not switch exits on their own.
- Explorer links open outside the mixnet, and the wallet says so next to them.
- Muffle routes the page's own requests, not the browser's: in the same NetLog, Chrome itself called Google for updates, autofill and its password leak check.
- `muffle mcp` routes the MCP server's BNB RPC calls. Its Greenfield, Ethereum and dApp-search tools are refused, not routed.
- `npm audit` reports advisories in the Greenfield and Cosmos libraries that `@bnb-chain/mcp` depends on, and in dev tools (puppeteer-core, solc). None of them is in the web build, and `muffle mcp` does not reach Greenfield.
- On-chain history covers recent blocks only, because the public RPCs cap log queries: about 70 minutes on BSC testnet and 2.8 hours on opBNB testnet. The wallet keeps its own list of what it sent.

## Tests

```sh
npm test
```

82 tests: fail-closed behaviour, a failed balance read reported as an error rather than 0, one retry of a failed read through the tunnel (never direct, never for a broadcast), the host allow-list, the in-flight limit, no network calls outside `net.ts`, CSP never allowing a routed host and matching `vercel.json`, built files cached so that a broadcast does not contact the page host, the keystore, testnet-only chains, the log query range, the connection ledger, the exit check against nym-api, a UDP socket caught by the bypass check, `muffle rpc` serving wallet extensions but not web pages, the report format and its p95, the socket lock (a blocked connect, each form of `Socket#connect` arguments, Node restored afterwards, only listed gateways let through), the separate exit (a shared exit is refused, and nothing is sent when no other is found), replacing an exit that is slow, silent or dead, and where `muffle mcp` sends each kind of request. GitHub Actions runs them on every push, then builds the site and runs the browser leak test with its control run.

## References

- [Nym: prove the traffic went through the mixnet](https://nym.com/docs/developers/integrating)
- [Nym: limitations, on linkability through one exit](https://nym.com/docs/developers/limitations)
- [Nym: browser routing checks](https://nym.com/docs/developers/browser-routing)
- [Nym: mix-fetch](https://nym.com/docs/developers/mix-fetch)
- [BNB Chain: JSON-RPC endpoints](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/)
- [BNB Chain: bnbchain-mcp](https://github.com/bnb-chain/bnbchain-mcp)
- [ERC-8004: Trustless Agents](https://eips.ethereum.org/EIPS/eip-8004)
- [BNB Chain Privacy Hackathon](https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon)
