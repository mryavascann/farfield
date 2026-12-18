import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

/** Derive the on-chain claim ID from a program salt and a beneficiary reference. */
export function claimId(programSalt: string, beneficiaryRef: string): Uint8Array {
  if (programSalt.length === 0) throw new Error('Program salt must not be empty');
  if (beneficiaryRef.length === 0) throw new Error('Beneficiary reference must not be empty');
  return sha256(utf8ToBytes(programSalt + '\x1f' + beneficiaryRef));
}
