# Routing Report: Muffle

Run 2026-12-16T09:51:07.373Z on Node 22.24.0 (win32), `@nymproject/mix-fetch` 3.1.2. Tunnel ready in 36.76 s.

## 1. Outbound flows

| Flow | Destination | Route | Requests this run | Reason for clearnet |
|---|---|---|---|---|
| BSC testnet read RPC | `bsc-testnet-rpc.publicnode.com` | mixnet | 13 |  |
| BSC testnet broadcast RPC | `bsc-testnet-dataseed.bnbchain.org`, `bsc-testnet.bnbchain.org` | mixnet | 4 |  |
| opBNB testnet read RPC | `opbnb-testnet.publicnode.com` | mixnet | 12 |  |
| opBNB testnet broadcast RPC | `opbnb-testnet-rpc.bnbchain.org` | mixnet | 2 |  |
| BNB/USD price | `data-api.binance.vision` | mixnet | 5 |  |
| Echo service | `api.ipify.org` | mixnet | 6 |  |
| Exit country lookup | `api.country.is` | mixnet | 1 |  |
| Echo service, direct | `api4.ipify.org` | **clearnet** | 1 | Only on request, to prove the mixnet hides the real address. The user is asked first. |
| Nym API topology | `validator.nymtech.net` | **clearnet** | 1 | The client needs the gateway list before a tunnel exists. Present in every Nym routing report. |
| Nym entry gateway | `*:9001` | **clearnet** | - | This is the mixnet connection itself; nothing in it is readable by the network. |
| App host | `(the site serving Muffle)` | **clearnet** | - | A browser has to load the page before it can start a tunnel. Gone when the app is served from 127.0.0.1 with `muffle serve`. |

## 2. Source IP seen by an echo service

| Path | Address the echo service saw |
|---|---|
| Through the mixnet | `128.127.180.238` (Nym exit, country BE) |
| Direct | `203.0.113.7` (the real address, replaced with a documentation address) |

Result: the addresses differ.

Exit check: `128.127.180.238` belongs to Nym node 2769 (`stake-07.turquoiselab.io`), which nym-api lists as an IPR exit gateway. Source: `validator.nymtech.net/api/v1/nym-nodes/described`.

## 3. Bypass check

Mechanism: Node `diagnostics_channel`, channels `net.client.socket` and `udp.socket`, subscribed before the tunnel starts. Hosts seen in the setup phase are the tunnel; any other host in the app phase is a bypass.

| Phase | Host | New connections |
|---|---|---|
| setup | `validator.nymtech.net:443` | 3 |
| setup | `nym-exit.ua19.bhsysmx.st:9001` | 2 |
| app | `validator.nymtech.net:443` | 1 |
| baseline | `bsc-testnet-rpc.publicnode.com:443` | 1 |
| baseline | `opbnb-testnet.publicnode.com:443` | 1 |
| baseline | `data-api.binance.vision:443` | 1 |
| baseline | `api.ipify.org:443` | 1 |
| baseline | `api4.ipify.org:443` | 1 |

Result: **PASS**

Limits:

- Sees new TCP connections only. A reused keep-alive socket opened earlier is not seen again.
- Sees every UDP socket this process creates (`udp.socket`), but not the operating system resolver, which runs outside the process. Muffle resolves names inside the mixnet.
- Covers this process only, not worker threads or child processes. Muffle starts none.
- Detects but does not block. The browser build blocks through CSP instead.

## 4. Latency (median of 5 runs)

Tunnel setup: 36.76 s. First request after setup: 12.34 s. The medians below are taken after that first request.

| Flow | Call | Mixnet | Direct | Runs |
|---|---|---|---|---|
| BSC testnet read RPC | eth_blockNumber | 1.28 s | 0.29 s | 5 |
| BSC testnet read RPC | balances (Multicall3 eth_call) | 1.10 s | not measured | 5 |
| opBNB testnet read RPC | eth_blockNumber | 1.47 s | 0.56 s | 5 |
| BNB/USD price | GET ticker/price | 0.84 s | 0.11 s | 5 |
| Echo service | GET ip | 0.78 s | 0.28 s | 5 |
| BSC testnet broadcast RPC | eth_sendRawTransaction (sign + prepare + broadcast) | 3.78 s | not measured | 1 |
| opBNB testnet broadcast RPC | eth_sendRawTransaction (sign + prepare + broadcast) | 1.86 s | not measured | 1 |

## Transactions sent through the mixnet in this run

- BSC testnet: [`0x0fd0433c0a291f4dc54b126689027c161fb4ad18ebe11ee2e6f09945d417ecb7`](https://testnet.bscscan.com/tx/0x0fd0433c0a291f4dc54b126689027c161fb4ad18ebe11ee2e6f09945d417ecb7) success, block 148789848, confirmed 3.5 s after broadcast
- opBNB testnet: [`0x060238fdf3716d61f1f36eb56555051180b5de5de4305ccb8e1321ff9ffc9add`](https://testnet.opbnbscan.com/tx/0x060238fdf3716d61f1f36eb56555051180b5de5de4305ccb8e1321ff9ffc9add) success, block 234421321, confirmed 4.2 s after broadcast
