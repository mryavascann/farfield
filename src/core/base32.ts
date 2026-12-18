const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Encode bytes as uppercase, unpadded RFC 4648 base32. */
export function base32Encode(bytes: Uint8Array): string {
  let text = '';
  let pending = 0;
  let bits = 0;

  for (const byte of bytes) {
    pending = (pending << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      text += ALPHABET[(pending >> bits) & 31];
    }
    pending &= (1 << bits) - 1;
  }
  if (bits > 0) text += ALPHABET[pending << (5 - bits)];
  return text;
}

/** Decode unpadded RFC 4648 base32, accepting either ASCII letter case. */
export function base32Decode(text: string): Uint8Array {
  if (/[^A-Za-z2-7]/.test(text)) throw new Error('Invalid base32 character');

  const bytes = new Uint8Array(Math.floor(text.length * 5 / 8));
  let pending = 0;
  let bits = 0;
  let offset = 0;

  for (const character of text.toUpperCase()) {
    pending = (pending << 5) | ALPHABET.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[offset++] = pending >> bits;
      pending &= (1 << bits) - 1;
    }
  }
  if (bits >= 5 || pending !== 0) throw new Error('Invalid base32 trailing bits');
  return bytes;
}
