import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk/base';
import { addressCode } from '../src/core/address-code';
import { USDC } from '../src/core/network';

describe('address code', () => {
  it('returns a deterministic four-digit code', () => {
    const recipient = Keypair.random().publicKey();
    expect(addressCode(recipient)).toMatch(/^\d{4}$/);
    expect(addressCode(recipient)).toBe(addressCode(recipient));
  });

  it('matches an independent SHA-256 calculation for the all-zero Stellar account key', () => {
    const recipient = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
    const digest = createHash('sha256').update(new Uint8Array(32)).digest();
    const value = new DataView(digest.buffer, digest.byteOffset, digest.byteLength).getUint16(0, false);
    const expected = String(value % 10_000).padStart(4, '0');
    expect(expected).toBe('6216');
    expect(addressCode(recipient)).toBe(expected);
  });

  it('rejects an invalid address and a contract address', () => {
    expect(() => addressCode('not-an-address')).toThrow(/address|public key/i);
    expect(() => addressCode(USDC.sac)).toThrow(/address|public key/i);
  });
});
