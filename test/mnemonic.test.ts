import { describe, expect, it } from 'vitest';
import { bytesToHex } from '@noble/hashes/utils.js';
import vectors from './fixtures/sep5-vectors.json';
import {
  derivePath,
  generateMnemonic,
  isValidMnemonic,
  keypairFromMnemonic,
  mnemonicToSeed,
  stellarPath,
} from '../src/core/mnemonic';

describe('SEP-0005 official test vectors', () => {
  it('fixture holds all five published cases', () => {
    expect(vectors.vectors).toHaveLength(5);
  });

  for (const v of vectors.vectors) {
    describe(v.name, () => {
      const seed = mnemonicToSeed(v.mnemonic, v.passphrase);

      it('BIP-39 seed', () => {
        expect(bytesToHex(seed)).toBe(v.bip39Seed);
      });

      it("m/44'/148' key", () => {
        expect(bytesToHex(derivePath(seed, "m/44'/148'"))).toBe(v.m44_148Key);
      });

      it('accounts 0..9', () => {
        v.accounts.forEach((acc, i) => {
          expect(acc.path).toBe(stellarPath(i));
          expect(keypairFromMnemonic(v.mnemonic, i, v.passphrase).publicKey()).toBe(acc.publicKey);
        });
      });
    });
  }
});

describe('generateMnemonic', () => {
  it('produces 12 valid, distinct words lists', () => {
    const a = generateMnemonic();
    const b = generateMnemonic();
    expect(a.split(' ')).toHaveLength(12);
    expect(isValidMnemonic(a)).toBe(true);
    expect(a).not.toBe(b);
    expect(keypairFromMnemonic(a).publicKey()).toMatch(/^G[A-Z2-7]{55}$/);
  });

  it('tolerates spacing and case', () => {
    const m = generateMnemonic();
    const messy = `  ${m.toUpperCase().split(' ').join('   ')} `;
    expect(keypairFromMnemonic(messy).publicKey()).toBe(keypairFromMnemonic(m).publicKey());
  });

  it('rejects a bad checksum and non-hardened paths', () => {
    expect(() => mnemonicToSeed('abandon '.repeat(12).trim())).toThrow();
    expect(() => derivePath(new Uint8Array(64), "m/44'/148/0'")).toThrow();
  });
});
