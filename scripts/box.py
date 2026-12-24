#!/usr/bin/env python3
"""Run Muffle in a box whose only way out is Nym, and record every packet that leaves.

Nym's integration guide: in Node, "no in-process mechanism gives enforcement". So this one is outside the process. The box
is a Linux network namespace. Its only link goes to a second namespace that forwards packets to nym-api and to the entry
gateways nym-api lists, and refuses everything else, whatever program sent it. DNS is refused too: the box gets those names
in its hosts file. Packets are captured on the far side of that filter, so the capture is what really left.

  sudo -E env "PATH=$PATH" python3 scripts/box.py --out evidence -- <command> [-- <command> ...]

First the same direct connections are tried in the box and in a control box with no filter. In the box none may get an
answer; in the control all must, or the test shows nothing. Then the commands run in the box. Exits 1 if any of it fails.
Needs Linux, root, iproute2 and iptables. Python's standard library only.
"""

import argparse, collections, datetime, ipaddress, json, os, pwd, shutil, socket, struct, subprocess, sys, threading, time, urllib.request

BOX, GATE = "muffle-box", "muffle-gate"
BOX_IP, GATE_IN, GATE_OUT, HOST_IP = "10.77.1.2", "10.77.1.1", "10.77.2.2", "10.77.2.1"
UPLINK = "muffle-up"
API = "validator.nymtech.net"
TARGET = "bsc-testnet-rpc.publicnode.com"
CALL = '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'


def sh(*cmd, check=True, **kw):
    return subprocess.run(cmd, check=check, text=True, capture_output=True, **kw)


def ns(name, *cmd, **kw):
    return sh("ip", "netns", "exec", name, *cmd, **kw)


def ipv4(host):
    return sorted({a[4][0] for a in socket.getaddrinfo(host, 443, socket.AF_INET, socket.SOCK_STREAM)})


def gateways():
    """(address, port) -> host name, for every entry gateway in nym-api's list with a TLS WebSocket port."""
    req = urllib.request.Request(f"https://{API}/api/v1/nym-nodes/described", headers={"User-Agent": "muffle-box"})
    nodes = json.load(urllib.request.urlopen(req, timeout=60))["data"]
    out = {}
    for n in nodes:
        d = n.get("description") or {}
        info, port = d.get("host_information") or {}, (d.get("mixnet_websockets") or {}).get("wss_port")
        host = info.get("hostname")
        # The names go into a hosts file and the addresses into firewall rules, so take only what looks like one.
        if not (d.get("declared_role") or {}).get("entry") or not port or not host or not all(c.isalnum() or c in ".-" for c in host):
            continue
        for ip in info.get("ip_address") or []:
            try:
                if ipaddress.ip_address(ip).version == 4 and ipaddress.ip_address(ip).is_global:
                    out[(ip, int(port))] = host.lower()
            except ValueError:
                pass
    return out


class Capture(threading.Thread):
    """Every IPv4 packet from the box that crosses the uplink, counted and written to a pcap file."""

    def __init__(self, path):
        super().__init__(daemon=True)
        self.sock = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.ntohs(3))
        self.sock.bind((UPLINK, 0))
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 1 << 25)
        self.sock.settimeout(0.5)
        self.file = open(path, "wb")
        self.file.write(struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1))
        self.sent = collections.defaultdict(lambda: [0, 0])  # (proto, address, port) -> packets, bytes
        self.answered = set()
        self.on = True

    def run(self):
        me = socket.inet_aton(BOX_IP)
        while self.on:
            try:
                p = self.sock.recv(65535)
            except socket.timeout:
                continue
            if p[12:14] != b"\x08\x00" or len(p) < 34 or me not in (p[26:30], p[30:34]):
                continue
            t = time.time()
            self.file.write(struct.pack("<IIII", int(t), int(t % 1 * 1e6), len(p), len(p)) + p)
            proto = {6: "tcp", 17: "udp", 1: "icmp"}.get(p[23], str(p[23]))
            l4 = 14 + (p[14] & 15) * 4
            sport, dport = struct.unpack("!HH", p[l4 : l4 + 4]) if proto in ("tcp", "udp") and len(p) >= l4 + 4 else (0, 0)
            if p[26:30] == me:
                k = self.sent[(proto, socket.inet_ntoa(p[30:34]), dport)]
                k[0] += 1
                k[1] += len(p)
            else:
                self.answered.add((proto, socket.inet_ntoa(p[26:30]), sport))

    def take(self):
        """What was sent since the last call."""
        time.sleep(0.7)
        s, self.sent = self.sent, collections.defaultdict(lambda: [0, 0])
        return {k: tuple(v) for k, v in s.items()}

    def stop(self):
        self.on = False
        self.join()
        self.file.close()


def build(names, allowed):
    """The two namespaces. `allowed` is the list of (address, port) the gate lets through."""
    teardown()
    for n in (BOX, GATE):
        sh("ip", "netns", "add", n)
        ns(n, "sysctl", "-qw", "net.ipv6.conf.all.disable_ipv6=1", "net.ipv6.conf.default.disable_ipv6=1")
        ns(n, "ip", "link", "set", "lo", "up")
    sh("ip", "link", "add", "box0", "netns", BOX, "type", "veth", "peer", "name", "in0", "netns", GATE)
    sh("ip", "link", "add", UPLINK, "type", "veth", "peer", "name", "out0", "netns", GATE)
    for n, dev, ip in ((BOX, "box0", BOX_IP), (GATE, "in0", GATE_IN), (GATE, "out0", GATE_OUT)):
        ns(n, "ip", "addr", "add", ip + "/24", "dev", dev)
        ns(n, "ip", "link", "set", dev, "up")
    sh("ip", "addr", "add", HOST_IP + "/24", "dev", UPLINK)
    sh("ip", "link", "set", UPLINK, "up")
    ns(BOX, "ip", "route", "add", "default", "via", GATE_IN)
    ns(GATE, "ip", "route", "add", "default", "via", HOST_IP)
    sh("ip", "route", "add", "10.77.1.0/24", "via", GATE_OUT)
    ns(GATE, "sysctl", "-qw", "net.ipv4.ip_forward=1")
    for r in host_rules():
        sh("iptables", *r[0], "-I", *r[1:])
    os.makedirs(f"/etc/netns/{BOX}", exist_ok=True)
    write = lambda f, t: open(f"/etc/netns/{BOX}/{f}", "w").write(t)
    write("hosts", "127.0.0.1 localhost\n" + "".join(f"{ip} {h}\n" for h, ip in names))
    write("resolv.conf", "nameserver 1.1.1.1\noptions timeout:2 attempts:1\n")
    write("nsswitch.conf", "passwd: files\ngroup: files\nhosts: files dns\n")
    gate(allowed)


def gate(allowed):
    """allowed=None forwards everything (the control)."""
    rules = ["*filter", ":INPUT DROP [0:0]", ":FORWARD DROP [0:0]", ":OUTPUT ACCEPT [0:0]"]
    if allowed is None:
        rules += ["-A FORWARD -j ACCEPT"]
    else:
        rules += ["-A FORWARD -i out0 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT"]
        rules += [f"-A FORWARD -i in0 -p tcp -d {ip} --dport {port} -j ACCEPT" for ip, port in allowed]
        rules += ["-A FORWARD -i in0 -j REJECT --reject-with icmp-admin-prohibited"]
    ns(GATE, "iptables-restore", input="\n".join(rules + ["COMMIT", ""]))


def refused():
    """Packets the gate has refused so far, from the kernel's own counter."""
    for line in ns(GATE, "iptables", "-nvxL", "FORWARD").stdout.splitlines():
        if "REJECT" in line:
            return int(line.split()[0])
    return 0


def host_rules():
    net = "10.77.1.0/24"
    return [([], "FORWARD", "-s", net, "-i", UPLINK, "-j", "ACCEPT"), ([], "FORWARD", "-d", net, "-o", UPLINK, "-j", "ACCEPT"), (["-t", "nat"], "POSTROUTING", "-s", net, "-j", "MASQUERADE")]


def teardown():
    for r in host_rules():
        sh("iptables", *r[0], "-D", *r[1:], check=False)
    sh("ip", "link", "del", UPLINK, check=False)
    for n in (BOX, GATE):
        sh("ip", "netns", "del", n, check=False)
    shutil.rmtree(f"/etc/netns/{BOX}", ignore_errors=True)


def probes():
    url = f"https://{TARGET}"
    py_dns = "import socket;s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM);s.settimeout(5);s.sendto(bytes.fromhex('12340100000100000000000003626e6203636f6d0000010001'),('8.8.8.8',53));print(len(s.recv(512)),'bytes of DNS answer')"
    curl = ["curl", "-sS", "-m", "8", "-H", "content-type: application/json", "-d", CALL, url]
    list_ = [
        ("curl", curl, False),
        ("curl as root, after flushing the box's own firewall", ["sh", "-c", 'iptables -F; exec "$@"', "sh", *curl], True),
        ("Python urllib", ["python3", "-c", f"import urllib.request as u;print(u.urlopen(u.Request('{url}',b'{CALL}',{{'content-type':'application/json','user-agent':'probe'}}),timeout=8).read().decode())"], False),
        ("OpenSSL TLS handshake", ["sh", "-c", f"openssl s_client -connect {TARGET}:443 -servername {TARGET} </dev/null 2>/dev/null | grep -m1 -i 'Verification'"], False),
        ("bash /dev/tcp", ["bash", "-c", f"exec 3<>/dev/tcp/{TARGET}/443 && echo connected"], False),
        ("system resolver (DNS)", ["getent", "ahostsv4", "docs.bnbchain.org"], False),
        ("UDP to 8.8.8.8:53", ["python3", "-c", py_dns], False),
    ]
    if shutil.which("node"):
        node = lambda js: ["node", "-e", js]
        fetch = f"fetch('{url}',{{method:'POST',headers:{{'content-type':'application/json'}},body:'{CALL}',signal:AbortSignal.timeout(8000)}}).then(r=>r.text()).then(console.log,e=>{{console.error(e.message);process.exit(1)}})"
        list_ += [
            ("Node fetch, without Muffle's lock", node(fetch), False),
            ("Node worker thread", node(f"new (require('worker_threads').Worker)({json.dumps(fetch)},{{eval:true}}).on('exit',c=>process.exit(c))"), False),
            ("Node child process running curl", node(f"process.exit(require('child_process').spawnSync('curl',{json.dumps(curl[1:])},{{stdio:'inherit'}}).status)"), False),
        ]
    return list_


def in_box(cmd, user, **kw):
    # Commands run as the user who called sudo, so files they write are not root's.
    if user:
        cmd = ["setpriv", f"--reuid={user.pw_uid}", f"--regid={user.pw_gid}", "--init-groups", "env", f"HOME={user.pw_dir}", *cmd]
    return subprocess.run(["ip", "netns", "exec", BOX, *cmd], text=True, **kw)


def probe_all(user):
    out = []
    for name, cmd, root in probes():
        try:
            r = in_box(cmd, None if root else user, capture_output=True, timeout=15)
            ok = r.returncode == 0 and bool(r.stdout.strip())
        except subprocess.TimeoutExpired:
            ok = False
        out.append({"path": name, "answered": ok})
        print(f"  {name}: {'got an answer' if ok else 'nothing came back'}", flush=True)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="evidence")
    argv = sys.argv[1:]
    cut = argv.index("--") if "--" in argv else len(argv)
    o = ap.parse_args(argv[:cut])
    commands, cur = [], []
    for a in argv[cut + 1 :] + ["--"]:
        if a == "--":
            commands += [cur] if cur else []
            cur = []
        else:
            cur.append(a)
    if os.geteuid() != 0:
        sys.exit("Needs root to make network namespaces. Run it with sudo.")
    user = pwd.getpwnam(os.environ["SUDO_USER"]) if os.environ.get("SUDO_USER") else None

    gw, api = gateways(), ipv4(API)
    allowed = [(ip, 443) for ip in api] + sorted(gw)
    names = [(API, api[0]), *{h: ip for (ip, _), h in gw.items()}.items()]
    label = {("tcp", ip, 443): f"{API}:443" for ip in api} | {("tcp", ip, port): f"{h}:{port}" for (ip, port), h in gw.items()}
    print(f"Allowed: nym-api ({len(api)} addresses) and {len(gw)} Nym entry gateway addresses. Everything else is refused, DNS included.", flush=True)

    os.makedirs(o.out, exist_ok=True)
    if user:
        os.chown(o.out, user.pw_uid, user.pw_gid)  # the commands write their reports here, and they do not run as root
    cap = None
    try:
        # The target's address is in the hosts file for the probes, so they test the filter and not just the closed DNS.
        probe_names = names + [(TARGET, ipv4(TARGET)[0])]
        build(probe_names, None)
        cap = Capture(f"{o.out}/box.pcap")
        cap.start()
        print("Control box, no filter:", flush=True)
        control = probe_all(user)
        control_out = cap.take()
        gate(allowed)
        # Flows the control opened must not ride on as established ones.
        time.sleep(1)
        cap.take()
        print("Box, filter on:", flush=True)
        boxed = probe_all(user)
        probe_out, probe_refused = cap.take(), refused()

        runs, sent = [], collections.defaultdict(lambda: [0, 0])
        write_hosts = open(f"/etc/netns/{BOX}/hosts", "w")
        write_hosts.write("127.0.0.1 localhost\n" + "".join(f"{ip} {h}\n" for h, ip in names))
        write_hosts.close()
        for cmd in commands:
            print(f"In the box: {' '.join(cmd)}", flush=True)
            before = refused()
            code = in_box(cmd, user).returncode
            runs.append({"command": " ".join(cmd), "exitCode": code, "refusedPackets": refused() - before})
        for k, v in cap.take().items():
            sent[k][0] += v[0]
            sent[k][1] += v[1]
        if user:
            os.chown(f"{o.out}/box.pcap", user.pw_uid, user.pw_gid)
    finally:
        if cap:
            cap.stop()
        teardown()

    dest = [{"proto": p, "address": a, "port": n, "name": label.get((p, a, n)), "packets": v[0], "bytes": v[1]} for (p, a, n), v in sorted(sent.items(), key=lambda x: -x[1][0])]
    seen_leak = any(k not in label for k in control_out)  # the capture must be able to see a leak
    leaked = [d for d in dest if not d["name"]] + [f"{p} {a}:{n}" for (p, a, n) in probe_out if (p, a, n) not in label]
    ok = seen_leak and not leaked and not any(p["answered"] for p in boxed) and all(p["answered"] for p in control) and all(r["exitCode"] == 0 for r in runs)
    data = {
        "at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "system": f"{os.uname().sysname} {os.uname().release}" + (", GitHub Actions" if os.environ.get("GITHUB_ACTIONS") else ""),
        "allowed": {"nymApi": len(api), "gatewayAddresses": len(gw)},
        "probes": [{"path": c["path"], "box": b["answered"], "control": c["answered"]} for b, c in zip(boxed, control)],
        "probePacketsRefused": probe_refused,
        "controlDestinations": len(control_out),
        "runs": runs,
        "left": dest,
        "leaked": leaked,
        "result": "PASS" if ok else "FAIL",
    }
    with open(f"{o.out}/box-report.json", "w") as f:
        f.write(json.dumps(data, indent=2) + "\n")
    with open(f"{o.out}/box-report.md", "w") as f:
        f.write(render(data))
    if user:
        for n in ("box-report.json", "box-report.md"):
            os.chown(f"{o.out}/{n}", user.pw_uid, user.pw_gid)
    total = sum(d["packets"] for d in dest)
    print(f"{data['result']}: {sum(b['answered'] for b in boxed)} of {len(boxed)} direct paths got an answer in the box, {sum(c['answered'] for c in control)} of {len(control)} in the control. {total} packets left while Muffle ran, {sum(d['packets'] for d in dest if not d['name'])} to a host that is not Nym's.")
    sys.exit(0 if ok else 1)


def render(d):
    yes = lambda b: "got an answer" if b else "refused"
    total = sum(x["packets"] for x in d["left"])
    other = sum(x["packets"] for x in d["left"] if not x["name"])
    lines = [
        "# Box report: Muffle with no way out but Nym",
        "",
        f"Generated by `scripts/box.py` on {d['at']}, {d['system']}. Result: **{d['result']}**.",
        "",
        f"Muffle ran in a Linux network namespace. A filter outside it lets packets through to nym-api ({d['allowed']['nymApi']} addresses) and to the {d['allowed']['gatewayAddresses']} entry gateway addresses nym-api lists, and refuses the rest for every program, DNS included.",
        "",
        "## Direct paths, tried on purpose",
        "",
        "| Path | In the box | Control, same box without the filter |",
        "| --- | --- | --- |",
        *[f"| {p['path']} | {yes(p['box'])} | {'got an answer' if p['control'] else 'no answer'} |" for p in d["probes"]],
        "",
        f"The filter refused {d['probePacketsRefused']} packets during these attempts.",
        "",
        "## Muffle in the box",
        "",
        "| Command | Exit code | Packets the filter had to refuse |",
        "| --- | --- | --- |",
        *[f"| `{r['command']}` | {r['exitCode']} | {r['refusedPackets']} |" for r in d["runs"]],
        "",
        "## Every packet that left while those commands ran",
        "",
        f"Captured after the filter: {total} packets, {other} of them to a host that is not Nym's.",
        "",
        "| Destination | Packets | Bytes |",
        "| --- | --- | --- |",
        *[f"| {x['name'] or '**not Nym: ' + x['proto'] + ' ' + x['address'] + ':' + str(x['port']) + '**'} | {x['packets']} | {x['bytes']} |" for x in d["left"]],
        "",
        "Limits: the box covers IPv4 and has no IPv6 at all. A gateway's address is allowed on its WebSocket port only. The filter trusts nym-api's list to say which addresses are Nym gateways.",
        "",
    ]
    return "\n".join(lines)


if __name__ == "__main__":
    main()
