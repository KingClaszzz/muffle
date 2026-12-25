import { CHAINS } from '../core/chains';
import { FLOWS, flow } from '../core/flows';
import { Fragment, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { ROUTED_HOSTS } from '../core/flows';
import type { BypassRow } from '../core/report';
import { mountBackdrop } from './backdrop';
import { MTT, REPO, agent, box, coldRange, control, door, identity, leak, leakNode, mainnetProof, netlog, nymNode, onchain, replay, report, runDate, scores, seconds, short } from './data';
import { fine, LaneView, Reveal } from './parts';

const LEGEND = [
  { c: 'c-cyan', t: 'BSC read, testnet and mainnet' },
  { c: 'c-yellow', t: 'opBNB testnet read' },
  { c: 'c-pink', t: 'broadcast' },
  { c: 'c-green', t: 'price' },
  { c: 'c-text', t: 'echo' },
];

// Who learns what once the tunnel is up. TLS runs inside the WASM client, so the exit forwards bytes it cannot read.
const SEES = [
  { who: 'BSC and opBNB RPCs', ip: false, what: 'Your address, your reads and your signed transactions, arriving from a Nym exit' },
  { who: 'Binance price API', ip: false, what: 'One price request a minute' },
  { who: 'Nym entry gateway', ip: true, what: 'Encrypted packets, not where they go' },
  { who: 'Nym mix nodes', ip: false, what: 'Encrypted packets from the hop before' },
  { who: 'Nym exit gateway', ip: false, what: 'Which host you reach, and TLS bytes it cannot read' },
  { who: 'nym-api', ip: true, what: 'That you fetched the gateway list' },
  { who: 'The site serving Muffle', ip: true, what: 'That you loaded the page, before any wallet data exists' },
  { who: 'A block explorer, if you open a link', ip: true, what: 'The transaction or address you open' },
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

// A split-flap verdict; c is its column, so a row's verdicts turn one after another.
const Flap = ({ c, children }: { c: number; children: ReactNode }) => (
  <span className="flap" style={{ '--c': c } as CSSProperties}>
    {children}
  </span>
);

// The moving ground of a section; see backdrop.ts. It has to be a direct child of the section it fills.
function Backdrop() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => mountBackdrop(canvas.current!), []);
  return <canvas ref={canvas} className="backdrop" aria-hidden="true" />;
}

const NETWORK: Record<string, string> = { 'bsc-testnet': 'BSC testnet', 'opbnb-testnet': 'opBNB testnet', bsc: 'BSC mainnet', ethereum: 'Ethereum' };
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const refusedHosts = [...new Set(agent.refused.map((r) => r.host))];

const BYPASS_TAG = { PASS: ['pass', 'No bypass'], FAIL: ['fail', 'Bypass found'], UNSUPPORTED: ['na', 'Not checked'] } as const;
const BYPASS_TAG_TEXT: Record<string, string> = { PASS: 'No bypass', FAIL: 'Bypass found', UNSUPPORTED: 'Not checked' };
const pageOrigins = netlog.origins.filter((o) => !o.kind.startsWith("Chrome's own"));
const chromeOrigins = netlog.origins.length - pageOrigins.length;

const mixnetFlows = FLOWS.filter((f) => f.route === 'mixnet').length;
const added = scores.flatMap((s) => (s.added === null ? [] : [s.added]));
const runs = scores[0]?.runs ?? 0;
const PARTS = [
  { title: 'Outbound flows', verdict: `${mixnetFlows} through the mixnet, ${FLOWS.length - mixnetFlows} direct, each with its reason`, here: '#routes', anchor: '#1-outbound-flows' },
  {
    title: 'Source IP',
    verdict: `Servers saw ${report.sourceIp.mixnet}${report.sourceIp.exitNode ? `, Nym node ${report.sourceIp.exitNode.nodeId}` : ''}, not the machine that sent it`,
    here: '#sees',
    anchor: '#2-source-ip-seen-by-an-echo-service',
  },
  {
    title: 'Bypass',
    verdict: `${report.bypass.result === 'PASS' ? 'No bypass' : BYPASS_TAG_TEXT[report.bypass.result]}. The Node lock let ${leakNode.withLock.filter((r) => r.reached).length} of ${leakNode.withLock.length} paths out, ${leakNode.control.filter((r) => r.reached).length} of ${leakNode.control.length} with it off`,
    here: '#leak',
    anchor: '#3-bypass-check',
  },
  {
    title: 'Latency',
    verdict: added.length ? `+${seconds(Math.min(...added))} to +${seconds(Math.max(...added))} per call, median of ${runs} runs` : 'Not measured',
    here: '#scores',
    anchor: `#4-latency-median-and-p95-of-${runs}-runs`,
  },
];

export function Landing() {
  // The browser looks for the #section before React has drawn it, so go there once it exists and the fonts have settled.
  useEffect(() => {
    const id = location.hash.slice(1);
    if (id) void document.fonts.ready.then(() => document.getElementById(id)?.scrollIntoView({ behavior: 'instant' }));
  }, []);

  // A card under a fine pointer stands a few pixels off the page and shows its side: always some of the bottom, and the
  // left or right one, whichever is away from the pointer. It never turns. Nothing on touch or with reduced motion.
  useEffect(() => {
    if (!fine()) return;
    const offs = [...document.querySelectorAll<HTMLElement>('.proof-face, .two-col > .code')].map((el) => {
      const move = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        // Whole canvas pixels of 2px, so the side is cut in steps like everything else here.
        const x = Math.round((0.5 - (e.clientX - r.left) / r.width) * 6);
        const y = 3 - Math.round(((e.clientY - r.top) / r.height) * 2);
        el.style.transform = `translate(${-x}px, ${-y * 2}px)`;
        el.style.boxShadow = [1, 2, 3].map((n) => `${Math.round((x * n) / 3) * 2}px ${Math.round((y * n) / 3) * 2}px 0 var(--rail)`).join(', ');
      };
      const leave = () => (el.style.transform = el.style.boxShadow = '');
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
            <nav className="topnav small" aria-label="Records">
              <a href={`${REPO}/evidence/routing-report.md`} target="_blank" rel="noreferrer">
                Routing report
              </a>
              <a href="https://github.com/KingClaszzz/muffle" target="_blank" rel="noreferrer">
                Source
              </a>
            </nav>
            <div className="score">
              <div className="score-cell">
                <span>Exit in our test run</span>
                {report.sourceIp.exitNode ? (
                  <a className="score-value exit" href={nymNode(report.sourceIp.exitNode.nodeId)} target="_blank" rel="noreferrer">
                    {report.sourceIp.mixnet} {report.sourceIp.exitCountry}
                  </a>
                ) : (
                  <span className="score-value exit">
                    {report.sourceIp.mixnet} {report.sourceIp.exitCountry}
                  </span>
                )}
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
            <p className="hero-sub">Your wallet's servers see a Nym exit, never your IP.</p>
            <div className="hero-actions">
              <a className="btn btn-primary mag" href="/wallet">
                Open the testnet wallet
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
          Replay of {replay.length} requests from{' '}
          <a href={`${REPO}/evidence/routing-report.md`} target="_blank" rel="noreferrer">
            our test run
          </a>{' '}
          on {runDate}, at their real speed.
        </div>
      </header>

      <main className="wrap">
        <section className="section moving" id="report" aria-labelledby="report-h">
          <Backdrop />
          <div className="section-head">
            <h2 id="report-h">The routing report, in four parts</h2>
            <p>
              Written by <span className="mono">muffle report</span> on {runDate}, from the same code the wallet runs.{' '}
              <a href={`${REPO}/evidence/routing-report.md`} target="_blank" rel="noreferrer">
                Read the whole report
              </a>
              .
            </p>
          </div>
          <ol className="parts">
            {PARTS.map((p, i) => (
              <li key={p.title}>
                <span className="small muted">
                  {i + 1}. {p.title}
                </span>
                <strong className="part-verdict">{p.verdict}</strong>
                <span className="small">
                  <a href={p.here}>On this page</a>,{' '}
                  <a href={`${REPO}/evidence/routing-report.md${p.anchor}`} target="_blank" rel="noreferrer">
                    in the report
                  </a>
                </span>
              </li>
            ))}
          </ol>
        </section>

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
                    {f.hosts.map((h) =>
                      f.about ? (
                        <a key={h} className="host" href={f.about} target="_blank" rel="noreferrer">
                          {h}
                        </a>
                      ) : (
                        <span key={h} className="host">
                          {h}
                        </span>
                      ),
                    )}
                  </td>
                  <td>
                    <span className={`route ${f.route === 'mixnet' ? 'mixnet' : 'direct'}`}>{f.route === 'mixnet' ? 'Mixnet' : 'Direct'}</span>
                  </td>
                  <td className="muted">
                    {code(f.why ?? f.carries)}
                    {f.id === 'bsc-mainnet-send' &&
                      (mainnetProof ? (
                        <>
                          {' '}
                          Sent:{' '}
                          <a className="mono" href={mainnetProof.url} target="_blank" rel="noreferrer">
                            {short(mainnetProof.hash)}
                          </a>
                        </>
                      ) : (
                        ' Not sent yet.'
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="section" id="sees" aria-labelledby="sees-h">
          <div className="two-col">
            <div className="section-head">
              <h2 id="sees-h">Who sees your IP</h2>
              <p>
                BNB Chain's privacy whitepaper says RPC providers "may observe IP addresses and request timing". With Muffle, the RPCs see a Nym exit
                instead. The parties that still see your IP never see your wallet traffic, unless you open an explorer link yourself.
              </p>
              <p className="small">
                <a href="https://bnbchain.ghost.io/content/files/2026/12/1207_BNB_Chain_Privacy_Whitepaper.pdf" target="_blank" rel="noreferrer">
                  BNB Chain Privacy Whitepaper
                </a>
, section 11.2.
              </p>
            </div>
            <table className="board">
              <thead>
                <tr>
                  <th>Who</th>
                  <th>Your IP</th>
                  <th>What they see</th>
                </tr>
              </thead>
              <tbody>
                {SEES.map((s) => (
                  <tr key={s.who}>
                    <td>{s.who}</td>
                    <td className={s.ip ? 'na' : 'pass'}>
                      <Flap c={0}>{s.ip ? 'Yes' : 'No'}</Flap>
                    </td>
                    <td className="muted">{s.what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="section moving" id="exits" aria-labelledby="exits-h">
          <Backdrop />
          <div className="two-col">
            <div className="section-head">
              <h2 id="exits-h">Every transaction gets its own exit</h2>
              <p>
                If your balance checks and your transactions left from one address, that address would tie them together. So Muffle opens a second tunnel for each
                broadcast, with a new Nym identity, checks that it comes out somewhere else, uses it once and closes it.
              </p>
              <p className="small">
                It hides which reads belong to a transaction, not who signed it: the sender's address is public on chain.{' '}
                <a href="https://nym.com/docs/developers/limitations" target="_blank" rel="noreferrer">
                  Why Nym advises it
                </a>
                ,{' '}
                <a href={`${REPO}/src/core/sendexit.ts`} target="_blank" rel="noreferrer">
                  the code
                </a>
                .
              </p>
            </div>
            <table className="board split">
              <thead>
                <tr>
                  <th>Transaction</th>
                  <th>Reads left from</th>
                  <th>It left from</th>
                </tr>
              </thead>
              <tbody>
                {report.exits.map((e) => {
                  const tx = report.txs.find((t) => e.what.includes(t.hash.slice(0, 10)));
                  const cell = (ip: string, node: { nodeId: number } | null) => (
                    <>
                      <span className="mono">{ip}</span>
                      <br />
                      {node && (
                        <a className="small" href={nymNode(node.nodeId)} target="_blank" rel="noreferrer">
                          Nym node {node.nodeId}
                        </a>
                      )}
                    </>
                  );
                  return (
                    <tr key={e.sendExit}>
                      <td>
                        {tx ? (
                          <>
                            {tx.chain}
                            <br />
                            <a className="mono small" href={tx.url} target="_blank" rel="noreferrer">
                              {short(tx.hash)}
                            </a>
                          </>
                        ) : (
                          'Test tunnel, nothing sent'
                        )}
                      </td>
                      <td data-label="Reads left from">{cell(e.readExit, e.readNode)}</td>
                      <td data-label="It left from">{cell(e.sendExit, e.sendNode)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="section" id="scores" aria-labelledby="scores-h">
          <div className="section-head">
            <h2 id="scores-h">High scores: what privacy costs</h2>
            <p>
              Medians and p95 of{' '}
              <a href={`${REPO}/evidence/routing-report.md#4-latency-median-and-p95-of-${scores[0]?.runs}-runs`} target="_blank" rel="noreferrer">
                {scores[0]?.runs} runs
              </a>{' '}
              on {runDate}. Setting up the tunnel took {seconds(report.setupMs)}.{' '}
              {coldRange && `The first request to each new host took ${seconds(coldRange[0])} to ${seconds(coldRange[1])}; after that, about a second.`} Each broadcast was timed once, signing included.
            </p>
          </div>
          <table className="board scores">
            <thead>
              <tr>
                <th>Call</th>
                <th className="r">Through Nym</th>
                <th className="r">Nym p95</th>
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
                    <span className="score-num c-green flap" style={{ '--c': 0 } as CSSProperties}>{seconds(s.nym)}</span>
                  </td>
                  <td className="r" data-label="Nym p95">
                    <span className="score-num c-green flap" style={{ '--c': 1 } as CSSProperties}>{seconds(s.nymP95)}</span>
                  </td>
                  <td className="r" data-label="Direct">
                    {s.direct === null ? (
                      <span className="small muted">not timed</span>
                    ) : (
                      <span className="score-num c-yellow flap" style={{ '--c': 2 } as CSSProperties}>
                        {seconds(s.direct)}
                      </span>
                    )}
                  </td>
                  <td className="r" data-label="Added">
                    {s.added !== null && (
                      <span className="score-num flap" style={{ '--c': 3 } as CSSProperties}>
                        +{seconds(s.added)}
                      </span>
                    )}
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
                without the guard. In the control run Chrome ignores the CSP, and{' '}
                {control.controlWithoutCsp.filter((r) => r.reachedHost).length} of {control.controlWithoutCsp.length} paths reach the RPC: the leaks are real.
              </p>
              <p>
                <strong className="c-green">
                  With the CSP: {leak.results.filter((r) => r.csp === 'blocked').length} of {leak.results.length} blocked.
                </strong>{' '}
                Without it: {control.controlWithoutCsp.filter((r) => r.reachedHost).length} of {control.controlWithoutCsp.length} reached the RPC.
              </p>
              <p className="small">
                {leak.browser}, against the production build, {runDate}:{' '}
                <a href={`${REPO}/evidence/leak-test-browser.json`} target="_blank" rel="noreferrer">
                  results
                </a>
                ,{' '}
                <a href={`${REPO}/evidence/leak-control-browser.json`} target="_blank" rel="noreferrer">
                  control run
                </a>
                ,{' '}
                <a href={`${REPO}/src/web/leaktest.ts`} target="_blank" rel="noreferrer">
                  test code
                </a>
                . <a href="/wallet">The wallet</a> runs the same test on your browser.
              </p>
            </div>
            <table className="board split">
              <thead>
                <tr>
                  <th>Path</th>
                  <th>Guard</th>
                  <th>CSP</th>
                  <th>CSP off (control)</th>
                </tr>
              </thead>
              <tbody>
                {leak.results.map((r) => {
                  const c = control.controlWithoutCsp.find((x) => x.path === r.path);
                  return (
                    <tr key={r.path}>
                      <td>{r.path}</td>
                      <td className={r.guard === 'blocked' ? 'pass' : 'na'} data-label="Guard">
                        <Flap c={0}>{r.guard === 'blocked' ? 'Blocked' : 'Not covered'}</Flap>
                      </td>
                      <td className={r.csp === 'blocked' ? 'pass' : 'fail'} data-label="CSP">
                        <Flap c={1}>{r.csp === 'blocked' ? 'Blocked' : r.csp}</Flap>
                      </td>
                      <td className={c?.reachedHost ? 'na' : 'fail'} data-label="CSP off (control)">
                        <Flap c={2}>{c?.reachedHost ? `Reached, ${c.httpStatus[0]}` : 'Not seen'}</Flap>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="two-col sub">
            <div className="section-head">
              <h3>And six ways out of a Node process</h3>
              <p>
                <span className="mono">muffle rpc</span>, <span className="mono">muffle mcp</span> and the CLI run in Node, where no CSP exists. Once the tunnel is up, a
                socket lock refuses every UDP send, and a connection to anything but nym-api and Nym's entry gateways. The control run turns the lock off.
              </p>
              <p>
                <strong className="c-green">
                  Lock on: {leakNode.withLock.filter((r) => !r.reached).length} of {leakNode.withLock.length} blocked.
                </strong>{' '}
                Lock off: {leakNode.control.filter((r) => r.reached).length} of {leakNode.control.length} reached.
              </p>
              <p className="small">
                {leakNode.runtime.replace(/ \(.*/, '')}, {day(leakNode.at)}:{' '}
                <a href={`${REPO}/evidence/leak-test-node.json`} target="_blank" rel="noreferrer">
                  results
                </a>
                ,{' '}
                <a href={`${REPO}/src/cli/leaknode.ts`} target="_blank" rel="noreferrer">
                  test code
                </a>
                ,{' '}
                <a href={`${REPO}/src/cli/bypass.ts`} target="_blank" rel="noreferrer">
                  the lock
                </a>
                .
              </p>
            </div>
            <table className="board split">
              <thead>
                <tr>
                  <th>Path</th>
                  <th>Lock on</th>
                  <th>Lock off (control)</th>
                </tr>
              </thead>
              <tbody>
                {leakNode.withLock.map((r) => {
                  const c = leakNode.control.find((x) => x.path === r.path);
                  return (
                    <tr key={r.path}>
                      <td>{r.path}</td>
                      <td className={r.reached ? 'fail' : 'pass'} data-label="Lock on">
                        <Flap c={0}>{r.reached ? 'Reached' : 'Blocked'}</Flap>
                      </td>
                      <td className={c?.reached ? 'na' : 'fail'} data-label="Lock off (control)">
                        <Flap c={1}>{c?.reached ? `Reached, ${c.detail}` : 'Not reached'}</Flap>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {box && (
          <section className="section moving" id="box" aria-labelledby="box-h">
            <Backdrop />
            <div className="two-col">
              <div className="section-head">
                <h2 id="box-h">Then we took away every other way out</h2>
                <p>
                  A lock inside a program can only hold that program. So GitHub Actions also runs Muffle in a network box that can reach nym-api and Nym's{' '}
                  {box.allowed.gatewayAddresses} entry gateway addresses, and nothing else. DNS is closed too. The report and the agent check still finish.
                </p>
                <p>
                  <strong className="c-green">
                    {box.left.reduce((n, d) => n + d.packets, 0).toLocaleString('en')} packets left the box, {box.left.filter((d) => !d.name).reduce((n, d) => n + d.packets, 0)} to a host
                    that is not Nym's.
                  </strong>
                </p>
                <p className="small">
                  {day(box.at)}:{' '}
                  <a href={`${REPO}/evidence/box-report.md`} target="_blank" rel="noreferrer">
                    box report
                  </a>
                  ,{' '}
                  <a href={`${REPO}/scripts/box.py`} target="_blank" rel="noreferrer">
                    the box
                  </a>
                  .
                </p>
              </div>
              <table className="board split">
                <thead>
                  <tr>
                    <th>Direct path to the RPC or DNS</th>
                    <th>In the box</th>
                    <th>No filter (control)</th>
                  </tr>
                </thead>
                <tbody>
                  {box.probes.map((p) => (
                    <tr key={p.path}>
                      <td>{p.path}</td>
                      <td className={p.box ? 'fail' : 'pass'} data-label="In the box">
                        <Flap c={0}>{p.box ? 'Got out' : 'Refused'}</Flap>
                      </td>
                      <td className={p.control ? 'na' : 'fail'} data-label="No filter (control)">
                        <Flap c={1}>{p.control ? 'Got out' : 'No answer'}</Flap>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section className="section" id="evidence" aria-labelledby="evidence-h">
          <div className="section-head">
            <h2 id="evidence-h">Three records you can check</h2>
            <p>The code every request passes through, and two records Muffle's code does not write: Chrome's network log and the socket events Node itself reports.</p>
          </div>
          <div className="proof-grid">
            <figure className="proof rise">
              <div className="proof-face">
                <figcaption className="proof-head">
                  <a className="mono" href={`${REPO}/src/core/net.ts#L${door[0].n}-L${door[door.length - 1].n}`} target="_blank" rel="noreferrer">
                    src/core/net.ts
                  </a>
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
                    <a href={`${REPO}/evidence/browser-netlog.json`} target="_blank" rel="noreferrer">
                      Chrome's network log
                    </a>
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
                    gateway connection, so its hosts never appear. A Nym node can serve as entry and exit, so an entry's name may say exit. Chrome also called {chromeOrigins} Google origins of its own.
                  </p>
                </div>
              </figure>
              <figure className="proof rise">
                <div className="proof-face">
                  <figcaption className="proof-head">
                    <a href={`${REPO}/evidence/routing-report.md#3-bypass-check`} target="_blank" rel="noreferrer">
                      Socket events, {report.runtime.replace(/ \(.*/, '')}
                    </a>
                    <span className={`verdict ${BYPASS_TAG[report.bypass.result as keyof typeof BYPASS_TAG][0]}`}>
                      {BYPASS_TAG[report.bypass.result as keyof typeof BYPASS_TAG][1]}
                    </span>
                  </figcaption>
                  {(['run', 'baseline'] as const).map((g) => {
                    const rows = (report.bypass.rows as BypassRow[]).filter((r) => (r.phase === 'baseline') === (g === 'baseline'));
                    return (
                      rows.length > 0 && (
                        <Fragment key={g}>
                          <span className="small muted">
                            {g === 'run' ? 'The tunnel and the app' : 'Then the same calls made direct on purpose, to show the watch sees them'}
                          </span>
                          <ul className="origins">
                            {rows.map((r) => (
                              <li key={r.phase + r.host}>
                                <span className="mono host">{r.host}</span>
                                <span className="small muted">
                                  {r.phase === 'setup' ? 'tunnel setup' : r.phase === 'app' ? 'while the app ran' : 'direct'}, {r.connections}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </Fragment>
                      )
                    );
                  })}
                  <p className="small muted">
                    <span className="mono">muffle report</span> listens to Node's <a className="mono" href="https://nodejs.org/api/diagnostics_channel.html#event-netclientsocket" target="_blank" rel="noreferrer">
                      net.client.socket
                    </a>{' '}
                    and{' '}
                    <a className="mono" href="https://nodejs.org/api/diagnostics_channel.html#event-udpsocket" target="_blank" rel="noreferrer">
                      udp.socket
                    </a>{' '}
                    channels before the tunnel starts. A new host while the app runs would be a bypass.
                    {report.sourceIp.exitNode && (
                      <>
                        {' '}
                        The exit, <span className="mono">{report.sourceIp.mixnet}</span>, is{' '}
                        <a href={nymNode(report.sourceIp.exitNode.nodeId)} target="_blank" rel="noreferrer">
                          Nym node {report.sourceIp.exitNode.nodeId}
                        </a>{' '}
                        in nym-api.
                      </>
                    )}
                  </p>
                </div>
              </figure>
            </div>
          </div>
        </section>

        <section className="section moving" id="rpc" aria-labelledby="rpc-h">
          <Backdrop />
          <div className="two-col">
            <div className="section-head">
              <h2 id="rpc-h">Lend the routing to any wallet</h2>
              <p>
                <a className="mono" href={`${REPO}/src/cli/rpc.ts`} target="_blank" rel="noreferrer">
                  muffle rpc
                </a>{' '}
                opens a JSON-RPC port on your own machine. Point MetaMask, Rabby, Foundry or an agent at it, and its reads and
                transactions cross the mixnet too.
              </p>
            </div>
            <pre className="code">
              <span className="c-muted">$ </span>npm run muffle -- rpc --chain bsc{'\n'}
              JSON-RPC for BSC testnet (chain id 97) at http://127.0.0.1:8545{'\n'}
              Every call goes through the mixnet, and every broadcast leaves from an exit of its own.
            </pre>
          </div>
        </section>

        <section className="section" id="agent" aria-labelledby="agent-h">
          <div className="two-col">
            <div className="section-head">
              <h2 id="agent-h">BNB Chain's own MCP server, through Nym</h2>
              <p>
                <a className="mono" href={`${REPO}/src/cli/agent.ts`} target="_blank" rel="noreferrer">
                  muffle mcp
                </a>{' '}
                runs{' '}
                <a className="mono" href="https://github.com/bnb-chain/bnbchain-mcp" target="_blank" rel="noreferrer">
                  @bnb-chain/mcp
                </a>{' '}
                unchanged, inside Muffle's process. An agent in Claude, Cursor or any MCP client gets its {agent.tools} tools, and every call they make crosses the mixnet:
                reads to the read RPCs, transactions to the broadcast RPCs. A host outside the flow table is refused, never sent direct.
              </p>
              <p>
                It also gave itself an identity: ERC-8004 agent{' '}
                <a href={identity.url} target="_blank" rel="noreferrer">
                  {identity.agentId}
                </a>{' '}
                on BSC testnet, registered by one of those tools through the mixnet.
              </p>
              <p className="small">
                {day(agent.at)}: tunnel up in {agent.tunnelMs ? seconds(agent.tunnelMs) : 'unknown time'}, and the first call waited for it. Exit{' '}
                <span className="mono">{agent.exit.ip}</span>
                {agent.exit.node && (
                  <>
                    ,{' '}
                    <a href={nymNode(agent.exit.node)} target="_blank" rel="noreferrer">
                      Nym node {agent.exit.node}
                    </a>
                  </>
                )}
                . Bypass check: {BYPASS_TAG_TEXT[agent.bypass.result] ?? agent.bypass.result}.{' '}
                <a href={`${REPO}/evidence/agent-report.md`} target="_blank" rel="noreferrer">
                  Agent report
                </a>
                .
              </p>
            </div>
            <table className="board split">
              <thead>
                <tr>
                  <th>Tool the agent called</th>
                  <th>Network</th>
                  <th>Result</th>
                  <th className="r">Time</th>
                </tr>
              </thead>
              <tbody>
                {agent.calls.map((c, i) => {
                  const refused = !c.ok && refusedHosts.some((h) => c.result.includes(h));
                  return (
                    <tr key={i}>
                      <td className="mono">{c.tool}</td>
                      <td data-label="Network">{c.network ? (NETWORK[c.network] ?? c.network) : ''}</td>
                      <td className={c.ok || refused ? 'pass' : 'fail'} data-label="Result">
                        <Flap c={0}>{c.tool === 'transfer_native_token' && c.ok ? 'Preview, nothing sent' : c.ok ? 'Through Nym' : refused ? 'Refused, not sent' : 'Failed'}</Flap>
                      </td>
                      <td className="r" data-label="Time">
                        <span className="score-num">{seconds(c.ms)}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="section" id="onchain" aria-labelledby="onchain-h">
          <div className="section-head">
            <h2 id="onchain-h">Sent through the mixnet</h2>
            <p>Real transactions, each signed on our machine and broadcast through the mixnet: {mainnetProof ? 'one on BSC mainnet, the rest on testnet' : 'all on testnet'}, and the token contract they deployed.</p>
          </div>
          <ul className="tx-list">
            {mainnetProof && (
              <li>
                <span>
                  Zero-value transfer to itself from <span className="mono">muffle mainnet-proof</span>
                  <span className="muted small">, BSC mainnet</span>
                </span>
                <a className="mono" href={mainnetProof.url} target="_blank" rel="noreferrer">
                  {short(mainnetProof.hash)}
                </a>
              </li>
            )}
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
            {(['bsc', 'opbnb'] as const).map((c) => (
              <li key={c}>
                <span>
                  Muffle Test Token contract
                  <span className="muted small">, {CHAINS[c].name}</span>
                </span>
                <a className="mono" href={`${CHAINS[c].explorer}/address/${MTT[c].address}`} target="_blank" rel="noreferrer">
                  {short(MTT[c].address)}
                </a>
              </li>
            ))}
          </ul>
          <p className="small muted">Explorer links open directly, outside the mixnet: the explorer sees your IP and the transaction you open.</p>
        </section>

        <section className="close moving" aria-labelledby="close-h">
          <Backdrop />
          <h2 id="close-h">Press start</h2>
          <p className="muted">A new testnet wallet, made and encrypted on this device. No server, no account, no analytics.</p>
          <a className="btn btn-primary mag" href="/wallet">
            Open the testnet wallet
          </a>
        </section>

        <footer className="footer">
          <span>Muffle, a BNB Chain testnet wallet built for the BNB Chain Privacy Hackathon, Nym track.</span>
          <nav aria-label="Elsewhere">
            <a href={`${REPO}/docs/WHITEPAPER.md`} target="_blank" rel="noreferrer">
              Whitepaper
            </a>
            <a href={`${REPO}/evidence/routing-report.md`} target="_blank" rel="noreferrer">
              Routing report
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
