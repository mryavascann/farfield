import { sha256 } from '@noble/hashes/sha2.js';
import { StrKey } from '@stellar/stellar-sdk/base';

/** Compute a four-digit comparison code for a Stellar account address. */
export function addressCode(recipient: string): string {
  if (!StrKey.isValidEd25519PublicKey(recipient)) throw new Error('Recipient must be a G... address');
  const digest = sha256(StrKey.decodeEd25519PublicKey(recipient));
  const firstTwoBytes = new DataView(digest.buffer, digest.byteOffset, digest.byteLength).getUint16(0, false);
  return String(firstTwoBytes % 10_000).padStart(4, '0');
}
