import { useEffect, useRef, useState, type ReactNode } from 'react';
import { directIp } from '../core/services';
import { Lane, type LaneOptions } from './lane';

/** A mouse is in use and motion is allowed. */
export const fine = () => matchMedia('(hover: hover) and (pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches;

export function LaneView({ className, layout, onLane }: { className?: string; layout: LaneOptions['layout']; onLane: (lane: Lane) => () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const lane = new Lane(canvas.current!, overlay.current!, { layout });
    const stop = onLane(lane);
    return () => {
      stop();
      lane.destroy();
    };
    // The lane is built once; layout and onLane are read at mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className={`lane ${className ?? ''}`} aria-hidden="true">
      <canvas ref={canvas} />
      <div ref={overlay} className="lane-overlay" />
    </div>
  );
}

type RevealState = { s: 'hidden' } | { s: 'asking' } | { s: 'loading' } | { s: 'shown'; ip: string } | { s: 'error'; error: string };

/** The user's real address stays hidden until they ask, because showing it means one direct request. */
export function Reveal({ pop, onIp, children }: { pop?: boolean; onIp?: (ip: string) => void; children?: ReactNode }) {
  const [st, set] = useState<RevealState>({ s: 'hidden' });
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (st.s !== 'asking') return;
    first.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && set({ s: 'hidden' });
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [st.s]);

  const go = async () => {
    set({ s: 'loading' });
    try {
      const ip = await directIp({ userAgreed: true });
      set({ s: 'shown', ip });
      onIp?.(ip);
    } catch {
      set({ s: 'error', error: 'The echo service did not answer. Try again.' });
    }
  };

  if (st.s === 'shown')
    return (
      <span className="score-value you" aria-live="polite">
        {st.ip}
      </span>
    );
  return (
    <span className="reveal">
      <span className="ghost-ip" aria-hidden="true">
        ???.???.???.???
      </span>
      <button className="btn btn-small" onClick={() => set({ s: 'asking' })} disabled={st.s === 'loading'} aria-expanded={st.s === 'asking'}>
        {st.s === 'loading' ? 'Asking' : 'Reveal'}
      </button>
      {st.s === 'error' && <span className="field-error">{st.error}</span>}
      {st.s === 'asking' && (
        <span className={`consent ${pop ? 'pop' : ''}`} role="dialog" aria-label="Reveal your address">
          <span>
            Reveal asks <span className="mono">api4.ipify.org</span> for your address directly, without the mixnet. That one service sees it. Nothing else is sent.
          </span>
          {children}
          <span className="consent-actions">
            <button ref={first} className="btn btn-small btn-primary" onClick={go}>
              Show my address
            </button>
            <button className="btn btn-small btn-quiet" onClick={() => set({ s: 'hidden' })}>
              Cancel
            </button>
          </span>
        </span>
      )}
    </span>
  );
}

export function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn btn-small btn-quiet"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      <span aria-live="polite">{done ? 'Copied' : label}</span>
    </button>
  );
}
