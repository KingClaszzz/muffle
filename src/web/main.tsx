import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { installGuard } from './guard';
import { Landing } from './Landing';
import './styles.css';

// First thing on every page: wrap the network APIs so no code path can reach a routed host directly.
installGuard();

const Wallet = lazy(() => import('./Wallet'));
const path = location.pathname.replace(/\/+$/, '');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {path === '/wallet' ? (
      <Suspense fallback={<p className="boot">Loading the wallet</p>}>
        <Wallet />
      </Suspense>
    ) : (
      <Landing />
    )}
  </StrictMode>,
);
