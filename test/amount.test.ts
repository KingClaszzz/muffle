import { expect, it } from 'vitest';
import { amountError, type Balance } from '../src/core/wallet';

const have: Balance = { symbol: 'tBNB', address: null, raw: 10n ** 17n + 1n, decimals: 18, formatted: '0.100000000000000001' };

it('only lets through an amount that will be signed as typed and that the wallet holds', () => {
  for (const ok of ['', '0.1', '.1', '0.100000000000000001']) expect(amountError(ok, have)).toBeNull();
  for (const bad of ['0', '0.0', '-1', '1e-5', '0,001', 'abc', '0.0000000000000000001', '0.100000000000000002', '1']) expect(amountError(bad, have)).toBeTruthy();
  expect(amountError('0,001', have)).toContain('0.001');
});
