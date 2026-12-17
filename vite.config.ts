import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { CSP } from './src/core/csp';

export default defineConfig({
  plugins: [react()],
  build: { target: 'es2022', sourcemap: false },
  // The dev server injects inline scripts for hot reload, so CSP is enforced on `vite preview` and `muffle serve`, not `vite dev`.
  preview: { headers: { 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer' } },
});
