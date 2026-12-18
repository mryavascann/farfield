import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode } from '../src/core/base32';

describe('RFC 4648 base32 without padding', () => {
  it.each([
    ['', ''],
    ['f', 'MY'],
    ['fo', 'MZXQ'],
    ['foo', 'MZXW6'],
    ['foob', 'MZXW6YQ'],
    ['fooba', 'MZXW6YTB'],
    ['foobar', 'MZXW6YTBOI'],
  ])('encodes and decodes "%s"', (plain, encoded) => {
    const bytes = new TextEncoder().encode(plain);
    expect(base32Encode(bytes)).toBe(encoded);
    expect(base32Decode(encoded)).toEqual(bytes);
    expect(base32Decode(encoded.toLowerCase())).toEqual(bytes);
  });

  it.each(['M0', 'M=', 'M Y', 'M\n', 'M!', 'ſA', 'ß'])('rejects invalid characters in "%s"', (invalid) => {
    expect(() => base32Decode(invalid)).toThrow(/character/i);
  });

  it.each(['A', 'AAA', 'AAAAAA', 'MZ'])('rejects incomplete or noncanonical data in "%s"', (invalid) => {
    expect(() => base32Decode(invalid)).toThrow(/base32/i);
  });
});
