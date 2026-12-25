import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { isAddress, type Address, type Hex, type LocalAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { depositToOpbnb, OPBNB_TESTNET_BRIDGE } from '../core/bridge';
import { CHAINS, reader, type ChainKey } from '../core/chains';
import { seal, unseal, type Sealed } from '../core/keystore';
import { events, onEvent, onStart, type NetEvent } from '../core/net';
import { ROUTED_HOSTS } from '../core/flows';
import { bnbUsd, exitCountry, exitNode, type ExitNode } from '../core/services';
import { broadcasts, prepareSendExit, readExit } from '../core/sendexit';
import { SILENT_MS, SLOW_MS, switchExit } from '../core/switchexit';
import { onTunnel, startTunnel, stopTunnel, tunnelState, type TunnelState } from '../core/tunnel';
import { amountError, balances, mintTest, receipt, send, tokenTransfers, warmSend, type Balance, type Step, type Transfer } from '../core/wallet';
import { MTT, nymNode, seconds, short } from './data';
import type { Lane } from './lane';
import { watchLedger, type LedgerRow } from './ledger';
import { runLeakTest, type Layer, type LeakResult } from './leaktest';
import { Copy, fine, LaneView, Reveal } from './parts';

const KEYSTORE = 'muffle.keystore.v1';
const ADDRESS = 'muffle.address.v1';
const FAUCET = 'https://www.bnbchain.org/en/testnet-faucet';
const CHAIN_KEYS: ChainKey[] = ['bsc', 'opbnb'];

type HistoryItem = { chain: ChainKey; hash: Hex; what: string; at: number; status: 'pending' | 'success' | 'reverted' };
type Exit = { ip: string; country?: string; node?: ExitNode | null } | null;
type Balances = Partial<Record<ChainKey, Balance[]>>; // a chain is missing until it has been read

function loadSealed(): Sealed | null {
  try {
    return JSON.parse(localStorage.getItem(KEYSTORE) ?? 'null');
  } catch {
    return null;
  }
}

function message(e: unknown): string {
  const m = (e as { shortMessage?: string })?.shortMessage ?? (e instanceof Error ? e.message : String(e));
  if (/insufficient funds/i.test(m)) return 'Not enough tBNB to pay for this and its gas. Get test BNB from the faucet.';
  return m.split('\n')[0];
}

// api.country.is passes on Cloudflare's codes; T1 means the IP is on a Tor exit list (some Nym exits share hosts with Tor).
const country = (c: string) => (c === 'T1' ? 'listed as a Tor exit' : c);

const fmt = (s: string) => {
  const [i, d = ''] = s.split('.');
  const dd = d.slice(0, 6).replace(/0+$/, '');
  return dd ? `${i}.${dd}` : i;
};

function useTunnel() {
  const [s, set] = useState<TunnelState>(tunnelState);
  useEffect(() => onTunnel(set), []);
  return s;
}

function useNow(ms: number, on = true) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms, on]);
  return now;
}

function useEvents() {
  const [list, set] = useState<NetEvent[]>(() => events.slice());
  useEffect(() => onEvent(() => set(events.slice())), []);
  return list;
}

function loadHistory(key: string): HistoryItem[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function useHistory(address: Address) {
  const key = `muffle.history.${address.toLowerCase()}`;
  const [items, setItems] = useState(() => loadHistory(key));
  const record = useCallback(
    (h: HistoryItem) => {
      // From storage, not from state: another tab may have added to it, and this one may have been locked meanwhile.
      const list = loadHistory(key);
      const next = list.some((x) => x.hash === h.hash) ? list.map((x) => (x.hash === h.hash ? h : x)) : [h, ...list].slice(0, 50);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {} // full or blocked storage must not make a sent transaction look failed
      setItems(next);
    },
    [key],
  );
  return [items, record] as const;
}

export default function Wallet() {
  const tunnel = useTunnel();
  const [sealed, setSealed] = useState<Sealed | null>(loadSealed);
  const [account, setAccount] = useState<LocalAccount | null>(null);
  const [exit, setExit] = useState<Exit>(null);
  const [lane, setLane] = useState<Lane | null>(null);
  const session = tunnel.state === 'ready' ? tunnel.session : null;
  const unlocked = useRef(false);
  unlocked.current = !!account;

  useEffect(() => {
    const off = switchExit();
    startTunnel().catch(() => {});
    return off;
  }, []);

  useEffect(() => {
    setExit(null);
    if (!session) return;
    let live = true;
    // Ask until the server answers: one lost request must not leave this empty for the whole session.
    const ask = async <T,>(fn: () => Promise<T>, then: (x: T) => void) => {
      while (live) {
        try {
          const x = await fn();
          return void (live && then(x));
        } catch {
          await new Promise((r) => setTimeout(r, 4_000));
        }
      }
    };
    // Connect to both read RPCs while the user is still typing a password, so the balances are quick once they are in.
    if (!unlocked.current) CHAIN_KEYS.forEach((c) => reader(c).getBlockNumber().catch(() => {}));
    ask(readExit, (ip) => {
      setExit({ ip });
      // Each shows as soon as it arrives; the nym-api list is large and often the slower one.
      ask(exitCountry, (country) => setExit((e) => (e?.ip === ip ? { ...e, country } : e)));
      exitNode(ip).then((node) => live && setExit((e) => (e?.ip === ip ? { ...e, node } : e)), () => {});
    });
    return () => {
      live = false;
    };
  }, [session]);

  const mainExit = useRef('');
  mainExit.current = exit ? `exit ${exit.ip}` : '';
  useEffect(() => lane?.setExit(mainExit.current), [lane, exit]);

  return (
    <div className="app">
      <header className="appbar">
        <a className="wordmark" href="/">
          Muffle
        </a>
        <span className="chip">Testnet</span>
        <TunnelStatus tunnel={tunnel} exit={exit} />
        <span className="grow" />
        <button
          className="btn btn-small btn-quiet"
          disabled={tunnel.state === 'starting'}
          // A fresh page drops everything tied to the old identity. The key stays sealed.
          onClick={() => stopTunnel().finally(() => location.reload())}
          title="Reload with a new Nym identity and exit. You unlock again afterwards."
        >
          {tunnel.state === 'ready' ? 'New exit' : 'Reconnect'}
        </button>
        {account && (
          <button className="btn btn-small btn-quiet" onClick={() => setAccount(null)}>
            Lock
          </button>
        )}
      </header>

      <main className="app-grid">
        <div className="col">
          {account ? (
            <Account account={account} ready={tunnel.state === 'ready'} failed={tunnel.state === 'failed'} />
          ) : sealed ? (
            <Unlock
              sealed={sealed}
              onUnlock={setAccount}
              onForget={() => {
                localStorage.removeItem(KEYSTORE);
                localStorage.removeItem(ADDRESS);
                setSealed(null);
              }}
            />
          ) : (
            <Onboard
              onDone={(s, a) => {
                setSealed(s);
                setAccount(a);
              }}
            />
          )}
        </div>

        <div className="col">
          <section className="panel" aria-labelledby="lane-h">
            <div className="panel-head">
              <h2 id="lane-h">Your requests, live</h2>
            </div>
            <LaneView
              className="side-lane"
              layout={() => ({ vanish: 0.5, horizon: 0.3 })}
              onLane={(l) => {
                setLane(l);
                const a = onStart((s) => {
                  l.start(s.id, s.flow);
                  l.setDestination(s.host);
                  l.setExit(s.tunnel ? 'a separate exit' : mainExit.current);
                });
                const b = onEvent((e) => l.end(e.id, e.status !== 'error' && e.status < 400));
                // The view leans toward the pointer only while it is over the lane, so nothing moves while you fill a form.
                const el = document.querySelector<HTMLElement>('.side-lane')!;
                const lean = (e: PointerEvent) => {
                  const r = el.getBoundingClientRect();
                  l.setLean(((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1);
                };
                const level = () => l.setLean(0, 0);
                if (fine()) {
                  el.addEventListener('pointermove', lean);
                  el.addEventListener('pointerleave', level);
                }
                return () => {
                  a();
                  b();
                  el.removeEventListener('pointermove', lean);
                  el.removeEventListener('pointerleave', level);
                  setLane(null);
                };
              }}
            />
            <p className="small muted">Near to far: entry gateway, three mix layers, exit gateway, then the server.</p>
            <ul className="legend small">
              <li className="c-cyan">
                <i />
                <span className="muted">BSC read</span>
              </li>
              <li className="c-yellow">
                <i />
                <span className="muted">opBNB read</span>
              </li>
              <li className="c-pink">
                <i />
                <span className="muted">broadcast</span>
              </li>
              <li className="c-green">
                <i />
                <span className="muted">price</span>
              </li>
              <li className="c-text">
                <i />
                <span className="muted">echo</span>
              </li>
            </ul>
          </section>
          <Privacy exit={exit} ready={tunnel.state === 'ready'} />
          <Requests />
          <Ledger />
          <LeakPanel />
        </div>
      </main>
    </div>
  );
}

function TunnelStatus({ tunnel, exit }: { tunnel: TunnelState; exit: Exit }) {
  // Green only once a reply has come back through the tunnel, not when the handshake finishes.
  const first = useEvents().find((e) => e.route === 'mixnet' && !e.tunnel && e.status !== 'error' && e.status < 400);
  const now = useNow(1000, tunnel.state === 'starting' || (tunnel.state === 'ready' && !first));
  if (tunnel.state === 'starting')
    return (
      <div className="status" role="status">
        <strong className="wait">
          {tunnel.lost ? 'Connecting through another exit' : 'Connecting to the mixnet'},{' '}
          <span className="fig" aria-hidden="true">
            {Math.max(0, Math.floor((now - tunnel.since) / 1000))} s
          </span>
        </strong>
        <span className="muted">
          {now - tunnel.since > 45_000
            ? 'Taking longer than usual. Some networks block Nym (port 9001); another network or a phone hotspot may work.'
            : tunnel.lost
              ? 'The last one stopped working. No need to reload.'
              : now - tunnel.since > SLOW_MS
                ? 'This exit is slow, so Muffle is trying a second one next to it.'
                : 'Usually 10 to 30 s.'}{' '}
          Nothing is sent until it is up.
        </span>
      </div>
    );
  if (tunnel.state === 'ready' && !first)
    return (
      <div className="status" role="status">
        <strong className="wait">
          Tunnel up in <span className="fig">{seconds(tunnel.setupMs)}</span>, waiting for the first reply
        </strong>
        <span className="muted">
          {now - tunnel.since > SILENT_MS
            ? 'This exit is slow to answer, so Muffle is trying another one. Your requests move to it on their own.'
            : 'The first request to each server sets up TLS across the mixnet, often 5 to 15 s.'}
        </span>
      </div>
    );
  if (tunnel.state === 'ready')
    return (
      <div className="status" role="status">
        <strong className="ok">
          Mixnet ready in <span className="fig">{seconds(tunnel.setupMs)}</span>
        </strong>
        <span className="muted">
          {exit ? (
            <>
              Servers see <span className="mono">{exit.ip}</span>
              {exit.country ? `, ${country(exit.country)}` : ''}
            </>
          ) : (
            'Asking the echo service for the exit address'
          )}
        </span>
      </div>
    );
  if (tunnel.state === 'failed')
    return (
      <div className="status" role="alert">
        <strong className="bad">The mixnet connection failed</strong>
        <span className="muted">
          No Nym exit could be reached. Some networks block Nym (port 9001): try another network or a phone hotspot, then Reconnect. Nothing is sent meanwhile.
        </span>
        <span className="small muted host">Details: {tunnel.error}</span>
      </div>
    );
  return (
    <div className="status">
      <strong className="wait">Mixnet off</strong>
      <span className="muted">Nothing is sent while it is off.</span>
    </div>
  );
}

function Onboard({ onDone }: { onDone: (s: Sealed, a: LocalAccount) => void }) {
  const [mode, setMode] = useState<'create' | 'import'>('create');
  const [fresh] = useState<Hex>(generatePrivateKey);
  const [pasted, setPasted] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const key = (mode === 'create' ? fresh : pasted.trim().replace(/^(?!0x)/, '0x')) as Hex;
  const keyOk = /^0x[0-9a-fA-F]{64}$/.test(key);
  const address = useMemo(() => (keyOk ? privateKeyToAccount(key).address : null), [key, keyOk]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!keyOk) return setErr('A private key is 64 hex characters, with or without 0x.');
    if (pw.length < 8) return setErr('Use a password of at least 8 characters.');
    if (pw !== pw2) return setErr('The two passwords are different.');
    setBusy(true);
    try {
      const s = await seal(key, pw);
      localStorage.setItem(KEYSTORE, JSON.stringify(s));
      localStorage.setItem(ADDRESS, address!);
      onDone(s, privateKeyToAccount(key));
    } catch (x) {
      setErr(message(x));
      setBusy(false);
    }
  };

  return (
    <section className="panel" aria-labelledby="onboard-h">
      <h2 id="onboard-h">Set up your wallet</h2>
      <p className="muted">Muffle connects to the mixnet while you do this. The key is encrypted with your password and stays in this browser.</p>
      <div className="tabs" role="tablist" aria-label="Key">
        {(['create', 'import'] as const).map((m) => (
          <button key={m} role="tab" className="tab" aria-selected={mode === m} onClick={() => setMode(m)}>
            {m === 'create' ? 'Create a new wallet' : 'Import a key'}
          </button>
        ))}
      </div>
      <form className="form" onSubmit={submit} noValidate>
        {mode === 'create' ? (
          <div className="field">
            <span>Your new address</span>
            <span className="mono">{address}</span>
            <span className="addr">
              {showKey ? <span className="mono">{fresh}</span> : <span className="small muted">The private key is hidden.</span>}
              <button type="button" className="btn btn-small btn-quiet" onClick={() => setShowKey((v) => !v)}>
                {showKey ? 'Hide key' : 'Show key'}
              </button>
              <Copy text={fresh} label="Copy key" />
            </span>
            <span className="small muted">Keep a copy somewhere safe. Anyone with the key controls the wallet. Testnet only.</span>
          </div>
        ) : (
          <label className="field">
            <span>Private key</span>
            <input className="input mono" value={pasted} onChange={(e) => setPasted(e.target.value)} autoComplete="off" spellCheck={false} placeholder="0x…" aria-invalid={!!pasted && !keyOk} />
            {address && <span className="small muted">Address {address}</span>}
          </label>
        )}
        <div className="form-row">
          <label className="field">
            <span>Password, 8 characters or more</span>
            <input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
          </label>
          <label className="field">
            <span>Password again</span>
            <input className="input" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
          </label>
        </div>
        {err && (
          <p className="field-error" role="alert">
            {err}
          </p>
        )}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Encrypting' : 'Save on this device'}
          </button>
        </div>
      </form>
    </section>
  );
}

function Unlock({ sealed, onUnlock, onForget }: { sealed: Sealed; onUnlock: (a: LocalAccount) => void; onForget: () => void }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [forget, setForget] = useState(false);
  const address = localStorage.getItem(ADDRESS);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      onUnlock(privateKeyToAccount(await unseal(sealed, pw)));
    } catch (x) {
      setErr(message(x));
      setBusy(false);
    }
  };

  return (
    <section className="panel" aria-labelledby="unlock-h">
      <h2 id="unlock-h">Unlock</h2>
      {address && <p className="mono muted">{address}</p>}
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>Password</span>
          <input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" autoFocus aria-invalid={!!err} />
        </label>
        {err && (
          <p className="field-error" role="alert">
            {err}
          </p>
        )}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy || !pw}>
            {busy ? 'Unlocking' : 'Unlock'}
          </button>
          {forget ? (
            <>
              <span className="small">Remove the encrypted key from this browser?</span>
              <button type="button" className="btn btn-small" onClick={onForget}>
                Remove
              </button>
              <button type="button" className="btn btn-small btn-quiet" onClick={() => setForget(false)}>
                Keep it
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-small btn-quiet" onClick={() => setForget(true)}>
              Remove this wallet
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

type Phase = Step | 'confirm';
type TxRun = {
  chain: ChainKey;
  what: string;
  phase: Phase | 'done' | 'failed';
  failedAt?: Phase;
  times: Partial<Record<Phase | 'done', number>>;
  hash?: Hex;
  exits?: { read: string; send: string };
  block?: bigint;
  error?: string;
};

const STEPS: Array<{ id: Phase; label: string; detail: string }> = [
  { id: 'prepare', label: 'Prepare', detail: 'Nonce and gas from the read RPC, through the mixnet' },
  { id: 'sign', label: 'Sign', detail: 'On this device. The key never leaves it.' },
  { id: 'broadcast', label: 'Broadcast', detail: 'To every broadcast RPC at once, from a Nym exit opened for this transaction only' },
  { id: 'confirm', label: 'Confirm', detail: 'Waiting for the receipt' },
];

function useTx(record: (h: HistoryItem) => void, settled: () => void) {
  const [run, setRun] = useState<TxRun | null>(null);
  const busy = !!run && run.phase !== 'done' && run.phase !== 'failed';
  const start = async (chain: ChainKey, what: string, fn: (onStep: (s: Step) => void) => Promise<Hex>) => {
    let phase: Phase = 'prepare';
    const mark = (p: Phase) => {
      phase = p;
      setRun((r) => r && { ...r, phase: p, times: { ...r.times, [p]: performance.now() } });
    };
    setRun({ chain, what, phase: 'prepare', times: { prepare: performance.now() } });
    try {
      const hash = await fn(mark);
      const b = broadcasts.find((x) => x.hash === hash);
      setRun((r) => r && { ...r, hash, exits: b && { read: b.readExit, send: b.sendExit } });
      mark('confirm');
      record({ chain, hash, what, at: Date.now(), status: 'pending' });
      const rc = await receipt(chain, hash);
      const ok = rc.status === 'success';
      record({ chain, hash, what, at: Date.now(), status: ok ? 'success' : 'reverted' });
      setRun(
        (r) =>
          r && {
            ...r,
            phase: ok ? 'done' : 'failed',
            failedAt: ok ? undefined : 'confirm',
            block: rc.blockNumber,
            error: ok ? undefined : 'The transaction reverted on chain.',
            times: { ...r.times, done: performance.now() },
          },
      );
      settled();
    } catch (e) {
      setRun((r) => r && { ...r, phase: 'failed', failedAt: phase, error: message(e) });
    }
  };
  return { run, busy, start, clear: () => setRun(null) };
}

function Steps({ run, onClear }: { run: TxRun; onClear: () => void }) {
  const at = run.phase === 'done' ? STEPS.length : STEPS.findIndex((s) => s.id === (run.phase === 'failed' ? run.failedAt : run.phase));
  const total = run.times.done && run.times.prepare ? run.times.done - run.times.prepare : 0;
  const link = run.hash && `${CHAINS[run.chain].explorer}/tx/${run.hash}`;
  return (
    <div className="form" aria-live="polite">
      <hr className="rule" />
      <p>{run.what}</p>
      <ol className="steps">
        {STEPS.map((s, i) => {
          const state = run.phase === 'failed' && i === at ? 'failed' : i < at ? 'done' : i === at ? 'current' : 'todo';
          const t0 = run.times[s.id];
          const t1 = run.times[STEPS[i + 1]?.id ?? 'done'];
          return (
            <li key={s.id} data-state={state}>
              <span>
                <b>{s.label}</b>
                <span className="detail">{s.detail}</span>
              </span>
              <span className="num small">{state === 'done' && t0 && t1 ? seconds(t1 - t0) : ''}</span>
            </li>
          );
        })}
      </ol>
      {run.exits && (
        <dl className="exits small">
          <div>
            <dt className="muted">Your reads left from</dt>
            <dd className="mono">{run.exits.read}</dd>
          </div>
          <div>
            <dt className="muted">This transaction left from</dt>
            <dd className="mono">{run.exits.send}</dd>
          </div>
        </dl>
      )}
      {run.phase === 'done' && (
        <div className="result">
          <span>
            Confirmed in block <span className="num">{String(run.block)}</span>, {seconds(total)} after you pressed the button.
          </span>
          <span className="small">
            <a className="mono" href={link} target="_blank" rel="noreferrer">
              {short(run.hash!)} on the explorer
            </a>
            <span className="muted">, which opens outside the mixnet</span>
          </span>
        </div>
      )}
      {run.phase === 'failed' && (
        <div className="result bad" role="alert">
          <span>{run.error}</span>
          {link && (
            <a className="mono" href={link} target="_blank" rel="noreferrer">
              {short(run.hash!)}
            </a>
          )}
        </div>
      )}
      {(run.phase === 'done' || run.phase === 'failed') && (
        <div className="form-actions">
          <button className="btn btn-small btn-quiet" onClick={onClear}>
            Clear
          </button>
        </div>
      )}
    </div>
  );
}

type Tab = 'send' | 'receive' | 'bridge' | 'history';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'send', label: 'Send' },
  { id: 'receive', label: 'Receive' },
  { id: 'bridge', label: 'Bridge' },
  { id: 'history', label: 'History' },
];

function Account({ account, ready, failed }: { account: LocalAccount; ready: boolean; failed: boolean }) {
  const [bal, setBal] = useState<Balances>({});
  const [balAt, setBalAt] = useState<number | null>(null);
  const [balErr, setBalErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [price, setPrice] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>('send');
  const [history, record] = useHistory(account.address);
  const now = useNow(5000);

  const refresh = useCallback(async () => {
    setLoading(true);
    setBalErr(null);
    // Each chain shows as soon as it answers, and one that does not answer never hides the other.
    const missed = await Promise.all(
      CHAIN_KEYS.map((c) =>
        balances(c, account.address, [MTT[c]]).then(
          (b) => setBal((x) => ({ ...x, [c]: b })),
          () => CHAINS[c].name,
        ),
      ),
    );
    const names = missed.filter(Boolean);
    if (names.length) setBalErr(`${names.join(' and ')} did not answer. Trying again.`);
    if (names.length < CHAIN_KEYS.length) setBalAt(Date.now());
    setLoading(false);
  }, [account.address]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!balErr || !ready) return;
    const t = setTimeout(refresh, 4_000);
    return () => clearTimeout(t);
  }, [balErr, ready, refresh]);

  // Low-priority requests wait for the first balance read, so they do not take the few in-flight slots while every
  // host is still cold (the first request to a new host through the mixnet can take 10 to 20 s).
  const warm = balAt !== null;
  useEffect(() => {
    if (!warm) return;
    const get = () => bnbUsd().then(setPrice, () => {});
    get();
    const t = setInterval(get, 60_000);
    return () => clearInterval(t);
  }, [warm]);

  // A page closed before the receipt came leaves "pending" behind. Ask the chain about those once.
  const unsettled = useRef(history.filter((h) => h.status === 'pending'));
  useEffect(() => {
    if (!ready) return;
    for (const h of unsettled.current.splice(0))
      receipt(h.chain, h.hash).then((rc) => record({ ...h, status: rc.status === 'success' ? 'success' : 'reverted' }), () => {});
  }, [ready, record]);

  const tx = useTx(record, refresh);
  const can = ready && !tx.busy;

  const onTabKey = (e: KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    const next = TABS[(i + d + TABS.length) % TABS.length].id;
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  return (
    <>
      <section className="panel" aria-labelledby="acct-h">
        <div className="panel-head">
          <h2 id="acct-h">Your wallet</h2>
          {failed ? (
            <button className="btn btn-small btn-primary" onClick={() => location.reload()}>
              Reconnect
            </button>
          ) : (
            <button className="btn btn-small btn-quiet" onClick={refresh} disabled={loading}>
              {loading ? 'Reading' : 'Refresh'}
            </button>
          )}
        </div>
        <div className="addr">
          <span className="mono">{account.address}</span>
          <Copy text={account.address} />
        </div>
        <div className="bal-grid">
          {CHAIN_KEYS.map((c) => (
            <div className="bal" key={c}>
              <h3>{CHAINS[c].name}</h3>
              {bal[c] ? (
                bal[c].map((b) => (
                  <div className="bal-row" key={b.symbol}>
                    {/* Keyed by value, so a changed balance mounts again and runs its tick. */}
                    <span className="bal-amount" key={b.formatted}>
                      {fmt(b.formatted)}
                    </span>
                    <span className="bal-unit">{b.symbol}</span>
                  </div>
                ))
              ) : (
                <p className="muted small">{failed ? 'Not read' : loading ? 'Reading' : 'Not read yet'}</p>
              )}
            </div>
          ))}
        </div>
        <p className="small muted">
          {failed ? (
            <span className="field-error">The mixnet connection failed, so nothing more is read or sent. Reconnect reloads the page with a new exit; you unlock again.</span>
          ) : balErr ? (
            <span className="field-error">{balErr}</span>
          ) : balAt ? (
            `Read through the mixnet ${Math.max(0, Math.round((now - balAt) / 1000))} s ago.`
          ) : ready ? (
            'Reading through the mixnet. The first request to each server can take 5 to 15 s.'
          ) : (
            'Waiting for the mixnet before the first read.'
          )}{' '}
          {price !== null && `BNB is $${price.toFixed(2)} on Binance, fetched through the mixnet. Test BNB has no value.`}
        </p>
      </section>

      {CHAIN_KEYS.every((c) => bal[c]?.every((b) => b.raw === 0n)) && (
        <div className="panel">
          <p className="small">
            This address has no test BNB yet.{' '}
            <a href={FAUCET} target="_blank" rel="noreferrer">
              Get some from the BNB Chain faucet
            </a>
            , then Refresh. Meanwhile, <a href="/#onchain">these transactions</a> already went through the mixnet.
          </p>
        </div>
      )}

      <section className="panel" aria-label="Actions">
        <div className="tabs" role="tablist" aria-label="Actions" onKeyDown={onTabKey}>
          {TABS.map((t) => (
            <button
              key={t.id}
              id={`tab-${t.id}`}
              role="tab"
              className="tab"
              aria-selected={tab === t.id}
              aria-controls={`pane-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`pane-${tab}`} aria-labelledby={`tab-${tab}`}>
          {tab === 'send' && <SendForm account={account} bal={bal} can={can} ready={ready} warm={warm && !tx.busy} start={tx.start} />}
          {tab === 'receive' && <Receive account={account} bal={bal} can={can} start={tx.start} />}
          {tab === 'bridge' && <BridgeForm account={account} bal={bal} can={can} start={tx.start} />}
          {tab === 'history' && <History account={account} items={history} />}
        </div>
        {tx.run && tab !== 'history' && <Steps run={tx.run} onClear={tx.clear} />}
      </section>
    </>
  );
}

type Start = ReturnType<typeof useTx>['start'];

function SendForm({
  account,
  bal,
  can,
  ready,
  warm,
  start,
}: {
  account: LocalAccount;
  bal: Balances;
  can: boolean;
  ready: boolean;
  warm: boolean;
  start: Start;
}) {
  const [chain, setChain] = useState<ChainKey>('bsc');
  const [asset, setAsset] = useState<'tBNB' | 'MTT'>('tBNB');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');

  const [exit, setExit] = useState<string | null>(null);
  const gas = !!bal[chain]?.some((b) => b.symbol === 'tBNB' && b.raw > 0n);

  // Open the next transaction's own exit now, and its connections to the broadcast RPCs, so the send does not wait for them.
  useEffect(() => {
    if (!ready || !warm || !gas) return;
    let live = true;
    setExit(null);
    prepareSendExit().then((t) => live && setExit(t.ip), () => {});
    warmSend(chain).catch(() => {});
    return () => {
      live = false;
    };
  }, [chain, ready, warm, gas]);

  const have = bal[chain]?.find((b) => b.symbol === asset);
  const toErr = to && !isAddress(to) ? 'That is not a valid address.' : null;
  const amtErr = amountError(amount, have);
  const ok = can && isAddress(to) && !!amount && !amtErr;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    start(chain, `Send ${amount} ${asset} to ${short(to)} on ${CHAINS[chain].name}`, (onStep) =>
      send({ chain, account, to: to as Address, amount, token: asset === 'MTT' ? MTT[chain] : undefined, onStep }),
    );
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="form-row">
        <label className="field">
          <span>Network</span>
          <select className="input" value={chain} onChange={(e) => setChain(e.target.value as ChainKey)}>
            {CHAIN_KEYS.map((c) => (
              <option key={c} value={c}>
                {CHAINS[c].name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Asset</span>
          <select className="input" value={asset} onChange={(e) => setAsset(e.target.value as 'tBNB' | 'MTT')}>
            <option value="tBNB">tBNB</option>
            <option value="MTT">MTT, Muffle Test Token</option>
          </select>
        </label>
      </div>
      <label className="field">
        <span>To</span>
        <input className="input mono" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="0x…" autoComplete="off" spellCheck={false} aria-invalid={!!toErr} />
        {toErr && <span className="field-error">{toErr}</span>}
      </label>
      <label className="field">
        <span>Amount{have ? `, you have ${fmt(have.formatted)} ${asset}` : ''}</span>
        <input className="input num" value={amount} onChange={(e) => setAmount(e.target.value.trim())} inputMode="decimal" placeholder="0.0001" aria-invalid={!!amtErr} />
        {amtErr && <span className="field-error">{amtErr}</span>}
      </label>
      <div className="form-actions">
        <button className="btn btn-primary" disabled={!ok}>
          Send
        </button>
        {!ready ? (
          <span className="small muted">Waiting for the mixnet.</span>
        ) : warm && gas ? (
          <span className="small muted">
            {exit ? (
              <>
                Will leave from its own exit, <span className="mono">{exit}</span>
              </>
            ) : (
              'Opening a separate exit for this send'
            )}
          </span>
        ) : null}
      </div>
    </form>
  );
}

function Receive({ account, bal, can, start }: { account: LocalAccount; bal: Balances; can: boolean; start: Start }) {
  const gas = (c: ChainKey) => (bal[c]?.find((b) => b.symbol === 'tBNB')?.raw ?? 0n) > 0n;
  return (
    <div className="form">
      <p>Send tBNB or MTT to this address on BSC testnet or opBNB testnet.</p>
      <div className="addr">
        <span className="mono">{account.address}</span>
        <Copy text={account.address} />
      </div>
      <hr className="rule" />
      <h3>Get test tokens</h3>
      <p className="small muted">Anyone can mint up to 1,000 Muffle Test Token per call. Minting is a transaction, so it needs a little tBNB for gas.</p>
      <div className="form-actions">
        {CHAIN_KEYS.map((c) => (
          <button
            key={c}
            className="btn"
            disabled={!can || !gas(c)}
            onClick={() => start(c, `Mint 100 MTT on ${CHAINS[c].name}`, (onStep) => mintTest(MTT[c], account, '100', onStep))}
          >
            Mint 100 MTT on {CHAINS[c].name}
          </button>
        ))}
      </div>
      {CHAIN_KEYS.some((c) => bal[c] && !gas(c)) && (
        <p className="small muted">Minting needs a little tBNB for gas on that chain, and this address has none there yet.</p>
      )}
      <p className="small">
        <a href={FAUCET} target="_blank" rel="noreferrer">
          Get tBNB from the BNB Chain faucet
        </a>
      </p>
    </div>
  );
}

function BridgeForm({ account, bal, can, start }: { account: LocalAccount; bal: Balances; can: boolean; start: Start }) {
  const [amount, setAmount] = useState('');
  const have = bal.bsc?.find((b) => b.symbol === 'tBNB');
  const err = amountError(amount, have);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!can || !amount || err) return;
    start('bsc', `Bridge ${amount} tBNB from BSC testnet to opBNB testnet`, (onStep) => depositToOpbnb(account, amount, onStep));
  };
  return (
    <form className="form" onSubmit={submit} noValidate>
      <p>Move tBNB from BSC testnet to this same address on opBNB testnet, through the official bridge contract. It arrives a few minutes after it confirms.</p>
      <label className="field">
        <span>Amount of tBNB{have ? `, you have ${fmt(have.formatted)} on BSC testnet` : ''}</span>
        <input className="input num" value={amount} onChange={(e) => setAmount(e.target.value.trim())} inputMode="decimal" placeholder="0.0001" aria-invalid={!!err} />
        {err && <span className="field-error">{err}</span>}
      </label>
      <div className="form-actions">
        <button className="btn btn-primary" disabled={!can || !amount || !!err}>
          Bridge to opBNB testnet
        </button>
      </div>
      <p className="small muted">
        Bridge contract{' '}
        <a className="mono" href={`${CHAINS.bsc.explorer}/address/${OPBNB_TESTNET_BRIDGE}`} target="_blank" rel="noreferrer">
          {short(OPBNB_TESTNET_BRIDGE)}
        </a>
      </p>
    </form>
  );
}

function History({ account, items }: { account: LocalAccount; items: HistoryItem[] }) {
  const [transfers, setTransfers] = useState<Transfer[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = async () => {
    setLoading(true);
    setErr(null);
    try {
      const [a, b] = await Promise.all([tokenTransfers('bsc', account.address, [MTT.bsc]), tokenTransfers('opbnb', account.address, [MTT.opbnb])]);
      setTransfers([...a, ...b]);
    } catch (e) {
      setErr(message(e));
    } finally {
      setLoading(false);
    }
  };
  const me = account.address.toLowerCase();
  return (
    <div className="form">
      <p className="small muted">
        Explorer links open outside the mixnet, so the explorer sees your IP next to the transaction. Your address on{' '}
        {CHAIN_KEYS.map((c, i) => (
          <Fragment key={c}>
            {i > 0 && ' and '}
            <a href={`${CHAINS[c].explorer}/address/${account.address}`} target="_blank" rel="noreferrer">
              {CHAINS[c].name}
            </a>
          </Fragment>
        ))}
        .
      </p>
      <h3>Sent from this browser</h3>
      {items.length === 0 ? (
        <p className="empty small">Nothing yet.</p>
      ) : (
        <ul className="tx-list">
          {items.map((h) => (
            <li key={h.hash}>
              <span>
                {h.what}
                <span className={`small ${h.status === 'success' ? 'c-green' : h.status === 'reverted' ? 'c-danger' : 'muted'}`}>
                  , {h.status === 'success' ? 'confirmed' : h.status === 'pending' && Date.now() - h.at > 600_000 ? 'sent, receipt not seen' : h.status}
                </span>
              </span>
              <a className="mono" href={`${CHAINS[h.chain].explorer}/tx/${h.hash}`} target="_blank" rel="noreferrer">
                {short(h.hash)}
              </a>
            </li>
          ))}
        </ul>
      )}
      <hr className="rule" />
      <div className="panel-head">
        <h3>MTT transfers on chain</h3>
        <button className="btn btn-small btn-quiet" onClick={load} disabled={loading}>
          {loading ? 'Reading' : transfers ? 'Read again' : 'Read from the chain'}
        </button>
      </div>
      <p className="small muted">
        Reads the token's transfer logs through the mixnet, as far back as the public RPCs serve: about 70 minutes on BSC testnet and 2.8 hours on opBNB
        testnet. Older transfers and all tBNB history need an indexer, so the list above is the record of what this browser sent.
      </p>
      {err && <p className="field-error">{err}</p>}
      {transfers &&
        (transfers.length === 0 ? (
          <p className="empty small">No MTT transfers in that range.</p>
        ) : (
          <ul className="tx-list">
            {transfers.map((t) => (
              <li key={t.hash + t.from + t.to}>
                <span>
                  {t.from.toLowerCase() === me ? `Sent ${fmt(t.formatted)} MTT to ${short(t.to)}` : `Received ${fmt(t.formatted)} MTT from ${short(t.from)}`}
                  <span className="muted small">, {CHAINS[t.chain].name}</span>
                </span>
                <a className="mono" href={`${CHAINS[t.chain].explorer}/tx/${t.hash}`} target="_blank" rel="noreferrer">
                  {short(t.hash)}
                </a>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

function Privacy({ exit, ready }: { exit: Exit; ready: boolean }) {
  const [you, setYou] = useState<string | null>(null);
  return (
    <section className="panel" aria-labelledby="priv-h">
      <h2 id="priv-h">What servers see</h2>
      <div className="see">
        <div>
          <span className="small muted">The Nym exit</span>
          <span className={`big ${exit?.ip ? 'c-green' : 'muted'}`}>{exit?.ip ?? (ready ? 'Asking' : 'Waiting')}</span>
          {exit?.country && <span className="small muted">Country: {country(exit.country)}</span>}
          {exit?.node ? (
            <span className="small muted">
              <a href={nymNode(exit.node.nodeId)} target="_blank" rel="noreferrer">
                Nym node {exit.node.nodeId}
              </a>
              {exit.node.hostname && <span className="mono"> {exit.node.hostname}</span>}, listed in nym-api{exit.node.exitIpr ? ' as an exit gateway' : ''}
            </span>
          ) : (
            exit?.node === null && <span className="small c-danger">This address is not a Nym node in nym-api.</span>
          )}
        </div>
        <div>
          <span className="small muted">Your own address</span>
          <Reveal onIp={setYou} />
        </div>
      </div>
      {you && exit && (
        <p className={you === exit.ip ? 'field-error' : 'small'}>
          {you === exit.ip ? 'The same address. Traffic is not going through the mixnet.' : 'Different. RPCs, the price feed and the echo service see the exit, never you.'}
        </p>
      )}
    </section>
  );
}

function Requests() {
  const list = useEvents();
  const mixnet = list.filter((e) => e.route === 'mixnet');
  const replied = mixnet.filter((e) => e.status !== 'error' && e.status < 400).length;
  const direct = list.length - mixnet.length;
  const nodeList = list.filter((e) => e.flow === 'nym-topology').length; // names the exit's node; holds nothing about the wallet
  const recent = list.slice(-10).reverse();
  return (
    <section className="panel" aria-labelledby="req-h">
      <div className="panel-head">
        <h2 id="req-h">Requests</h2>
        <span className="small">
          <span className="c-green">{replied} replied through the mixnet</span>
          {mixnet.length > replied && <span className="muted">, {mixnet.length - replied} got no reply</span>}, <span className={direct > nodeList ? 'c-yellow' : 'muted'}>
            {direct} direct{direct > 0 && direct === nodeList && " (Nym's public node list)"}
          </span>
        </span>
      </div>
      {recent.length === 0 ? (
        <p className="empty small">None yet. Each request shows here and in the lane.</p>
      ) : (
        <table className="log req">
          <thead>
            <tr>
              <th>Time</th>
              <th>Request</th>
              <th className="r">ms</th>
            </tr>
          </thead>
          <tbody>
            {recent.map((e) => (
              <tr key={e.id} className="row-new">
                <td className="num">{new Date(e.at).toLocaleTimeString([], { hour12: false })}</td>
                <td>
                  <span className={e.route === 'mixnet' ? 'c-green' : 'c-yellow'}>{e.route === 'mixnet' ? 'Mixnet' : 'Direct'}</span> {e.rpc?.join(', ') ?? 'GET'}
                  <span className="mono muted host">{e.host}</span>
                </td>
                <td className={`r num ${e.status === 'error' || e.status >= 400 ? 'c-danger' : ''}`}>{e.status === 'error' ? 'error' : e.ms}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="small muted">
        Not listed: the mixnet client's own gateway list and gateway connection, and this page. <a href="/#routes">Why those are direct</a>
      </p>
    </section>
  );
}

function Ledger() {
  const [rows, setRows] = useState<LedgerRow[]>([]);
  useEffect(() => watchLedger(setRows), []);
  const bad = rows.filter((r) => r.kind === 'leak' || r.kind === 'unknown');
  return (
    <section className="panel" aria-labelledby="ledger-h">
      <h2 id="ledger-h">Your browser's own record</h2>
      <p className="small muted">
        Every origin this page has loaded from, as the browser's Resource Timing API records it. Muffle's code does not write this list, so a request that
        slipped past it would still show up here.
      </p>
      <table className="log">
        <thead>
          <tr>
            <th>Origin</th>
            <th className="r">Loads</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.origin} ${r.kind}`}>
              <td>
                <span className="mono host">{r.host}</span>
                <span className={`small ${r.kind === 'leak' || r.kind === 'unknown' ? 'c-danger' : 'muted'}`}>{r.why}</span>
              </td>
              <td className="r num">{r.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={bad.length ? 'field-error' : 'small c-green'} aria-live="polite">
        {bad.length
          ? `${bad.map((r) => r.host).join(', ')} reached directly. That is a leak.`
          : `None of the ${ROUTED_HOSTS.length} mixnet hosts was reached directly.`}
      </p>
      <p className="small muted">The mixnet worker fetches the gateway list and opens the gateway connection itself, so neither shows here. The leak test below covers WebSockets.</p>
    </section>
  );
}

const LAYER_TEXT: Record<Layer, string> = { blocked: 'Blocked', 'not covered': 'Not covered', missed: 'Missed', leaked: 'Leaked', unclear: 'Unclear' };
const layerClass = (l: Layer) => (l === 'blocked' ? 'pass' : l === 'missed' || l === 'leaked' ? 'fail' : 'na');

function LeakPanel() {
  const [rows, setRows] = useState<LeakResult[]>([]);
  const [running, setRunning] = useState(false);
  const run = async () => {
    setRows([]);
    setRunning(true);
    try {
      await runLeakTest((r) => setRows((x) => [...x, r]));
    } finally {
      setRunning(false);
    }
  };
  return (
    <section className="panel" aria-labelledby="leak-h">
      <div className="panel-head">
        <h2 id="leak-h">Try to leak</h2>
        <button className="btn btn-small" onClick={run} disabled={running}>
          {running ? 'Testing' : rows.length ? 'Run again' : 'Run the test'}
        </button>
      </div>
      <p className="small muted">Seven ways a page can reach the BSC RPC directly. Each is tried through the guard, then around it, where only the CSP stands.</p>
      {rows.length > 0 && (
        <table className="log" aria-live="polite">
          <thead>
            <tr>
              <th>Path</th>
              <th>Guard</th>
              <th>CSP</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.path}>
                <td>{r.path}</td>
                <td className={layerClass(r.guard)}>{LAYER_TEXT[r.guard]}</td>
                <td className={layerClass(r.csp)}>{LAYER_TEXT[r.csp]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
