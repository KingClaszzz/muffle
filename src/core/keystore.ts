// Private keys are encrypted on the device with a key derived from the user's password. They are never sent anywhere.

import type { Hex } from 'viem';

export type Sealed = { v: 1; salt: string; iv: string; data: string; iterations: number };

const ITERATIONS = 600_000; // OWASP 2023 guidance for PBKDF2-SHA256

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function seal(secret: Hex, password: string): Promise<Sealed> {
  if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(password, salt, ITERATIONS);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, new TextEncoder().encode(secret)));
  return { v: 1, salt: b64(salt), iv: b64(iv), data: b64(data), iterations: ITERATIONS };
}

export async function unseal(s: Sealed, password: string): Promise<Hex> {
  let key: CryptoKey, iv: Uint8Array, data: Uint8Array;
  try {
    [iv, data] = [unb64(s.iv), unb64(s.data)];
    key = await derive(password, unb64(s.salt), s.iterations);
  } catch {
    throw new Error('The wallet saved in this browser is damaged. Remove it, then import your private key again.');
  }
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, data as BufferSource);
    return new TextDecoder().decode(plain) as Hex;
  } catch {
    throw new Error('Wrong password.');
  }
}
