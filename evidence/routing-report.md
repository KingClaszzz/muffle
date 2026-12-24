# Routing Report: Muffle

Run 2026-12-23T09:53:16.567Z on Node 22.24.0 (win32), `@nymproject/mix-fetch` 3.1.2. Tunnel ready in 7.70 s.

## 1. Outbound flows

| Flow | Destination | Route | Requests this run | Reason for clearnet |
|---|---|---|---|---|
| BSC testnet read RPC | `bsc-testnet-rpc.publicnode.com` | mixnet | 43 |  |
| BSC testnet broadcast RPC | `bsc-testnet-dataseed.bnbchain.org`, `bsc-testnet.bnbchain.org` | mixnet | 4 |  |
| opBNB testnet read RPC | `opbnb-testnet.publicnode.com` | mixnet | 27 |  |
| opBNB testnet broadcast RPC | `opbnb-testnet-rpc.bnbchain.org` | mixnet | 2 |  |
| BSC mainnet read RPC | `bsc-dataseed.bnbchain.org` | mixnet | 24 |  |
| BSC mainnet broadcast RPC | `bsc-rpc.publicnode.com` | mixnet | - |  |
| BNB/USD price | `data-api.binance.vision` | mixnet | 20 |  |
| Echo service | `api.ipify.org` | mixnet | 21 |  |
| Exit country lookup | `api.country.is` | mixnet | 1 |  |
| Echo service, direct | `api4.ipify.org` | **clearnet** | 1 | Only on request, to prove the mixnet hides the real address. The user is asked first. |
| Nym API topology | `validator.nymtech.net` | **clearnet** | 1 | The client needs the gateway list before a tunnel exists. Present in every Nym routing report. Muffle reads the same list once more to confirm the exit is a Nym node. |
| Nym entry gateway | `*:9001` | **clearnet** | - | This is the mixnet connection itself; nothing in it is readable by the network. |
| App host | `(the site serving Muffle)` | **clearnet** | - | A browser has to load the page before it can start a tunnel. Gone when the app is served from 127.0.0.1 with `muffle serve`. |

## 2. Source IP seen by an echo service

| Path | Address the echo service saw |
|---|---|
| Through the mixnet | `185.99.2.145` (Nym exit, country BA) |
| Direct | `203.0.113.7` (the real address, replaced with a documentation address) |

Result: the addresses differ.

Exit check: `185.99.2.145` belongs to Nym node 3091 (`nym-exit.bosnia.nymtech.net.ar`), which nym-api lists as an IPR exit gateway. Source: `validator.nymtech.net/api/v1/nym-nodes/described`.

## 3. Bypass check

Mechanism: Node `diagnostics_channel`, channels `net.client.socket` and `udp.socket`, subscribed before the tunnel starts. Hosts seen in the setup phase are the tunnel; any other host in the app phase is a bypass. The same rule is enforced: in the app phase a connect to any other host, or a UDP send, is refused before it leaves (`muffle leak-test` checks this with a control run).

| Phase | Host | New connections |
|---|---|---|
| setup | `validator.nymtech.net:443` | 3 |
| setup | `nym-exit.sweden.turquoiselab.io:9001` | 2 |
| app | `validator.nymtech.net:443` | 1 |
| baseline | `bsc-testnet-rpc.publicnode.com:443` | 1 |
| baseline | `opbnb-testnet.publicnode.com:443` | 1 |
| baseline | `bsc-dataseed.bnbchain.org:443` | 1 |
| baseline | `data-api.binance.vision:443` | 1 |
| baseline | `api.ipify.org:443` | 1 |
| baseline | `api4.ipify.org:443` | 1 |

Result: **PASS**

Blocked by the lock during the run: nothing; no code tried.

Limits:

- Sees new TCP connections only. A reused keep-alive socket opened earlier is not seen again.
- Sees every UDP socket this process creates (`udp.socket`), but not the operating system resolver, which runs outside the process. Muffle resolves names inside the mixnet.
- Covers this process only, not worker threads or child processes. Muffle starts none.
- The lock blocks a connect to a host the tunnel did not use and any UDP send, once the tunnel is up. It cannot stop a native addon that opens its own sockets.

## 4. Latency (median and p95 of 20 runs)

Tunnel setup: 7.70 s. First request after setup: 10.56 s. The figures below are taken after that first request. p95 is nearest-rank.

| Flow | Call | Mixnet median | Mixnet p95 | Direct median | Direct p95 | Runs |
|---|---|---|---|---|---|---|
| BSC testnet read RPC | eth_blockNumber | 0.79 s | 2.33 s | 0.20 s | 0.23 s | 20 |
| BSC testnet read RPC | balances (Multicall3 eth_call) | 0.92 s | 2.51 s | not measured |  | 20 |
| opBNB testnet read RPC | eth_blockNumber | 0.89 s | 1.39 s | 0.23 s | 0.56 s | 20 |
| BSC mainnet read RPC | eth_blockNumber | 0.74 s | 2.22 s | 0.13 s | 0.15 s | 20 |
| BNB/USD price | GET ticker/price | 0.99 s | 1.16 s | 0.10 s | 0.12 s | 20 |
| Echo service | GET ip | 0.93 s | 2.14 s | 0.28 s | 0.79 s | 20 |
| BSC testnet broadcast RPC | eth_sendRawTransaction (sign + prepare + broadcast) | 1.75 s | 1.75 s | not measured |  | 1 |
| opBNB testnet broadcast RPC | eth_sendRawTransaction (sign + prepare + broadcast) | 1.92 s | 1.92 s | not measured |  | 1 |

## BSC mainnet, read through the mixnet

Block 141003962. The NYM token contract on BSC, [`0x31d0e332ccef98b583e40e0cefbb7502c9a6b3f8`](https://bscscan.com/token/0x31d0e332ccef98b583e40e0cefbb7502c9a6b3f8) ([announced by Nym](https://forum.nym.com/t/nym-token-is-now-live-on-binance-smart-chain/1853)), returned symbol NYM, 6 decimals, total supply 2411880.800771. The wallet itself stays on testnet.

## Transactions sent through the mixnet in this run

- BSC testnet: [`0x5b7e30d0786a63a94fc62184b8143860aa934aff81e04baab4a6ff173649b658`](https://testnet.bscscan.com/tx/0x5b7e30d0786a63a94fc62184b8143860aa934aff81e04baab4a6ff173649b658) success, block 150131089, confirmed 0.9 s after broadcast
- opBNB testnet: [`0xd32bdd8b7d3259e05d66a57ca5a8435ec5489ff785dc4683038eb07b53fb7db9`](https://testnet.opbnbscan.com/tx/0xd32bdd8b7d3259e05d66a57ca5a8435ec5489ff785dc4683038eb07b53fb7db9) success, block 236840973, confirmed 3.6 s after broadcast
