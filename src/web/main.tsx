import { Component, lazy, StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { installGuard } from './guard';
import { Landing } from './Landing';
import './styles.css';

// First thing on every page: wrap the network APIs so no code path can reach a routed host directly.
installGuard();

// A tab left open across a deploy asks for files that are gone. Load the new page once; if that did not help, show Stopped.
addEventListener('vite:preloadError', () => {
  try {
    if (Date.now() - Number(sessionStorage.getItem('muffle.reloaded')) < 30_000) return;
    sessionStorage.setItem('muffle.reloaded', String(Date.now()));
  } catch {
    return; // without storage there is no way to tell a first reload from a loop
  }
  location.reload();
});

class Stopped extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError = (error: Error) => ({ error });
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="boot" role="alert">
        <p>This page stopped working. A wallet saved in this browser is still here.</p>
        <button className="btn btn-primary" onClick={() => location.reload()}>
          Load it again
        </button>
        <p className="small muted">Details: {this.state.error.message}</p>
      </div>
    );
  }
}

const Wallet = lazy(() => import('./Wallet'));
const path = location.pathname.replace(/\/+$/, '');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Stopped>
      {path === '/wallet' ? (
        <Suspense fallback={<p className="boot">Loading the wallet</p>}>
          <Wallet />
        </Suspense>
      ) : (
        <Landing />
      )}
    </Stopped>
  </StrictMode>,
);
