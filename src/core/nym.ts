// One Nym client: a WASM instance that can hold one tunnel, once. Muffle needs a second tunnel for each broadcast, so
// that the transaction leaves from another exit than the reads. A module loaded under a URL with a new fragment is a new
// instance with its own state, in Node and in browsers alike, and the browser serves it from cache.

import * as mix from '@nymproject/mix-fetch';
import type { MixFetch } from './net';

export type Client = Pick<typeof mix, 'setupMixTunnel' | 'disconnectMixTunnel' | 'getTunnelState'> & { mixFetch: MixFetch };

export const { setupMixTunnel, disconnectMixTunnel, getTunnelState } = mix;
export const mixFetch = mix.mixFetch as unknown as MixFetch;

let n = 0;

export async function newClient(): Promise<Client> {
  n++;
  // The bundler puts the Nym client in this module's own file, so loading that file again gives a second client.
  if (typeof window !== 'undefined') return (await import(/* @vite-ignore */ `${import.meta.url}#${n}`)) as Client;

  // Node loads the client from node_modules, so load that file again instead.
  const m = (await import(/* @vite-ignore */ `${import.meta.resolve('@nymproject/mix-tunnel')}#${n}`)) as typeof import('@nymproject/mix-tunnel');
  return {
    setupMixTunnel: m.setupMixTunnel,
    disconnectMixTunnel: m.disconnectMixTunnel,
    getTunnelState: m.getTunnelState,
    // Muffle only sends string bodies and plain header objects, which this client takes as they are.
    async mixFetch(url, init) {
      const r = await (await m.getMixTunnel()).mixFetch(url, { method: init?.method ?? 'GET', headers: init?.headers ?? {}, body: init?.body });
      return new Response(r.body as Uint8Array<ArrayBuffer>, { status: r.status, statusText: r.statusText, headers: r.headers });
    },
  };
}
