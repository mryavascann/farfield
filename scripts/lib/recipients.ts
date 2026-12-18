/**
 * Recipient side (offline) and officer side for the scripts.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { Keypair, type xdr } from '@stellar/stellar-sdk';
import type { Disburser, Opening } from '../../src/core/disburser';
import { generateMnemonic, keypairFromMnemonic } from '../../src/core/mnemonic';
import { LEDGERS_PER_DAY, TESTNET, USDC } from '../../src/core/network';
import { randomNonce, signTrustAuthorization, summarizeAuthEntry } from '../../src/core/trust-auth';
import { withNetworkLocked } from './offline';

/** Signature lifetime used by the recipient page (90 days, under max_entry_ttl). */
const SIGNATURE_DAYS = 90;

export interface OfflineRecipient {
  label: string;
  publicKey: string;
  claimId: Uint8Array;
  trustAuth: xdr.SorobanAuthorizationEntry;
  validUntilLedger: number;
  signedAt: string;
  /** Network calls attempted while signing (blocked); must be 0. */
  blockedNetworkCalls: number;
  /** What the recipient signed, decoded back from the entry. */
  signedScope: string;
  authEntryBytes: number;
}

// TODO(core): replace with src/core/claim.ts
export function demoClaimId(label: string): Uint8Array {
  return sha256(new TextEncoder().encode(label));
}

// TODO(core): replace with src/core/expiry.ts
export function demoValidUntil(lastKnownLedger: number): number {
  return lastKnownLedger + SIGNATURE_DAYS * LEDGERS_PER_DAY;
}

/**
 * The phone: generate a key (12 words, SEP-5) and sign only `USDC_SAC.trust(recipient)`.
 * Runs with the network locked. `lastKnownLedger` is what the field kiosk put on the page.
 */
export async function signOffline(
  label: string,
  lastKnownLedger: number,
  opts: { useMnemonic?: boolean } = {},
): Promise<OfflineRecipient> {
  const { value, blockedCalls } = await withNetworkLocked(async () => {
    const keypair = opts.useMnemonic === false ? Keypair.random() : keypairFromMnemonic(generateMnemonic());
    const validUntilLedger = demoValidUntil(lastKnownLedger);
    const trustAuth = await signTrustAuthorization({
      recipient: keypair,
      usdcSac: USDC.sac,
      nonce: randomNonce(),
      validUntilLedger,
      networkPassphrase: TESTNET.networkPassphrase,
    });
    return { publicKey: keypair.publicKey(), trustAuth, validUntilLedger };
  });
  const s = summarizeAuthEntry(value.trustAuth);
  return {
    label,
    publicKey: value.publicKey,
    claimId: demoClaimId(label),
    trustAuth: value.trustAuth,
    validUntilLedger: value.validUntilLedger,
    signedAt: new Date().toISOString(),
    blockedNetworkCalls: blockedCalls,
    signedScope: `${s.functionName}(${s.args.join(', ')}) on ${s.contract}, ${s.subInvocations} sub-calls, no amount`,
    authEntryBytes: value.trustAuth.toXdr().length,
  };
}

/**
 * The officer: sign the contract's attestation bytes for (claim, recipient).
 * The amount is not part of it; the admin picks it later.
 */
export async function attest(
  disburser: Disburser,
  officer: Keypair,
  r: Pick<OfflineRecipient, 'claimId' | 'publicKey'>,
  amount: bigint,
): Promise<Opening> {
  // TODO(core): replace with src/core/attestation.ts
  const payload = await disburser.attestationPayload(r.claimId, r.publicKey);
  const attestation = officer.sign(payload);
  return { claimId: r.claimId, recipient: r.publicKey, officer: officer.rawPublicKey(), attestation, amount };
}
