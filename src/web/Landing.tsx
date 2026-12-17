import { CHAINS } from '../core/chains';
import { FLOWS, flow } from '../core/flows';
import { Fragment, useEffect, type CSSProperties, type ReactNode } from 'react';
import { ROUTED_HOSTS } from '../core/flows';
import type { BypassRow } from '../core/report';
import { coldRange, door, leak, netlog, onchain, replay, report, runDate, scores, seconds, short } from './data';
import { LaneView, Reveal } from './parts';

const LEGEND = [
  { c: 'c-cyan', t: 'BSC testnet read' },
  { c: 'c-yellow', t: 'opBNB testnet read' },
  { c: 'c-pink', t: 'broadcast' },
  { c: 'c-green', t: 'price' },
  { c: 'c-text', t: 'echo' },
];

// Flow notes mark commands with backticks; show those in the mono face.
const code = (t: string) => t.split('`').map((part, i) => (i % 2 ? <span key={i} className="mono">{part}</span> : part));

const layout = (w: number) => (w < 760 ? { vanish: 0.5, horizon: 0.3 } : { vanish: 0.72, horizon: 0.42 });

// Light syntax colouring for the net.ts excerpt: comments, strings and keywords only.
const TOKEN = /(\/\/.*$|^\s*\/?\*.*$|'[^']*'|`[^`]*`|\b(?:export|async|function|return|throw|if|const|await|try|catch|new)\b)/g;
const paint = (line: string): ReactNode[] =>
  line.split(TOKEN).map((part, i) => {
    if (i % 2 === 0) return part;
    const kind = /^\s*(\/\/|\/?\*)/.test(part) ? 'tok-c' : /^['`]/.test(part) ? 'tok-s' : 'tok-k';
    return (
      <span key={i} className={kind}>
        {part}
      </span>
    );
  });

const fine = () => matchMedia('(hover: hover) and (pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches;

const BYPASS_TAG = { PASS: ['pass', 'No bypass'], FAIL: ['fail', 'Bypass found'], UNSUPPORTED: ['na', 'Not checked'] } as const;
const pageOrigins = netlog.origins.filter((o) => !o.kind.startsWith("Chrome's own"));
const chromeOrigins = netlog.origins.length - pageOrigins.length;

export function Landing() {
  // Proof panels tilt a degree or two toward a fine pointer; nothing on touch or with reduced motion.
  useEffect(() => {
    if (!fine()) return;
    const offs = [...document.querySelectorAll<HTMLElement>('.proof-face')].map((el) => {
      const move = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5;
        const y = (e.clientY - r.top) / r.height - 0.5;
        el.style.transform = `rotateX(${(-y * 4).toFixed(2)}deg) rotateY(${(x * 4).toFixed(2)}deg)`;
      };
      const leave = () => (el.style.transform = '');
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerleave', leave);
      return () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerleave', leave);
      };
    });
    // The two calls to action lean a few pixels toward the pointer. `translate` is separate from `transform`, so the
    // 2px press still works.
    const mags = [...document.querySelectorAll<HTMLElement>('.mag')].map((el) => {
      const move = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        const x = ((e.clientX - r.left) / r.width - 0.5) * 6;
        const y = ((e.clientY - r.top) / r.height - 0.5) * 4;
        el.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
      };
      const leave = () => (el.style.translate = '');
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerleave', leave);
      return () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerleave', leave);
      };
    });
    return () => [...offs, ...mags].forEach((off) => off());
  }, []);

  return (
    <>
      <header className="hero">
        <LaneView
          layout={layout}
          onLane={(lane) => {
            lane.setExit(`exit ${report.sourceIp.mixnet}`);
            let i = 0;
            const tick = () => {
              const r = replay[i++ % replay.length];
              lane.play(r.flow, r.ms);
              lane.setDestination(flow(r.flow).hosts[0]);
            };
            tick();
            const t = setInterval(tick, 640);
            const lean = (e: PointerEvent) => lane.setLean((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
            if (fine()) addEventListener('pointermove', lean);
            return () => {
              clearInterval(t);
              removeEventListener('pointermove', lean);
            };
          }}
        />
        <div className="wrap">
          <div className="topbar">
            <a className="wordmark" href="/">
              Muffle
            </a>
            <div className="score">
              <div className="score-cell">
                <span>Exit in our test run</span>
                <span className="score-value exit">
                  {report.sourceIp.mixnet} {report.sourceIp.exitCountry}
                </span>
              </div>
              <div className="score-cell">
                <span>Your address</span>
                <Reveal pop />
              </div>
            </div>
          </div>
          <div className="hero-copy">
            <h1>
              {'Send BNB without sending your IP'.split(' ').map((w, i) => (
                <Fragment key={i}>
                  <span className="word" style={{ '--i': i } as CSSProperties}>
                    {w}
                  </span>{' '}
                </Fragment>
              ))}
            </h1>
            <p className="hero-sub">RPCs and price feeds see a Nym exit, never your IP.</p>
            <div className="hero-actions">
              <a className="btn btn-primary mag" href="/wallet">
                Open the wallet
              </a>
              <a className="btn mag" href="#routes">
                See the routes
              </a>
            </div>
          </div>
        </div>
        <div className="hero-caption small muted">
          <ul className="legend">
            {LEGEND.map((l) => (
              <li key={l.t} className={l.c}>
                <i />
                <span className="muted">{l.t}</span>
              </li>
            ))}
          </ul>
          Replay of {replay.length} requests from our test run on {runDate}, at their real speed.
        </div>
      </header>

      <main className="wrap">
        <section className="section" id="routes" aria-labelledby="routes-h">
          <div className="section-head">
            <h2 id="routes-h">Every request, and where it goes</h2>
            <p>
              {FLOWS.filter((f) => f.route === 'mixnet').length} flows go through the mixnet. {FLOWS.filter((f) => f.route === 'clearnet').length} are direct, and each
              says why. The wallet will not send a mixnet flow any other way: with the tunnel down, it waits.
            </p>
          </div>
          <table className="board stack">
            <thead>
              <tr>
                <th>Flow</th>
                <th>Destination</th>
                <th>Route</th>
                <th>Carries, or why it is direct</th>
              </tr>
            </thead>
            <tbody>
              {FLOWS.map((f) => (
                <tr key={f.id} className="row-in">
                  <td>{f.name}</td>
                  <td className="mono">
                    {f.hosts.map((h) => (
                      <span key={h} className="host">
                        {h}
                      </span>
                    ))}
                  </td>
                  <td>
                    <span className={`route ${f.route === 'mixnet' ? 'mixnet' : 'direct'}`}>{f.route === 'mixnet' ? 'Mixnet' : 'Direct'}</span>
                  </td>
                  <td className="muted">{code(f.why ?? f.carries)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="section" id="scores" aria-labelledby="scores-h">
          <div className="section-head">
            <h2 id="scores-h">High scores: what privacy costs</h2>
            <p>
              Medians of five runs on {runDate}. Setting up the tunnel took {seconds(report.setupMs)}.{' '}
              {coldRange && `The first request to each new host took ${seconds(coldRange[0])} to ${seconds(coldRange[1])}; after that, about a second.`}
            </p>
          </div>
          <table className="board scores">
            <thead>
              <tr>
                <th>Call</th>
                <th className="r">Through Nym</th>
                <th className="r">Direct</th>
                <th className="r">Added</th>
              </tr>
            </thead>
            <tbody>
              {scores.map((s) => (
                <tr key={s.flow + s.call}>
                  <td>
                    {flow(s.flow).name}{' '}
                    <br />
                    <span className="mono muted">{s.call}</span>
                  </td>
                  <td className="r" data-label="Through Nym">
                    <span className="score-num c-green">{seconds(s.nym)}</span>
                  </td>
                  <td className="r" data-label="Direct">
                    <span className="score-num c-yellow">{seconds(s.direct)}</span>
                  </td>
                  <td className="r" data-label="Added">
                    <span className="score-num">+{seconds(s.added)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="section" id="leak" aria-labelledby="leak-h">
          <div className="two-col">
            <div className="section-head">
              <h2 id="leak-h">We tried to leak it seven ways</h2>
              <p>
                Each path aims a direct request at the BSC testnet RPC. The guard wraps the page's network calls. The CSP header is a second wall that holds even
                without the guard.
              </p>
              <p className="small">
                {leak.browser}, against the production build, {runDate}. The wallet runs the same test on your browser.
              </p>
            </div>
            <table className="board">
              <thead>
                <tr>
                  <th>Path</th>
                  <th>Guard</th>
                  <th>CSP</th>
                </tr>
              </thead>
              <tbody>
                {leak.results.map((r) => (
                  <tr key={r.path}>
                    <td>{r.path}</td>
                    <td className={r.guard === 'blocked' ? 'pass' : 'na'}>{r.guard === 'blocked' ? 'Blocked' : 'Not covered'}</td>
                    <td className={r.csp === 'blocked' ? 'pass' : 'fail'}>{r.csp === 'blocked' ? 'Blocked' : r.csp}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="section" id="evidence" aria-labelledby="evidence-h">
          <div className="section-head">
            <h2 id="evidence-h">Three records you can check</h2>
            <p>The code every request passes through, and two records Muffle's code does not write: Chrome's network log and the socket events Node itself reports.</p>
          </div>
          <div className="proof-grid">
            <figure className="proof rise">
              <div className="proof-face">
                <figcaption className="proof-head">
                  <span className="mono">src/core/net.ts</span>
                  <span className="small muted">
                    lines {door[0].n} to {door[door.length - 1].n}
                  </span>
                </figcaption>
                <pre className="code proof-code" tabIndex={0} aria-label="src/core/net.ts excerpt">
                  <span className="print">
                    {door.map((l) => (
                      <span key={l.n} className="ln">
                        <i aria-hidden="true">{l.n}</i>
                        {paint(l.text)}
                        {'\n'}
                      </span>
                    ))}
                  </span>
                </pre>
                <p className="small muted">
                  Every request in Muffle goes through one of these two functions. With no tunnel, <span className="mono">routed()</span> waits and then fails; it never
                  falls back. A test fails the build if any other file calls fetch, XHR, WebSocket, EventSource or sendBeacon.
                </p>
              </div>
            </figure>
            <div className="proof-stack">
              <figure className="proof rise">
                <div className="proof-face">
                  <figcaption className="proof-head">
                    <span>Chrome's network log</span>
                    <span className={`verdict ${netlog.routedHostsContactedDirectly.length ? 'fail' : 'pass'}`}>
                      {netlog.routedHostsContactedDirectly.length} of {ROUTED_HOSTS.length} mixnet hosts reached
                    </span>
                  </figcaption>
                  <ul className="origins">
                    {pageOrigins.map((o) => (
                      <li key={o.origin}>
                        <span className="mono host">{o.origin.replace(/^\w+:\/\//, '')}</span>
                        <span className="small muted">{o.kind}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="small muted">
                    Every connection the browser opened in a full wallet session: two tunnels, four transactions, the leak test and Reveal. Mixnet traffic rides inside the
                    gateway connection, so its hosts never appear. Chrome also called {chromeOrigins} Google origins of its own.
                  </p>
                </div>
              </figure>
              <figure className="proof rise">
                <div className="proof-face">
                  <figcaption className="proof-head">
                    <span>Socket events, {report.runtime.replace(/ \(.*/, '')}</span>
                    <span className={`verdict ${BYPASS_TAG[report.bypass.result as keyof typeof BYPASS_TAG][0]}`}>
                      {BYPASS_TAG[report.bypass.result as keyof typeof BYPASS_TAG][1]}
                    </span>
                  </figcaption>
                  <ul className="origins">
                    {(report.bypass.rows as BypassRow[]).map((r) => (
                      <li key={r.phase + r.host}>
                        <span className="mono host">{r.host}</span>
                        <span className="small muted">
                          {r.phase === 'setup' ? 'tunnel setup' : r.phase === 'app' ? 'while the app ran' : 'baseline, direct on purpose'}, {r.connections}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="small muted">
                    <span className="mono">muffle report</span> listens to Node's <span className="mono">net.client.socket</span> and{' '}
                    <span className="mono">udp.socket</span> channels before the tunnel starts. A new host while the app runs would be a bypass.
                    {report.sourceIp.exitNode && (
                      <>
                        {' '}
                        The exit, <span className="mono">{report.sourceIp.mixnet}</span>, is Nym node {report.sourceIp.exitNode.nodeId} in nym-api.
                      </>
                    )}
                  </p>
                </div>
              </figure>
            </div>
          </div>
        </section>

        <section className="section" id="rpc" aria-labelledby="rpc-h">
          <div className="two-col">
            <div className="section-head">
              <h2 id="rpc-h">Lend the routing to any wallet</h2>
              <p>
                <span className="mono">muffle rpc</span> opens a JSON-RPC port on your own machine. Point MetaMask, Rabby, Foundry or an agent at it, and its reads and
                transactions cross the mixnet too.
              </p>
            </div>
            <pre className="code">
              <span className="c-muted">$ </span>npm run muffle -- rpc --chain bsc{'\n'}
              JSON-RPC for BSC testnet (chain id 97) at http://127.0.0.1:8545{'\n'}
              Every call goes through the mixnet.
            </pre>
          </div>
        </section>

        <section className="section" id="onchain" aria-labelledby="onchain-h">
          <div className="section-head">
            <h2 id="onchain-h">Sent through the mixnet</h2>
            <p>Real testnet transactions. Each was signed on our machine and broadcast through the mixnet.</p>
          </div>
          <ul className="tx-list">
            {onchain.map((t) => (
              <li key={t.hash}>
                <span>
                  {t.label}
                  <span className="muted small">, {CHAINS[t.chain].name}</span>
                </span>
                <a className="mono" href={`${CHAINS[t.chain].explorer}/tx/${t.hash}`} target="_blank" rel="noreferrer">
                  {short(t.hash)}
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section className="close" aria-labelledby="close-h">
          <h2 id="close-h">Insert a key to start</h2>
          <p className="muted">Testnet only. Your key is encrypted on this device. No server, no account, no analytics.</p>
          <a className="btn btn-primary mag" href="/wallet">
            Open the wallet
          </a>
        </section>

        <footer className="footer">
          <span>Muffle, a BNB Chain testnet wallet built for the BNB Chain Privacy Hackathon, Nym track.</span>
          <nav aria-label="Elsewhere">
            <a href="https://github.com/KingClaszzz/muffle/blob/main/docs/WHITEPAPER.md" target="_blank" rel="noreferrer">
              Whitepaper
            </a>
            <a href="https://github.com/KingClaszzz/muffle" target="_blank" rel="noreferrer">
              Source
            </a>
            <a href="https://nym.com" target="_blank" rel="noreferrer">
              Nym
            </a>
            <a href="https://www.bnbchain.org/en/testnet-faucet" target="_blank" rel="noreferrer">
              BNB testnet faucet
            </a>
            <a href="https://testnet.bscscan.com" target="_blank" rel="noreferrer">
              BSC testnet explorer
            </a>
          </nav>
        </footer>
      </main>
    </>
  );
}
