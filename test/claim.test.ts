import { describe, expect, it } from 'vitest';
import { hash } from '@stellar/stellar-sdk/base';
import { claimId } from '../src/core/claim';

describe('claim ID', () => {
  it('returns a deterministic 32-byte SHA-256 digest over the separated UTF-8 inputs', () => {
    const id = claimId('winter-支援', 'ref-ç-42');
    expect(id).toHaveLength(32);
    expect(id).toEqual(claimId('winter-支援', 'ref-ç-42'));
    expect(id).toEqual(hash('winter-支援\x1fref-ç-42'));
  });

  it('changes with the program salt or beneficiary reference', () => {
    expect(claimId('program-a', '42')).not.toEqual(claimId('program-b', '42'));
    expect(claimId('program-a', '42')).not.toEqual(claimId('program-a', '43'));
  });

  it('distinguishes inputs that would collide without the separator', () => {
    expect(claimId('ab', 'c')).not.toEqual(claimId('a', 'bc'));
  });

  it('rejects either empty input', () => {
    expect(() => claimId('', '42')).toThrow(/salt/i);
    expect(() => claimId('program', '')).toThrow(/beneficiary/i);
  });
});
