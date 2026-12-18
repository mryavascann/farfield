import { describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk/base';
import { checkPayoutEffects, type EffectRecord } from '../src/core/effects';
import { USDC } from '../src/core/network';

const R = Keypair.random().publicKey();
const usdc = { asset_type: 'credit_alphanum4', asset_code: USDC.code, asset_issuer: USDC.issuer };
const good: EffectRecord[] = [
  { type: 'account_created', account: R, starting_balance: '1.6000000' },
  { type: 'trustline_created', account: R, ...usdc },
  { type: 'account_credited', account: R, amount: '1.2300000', ...usdc },
  { type: 'account_debited', account: Keypair.random().publicKey(), amount: '0.0100000' },
];

describe('checkPayoutEffects', () => {
  it('accepts the three expected effects', () => {
    const c = checkPayoutEffects(good, R, '1.2300000', '1.6000000');
    expect(c.problems).toEqual([]);
    expect(c.ok).toBe(true);
  });

  it('flags a wrong amount, a missing trustline and another account', () => {
    expect(checkPayoutEffects(good, R, '2.0000000').ok).toBe(false);
    expect(checkPayoutEffects(good.filter((e) => e.type !== 'trustline_created'), R, '1.2300000').problems).toEqual([
      'no USDC trustline_created effect for recipient',
    ]);
    expect(checkPayoutEffects(good, Keypair.random().publicKey(), '1.2300000').problems).toHaveLength(3);
  });

  it('ignores a credit in another asset', () => {
    const fake = good.map((e) => (e.type === 'account_credited' ? { ...e, asset_issuer: Keypair.random().publicKey() } : e));
    expect(checkPayoutEffects(fake, R, '1.2300000').ok).toBe(false);
  });
});
