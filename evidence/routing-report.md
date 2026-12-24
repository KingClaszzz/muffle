# Routing Report: Muffle

Run 2026-12-24T08:54:49.398Z on Node 22.24.0 (win32), `@nymproject/mix-fetch` 3.1.2. Tunnel ready in 6.91 s.

## 1. Outbound flows

| Flow | Destination | Route | Requests this run | Reason for clearnet |
|---|---|---|---|---|
| BSC testnet read RPC | `bsc-testnet-rpc.publicnode.com` | mixnet | 43 |  |
| BSC testnet broadcast RPC | `bsc-testnet-dataseed.bnbchain.org`, `bsc-testnet.bnbchain.org` | mixnet | 4 |  |
| opBNB testnet read RPC | `opbnb-testnet.publicnode.com` | mixnet | 23 |  |
| opBNB testnet broadcast RPC | `opbnb-testnet-rpc.bnbchain.org` | mixnet | 2 |  |
| BSC mainnet read RPC | `bsc-dataseed.bnbchain.org` | mixnet | 24 |  |
| BSC mainnet broadcast RPC | `bsc-rpc.publicnode.com` | mixnet | - |  |
| BNB/USD price | `data-api.binance.vision` | mixnet | 20 |  |
| Echo service | `api.ipify.org` | mixnet | 24 |  |
| Exit country lookup | `api.country.is` | mixnet | 1 |  |
| Echo service, direct | `api4.ipify.org` | **clearnet** | 1 | Only on request, to prove the mixnet hides the real address. The user is asked first. |
| Nym API topology | `validator.nymtech.net` | **clearnet** | 1 | The client needs the gateway list before a tunnel exists. Present in every Nym routing report. The tunnel of each broadcast needs it too, and Muffle reads it once more to confirm that the exits are Nym nodes. |
| Nym entry gateway | `*:9001` | **clearnet** | - | This is the mixnet connection itself; nothing in it is readable by the network. |
| App host | `(the site serving Muffle)` | **clearnet** | - | A browser has to load the page before it can start a tunnel. Gone when the app is served from 127.0.0.1 with `muffle serve`. |

## 2. Source IP seen by an echo service

| Path | Address the echo service saw |
|---|---|
| Through the mixnet | `91.226.227.29` (Nym exit, country NL) |
| Direct | `203.0.113.7` (the real address, replaced with a documentation address) |

Result: the addresses differ.

Exit check: `91.226.227.29` belongs to Nym node 3264 (`node-06.privacymeow.fyi`), which nym-api lists as an IPR exit gateway. Source: `validator.nymtech.net/api/v1/nym-nodes/described`.

### Reads and broadcasts leave from different exits

Each broadcast gets a tunnel of its own, with a new Nym identity, used once and then closed. The echo service was asked through both tunnels, and both addresses were looked up in nym-api.

| Broadcast | Exit the reads used | Exit the broadcast used | Its tunnel took |
|---|---|---|---|
| BSC testnet `0x05e757be…` | `91.226.227.29`, node 3264 | `152.53.82.11`, node 2989 | 7.89 s |
| opBNB testnet `0x40182eed…` | `91.226.227.29`, node 3264 | `128.140.106.90`, node 2542 | 9.02 s |

What this hides: the broadcast RPC cannot match a transaction to the exit your balance checks come from, or two transactions to each other, by address. What it does not hide: the sender address inside the transaction, which is public on chain.

## 3. Bypass check

Mechanism: Node `diagnostics_channel`, channels `net.client.socket` and `udp.socket`, subscribed before the tunnel starts. Hosts seen in the setup phase are the tunnel; any other host in the app phase is a bypass, except an entry gateway in nym-api's list, which a broadcast's own tunnel connects to. The same rule is enforced: in the app phase a connect to any other host, or a UDP send, is refused before it leaves (`muffle leak-test` checks this with a control run).

| Phase | Host | New connections |
|---|---|---|
| setup | `validator.nymtech.net:443` | 3 |
| setup | `uzo18.turquoiselab.io:9001` | 2 |
| app | `validator.nymtech.net:443` | 6 |
| app | `nym-exit.ro-20.lunardao.net:9001` (Nym entry gateway in nym-api, for a broadcast tunnel) | 2 |
| app | `node-14.privacymeow.fyi:9001` (Nym entry gateway in nym-api, for a broadcast tunnel) | 2 |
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
- The lock blocks any UDP send, and a connect to any host that is neither one the tunnel used nor a Nym entry gateway in nym-api's list, once the tunnel is up. It works inside the process, so it cannot stop a native addon that opens its own sockets.

## 4. Latency (median and p95 of 20 runs)

Tunnel setup: 6.91 s. First request after setup: 4.67 s. The figures below are taken after that first request. p95 is nearest-rank.

| Flow | Call | Mixnet median | Mixnet p95 | Direct median | Direct p95 | Runs |
|---|---|---|---|---|---|---|
| BSC testnet read RPC | eth_blockNumber | 0.69 s | 0.92 s | 0.19 s | 0.21 s | 20 |
| BSC testnet read RPC | balances (Multicall3 eth_call) | 0.67 s | 0.80 s | not measured |  | 20 |
| opBNB testnet read RPC | eth_blockNumber | 0.65 s | 1.05 s | 0.22 s | 0.58 s | 20 |
| BSC mainnet read RPC | eth_blockNumber | 0.63 s | 0.81 s | 0.10 s | 0.12 s | 20 |
| BNB/USD price | GET ticker/price | 0.82 s | 1.00 s | 0.09 s | 0.10 s | 20 |
| Echo service | GET ip | 0.70 s | 0.93 s | 0.27 s | 0.39 s | 20 |
| BSC testnet broadcast RPC | eth_sendRawTransaction (sign + prepare + broadcast) | 1.66 s | 1.66 s | not measured |  | 1 |
| opBNB testnet broadcast RPC | eth_sendRawTransaction (sign + prepare + broadcast) | 1.84 s | 1.84 s | not measured |  | 1 |

A broadcast's own tunnel opens while the transaction is being prepared. Its setup time is listed in part 2 and is not in the broadcast rows here.

## BSC mainnet, read through the mixnet

Block 141188027. The NYM token contract on BSC, [`0x31d0e332ccef98b583e40e0cefbb7502c9a6b3f8`](https://bscscan.com/token/0x31d0e332ccef98b583e40e0cefbb7502c9a6b3f8) ([announced by Nym](https://forum.nym.com/t/nym-token-is-now-live-on-binance-smart-chain/1853)), returned symbol NYM, 6 decimals, total supply 2411880.800771. The wallet itself stays on testnet.

## Transactions sent through the mixnet in this run

- BSC testnet: [`0x05e757beda99e56ae121bcce532340b8e7735093fe99d6c1b12094d1e2c396fa`](https://testnet.bscscan.com/tx/0x05e757beda99e56ae121bcce532340b8e7735093fe99d6c1b12094d1e2c396fa) success, block 150314960, confirmed 0.7 s after broadcast
- opBNB testnet: [`0x40182eed34b31105fb731c5e123325060415a465a6fa7190994c7ebd7b25acf2`](https://testnet.opbnbscan.com/tx/0x40182eed34b31105fb731c5e123325060415a465a6fa7190994c7ebd7b25acf2) success, block 237172569, confirmed 0.7 s after broadcast
