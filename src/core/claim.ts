import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export function hasControlCharacters(value: string): boolean {
  return CONTROL_CHARACTERS.test(value);
}

/**
 * Derive the on-chain claim ID from a program salt and a beneficiary reference.
 * The two parts are joined with U+001F, so neither part may contain a control
 * character: otherwise ("a\x1f", "b") and ("a", "\x1fb") would hash the same.
 */
export function claimId(programSalt: string, beneficiaryRef: string): Uint8Array {
  if (programSalt.length === 0) throw new Error('Program salt must not be empty');
  if (beneficiaryRef.length === 0) throw new Error('Beneficiary reference must not be empty');
  if (hasControlCharacters(programSalt) || hasControlCharacters(beneficiaryRef)) {
    throw new Error('Program salt and beneficiary reference must not contain control characters');
  }
  return sha256(utf8ToBytes(programSalt + '\x1f' + beneficiaryRef));
}
