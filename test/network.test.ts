import { describe, expect, it } from 'vitest';
import { Asset, Networks, StrKey } from '@stellar/stellar-sdk/base';
import { ACCOUNT_OPENING_STROOPS, TESTNET, USDC, XLM_SAC, fromStroops, toStroops } from '../src/core/network';

describe('network constants', () => {
  it('is the testnet passphrase', () => {
    expect(TESTNET.networkPassphrase).toBe(Networks.TESTNET);
  });

  it('SAC addresses derive from the assets on testnet', () => {
    expect(new Asset(USDC.code, USDC.issuer).contractId(Networks.TESTNET)).toBe(USDC.sac);
    expect(Asset.native().contractId(Networks.TESTNET)).toBe(XLM_SAC);
    expect(StrKey.isValidContract(USDC.sac)).toBe(true);
  });

  it('account opening is 1.6 XLM', () => {
    expect(fromStroops(ACCOUNT_OPENING_STROOPS)).toBe('1.6000000');
  });

  it('amount conversion is exact', () => {
    expect(toStroops('1.23')).toBe(12_300_000n);
    expect(toStroops('5')).toBe(50_000_000n);
    expect(toStroops('0.0000001')).toBe(1n);
    expect(fromStroops(12_300_000n)).toBe('1.2300000');
    expect(() => toStroops('1.23456789')).toThrow();
    expect(() => toStroops('-1')).toThrow();
  });
});
