/**
 * 12-word recovery phrase and SEP-0005 key derivation.
 *
 * Runs in browsers served over plain http (insecure context), where `crypto.subtle`
 * does not exist. It therefore uses only `crypto.getRandomValues` (through @scure/bip39)
 * and pure-JS hashing from @noble/hashes. Do not import `node:crypto` here.
 */
import { generateMnemonic as bip39Generate, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { Keypair } from '@stellar/stellar-sdk/base';

const HARDENED_OFFSET = 0x80000000;
const ED25519_CURVE_KEY = new TextEncoder().encode('ed25519 seed');

/** Generate a fresh 12-word English BIP-39 phrase (128 bits of entropy). */
export function generateMnemonic(): string {
  return bip39Generate(wordlist, 128);
}

export function isValidMnemonic(mnemonic: string): boolean {
  return validateMnemonic(normalizeMnemonic(mnemonic), wordlist);
}

export function normalizeMnemonic(mnemonic: string): string {
  return mnemonic.trim().toLowerCase().split(/\s+/).join(' ');
}

/** BIP-39 seed (64 bytes) via PBKDF2-HMAC-SHA512, 2048 rounds, pure JS. */
export function mnemonicToSeed(mnemonic: string, passphrase = ''): Uint8Array {
  const phrase = normalizeMnemonic(mnemonic);
  if (!validateMnemonic(phrase, wordlist)) throw new Error('invalid mnemonic');
  return mnemonicToSeedSync(phrase, passphrase);
}

interface ExtendedKey {
  key: Uint8Array;
  chainCode: Uint8Array;
}

function masterKey(seed: Uint8Array): ExtendedKey {
  const I = hmac(sha512, ED25519_CURVE_KEY, seed);
  return { key: I.slice(0, 32), chainCode: I.slice(32) };
}

function hardenedChild(parent: ExtendedKey, index: number): ExtendedKey {
  const data = new Uint8Array(1 + 32 + 4);
  data[0] = 0x00;
  data.set(parent.key, 1);
  new DataView(data.buffer).setUint32(33, (index + HARDENED_OFFSET) >>> 0, false);
  const I = hmac(sha512, parent.chainCode, data);
  return { key: I.slice(0, 32), chainCode: I.slice(32) };
}

/**
 * SLIP-0010 ed25519 derivation. Only hardened segments exist for ed25519, so every
 * segment must end with `'`. Example: `m/44'/148'/0'`.
 */
export function derivePath(seed: Uint8Array, path: string): Uint8Array {
  const parts = path.split('/');
  if (parts[0] !== 'm') throw new Error(`invalid path: ${path}`);
  let node = masterKey(seed);
  for (const part of parts.slice(1)) {
    const m = /^(\d+)'$/.exec(part);
    if (!m) throw new Error(`ed25519 supports hardened segments only: ${path}`);
    const index = Number(m[1]);
    if (!Number.isSafeInteger(index) || index >= HARDENED_OFFSET) throw new Error(`index out of range: ${part}`);
    node = hardenedChild(node, index);
  }
  return node.key;
}

/** SEP-0005 path for a Stellar account index. */
export function stellarPath(account = 0): string {
  return `m/44'/148'/${account}'`;
}

/** Derive the Stellar keypair at `m/44'/148'/<account>'` from a phrase. */
export function keypairFromMnemonic(mnemonic: string, account = 0, passphrase = ''): Keypair {
  const seed = mnemonicToSeed(mnemonic, passphrase);
  return Keypair.fromRawEd25519Seed(derivePath(seed, stellarPath(account)) as never);
}
