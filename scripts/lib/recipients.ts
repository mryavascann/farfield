/**
 * Recipient side (offline) and officer side for the scripts.
 */
import { Keypair, type xdr } from '@stellar/stellar-sdk';
import { addressCode } from '../../src/core/address-code';
import { attestationPayload, networkId, signAttestation } from '../../src/core/attestation';
import { claimId } from '../../src/core/claim';
import type { Disburser, Opening } from '../../src/core/disburser';
import { validUntilLedger } from '../../src/core/expiry';
import { generateMnemonic, keypairFromMnemonic } from '../../src/core/mnemonic';
import { TESTNET, USDC } from '../../src/core/network';
import { decodeRegistrationToken, describeToken, encodeRegistrationToken, type DecodedRegistrationToken } from '../../src/core/token';
import { randomNonce, signTrustAuthorization, summarizeAuthEntry } from '../../src/core/trust-auth';
import { withNetworkLocked } from './offline';

/** Signature lifetime used by the recipient page (90 days, under max_entry_ttl). */
const SIGNATURE_DAYS = 90;

/** Program salt of the demo's claim IDs; the label (unique per run) is the beneficiary reference. */
export const DEMO_PROGRAM_SALT = 'farfield-demo-program';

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
  /** FF1 registration token (what the QR carries), made inside the network lock. */
  token: string;
  /** Number of words in the recovery phrase (0 when no phrase was used). The words are never kept. */
  mnemonicWords: number;
  /** The recipient's key, kept in memory only (non-enumerable: never serialized). */
  readonly keypair: Keypair;
}

export interface SignOfflineOptions {
  useMnemonic?: boolean;
  /** Unix seconds at which `lastKnownLedger` was read (default: now). */
  referenceUnixSeconds?: number;
  /** Override the computed expiry (used to sign an already-expired authorization). */
  validUntilLedger?: number;
}

/**
 * The phone: generate a key (12 words, SEP-5), sign only `USDC_SAC.trust(recipient)` and
 * encode the FF1 token. Runs with the network locked. `lastKnownLedger` is what the field
 * kiosk put on the page.
 */
export async function signOffline(label: string, lastKnownLedger: number, opts: SignOfflineOptions = {}): Promise<OfflineRecipient> {
  const referenceUnixSeconds = opts.referenceUnixSeconds ?? Math.floor(Date.now() / 1000);
  const { value, blockedCalls } = await withNetworkLocked(async () => {
    let keypair: Keypair;
    let mnemonicWords = 0;
    if (opts.useMnemonic === false) keypair = Keypair.random();
    else {
      const words = generateMnemonic();
      mnemonicWords = words.split(' ').length;
      keypair = keypairFromMnemonic(words);
    }
    const expiry =
      opts.validUntilLedger ??
      validUntilLedger({
        referenceLedger: lastKnownLedger,
        referenceUnixSeconds,
        nowUnixSeconds: Math.floor(Date.now() / 1000),
        validityDays: SIGNATURE_DAYS,
      });
    const trustAuth = await signTrustAuthorization({
      recipient: keypair,
      usdcSac: USDC.sac,
      nonce: randomNonce(),
      validUntilLedger: expiry,
      referenceLedger: opts.validUntilLedger === undefined ? lastKnownLedger : undefined,
      networkPassphrase: TESTNET.networkPassphrase,
    });
    const token = encodeRegistrationToken(trustAuth, TESTNET.networkPassphrase);
    return { keypair, trustAuth, validUntilLedger: expiry, token, mnemonicWords };
  });
  const s = summarizeAuthEntry(value.trustAuth);
  const r = {
    label,
    publicKey: value.keypair.publicKey(),
    claimId: claimId(DEMO_PROGRAM_SALT, label),
    trustAuth: value.trustAuth,
    validUntilLedger: value.validUntilLedger,
    signedAt: new Date().toISOString(),
    blockedNetworkCalls: blockedCalls,
    signedScope: `${s.functionName}(${s.args.join(', ')}) on ${s.contract}, ${s.subInvocations} sub-calls, no amount`,
    authEntryBytes: value.trustAuth.toXdr().length,
    token: value.token,
    mnemonicWords: value.mnemonicWords,
  } as OfflineRecipient;
  Object.defineProperty(r, 'keypair', { value: value.keypair, enumerable: false });
  return r;
}

/** What the organization knows after scanning a token: nothing but the token text. */
export interface ScannedToken {
  decoded: DecodedRegistrationToken;
  description: ReturnType<typeof describeToken>;
  addressCode: string;
}

export function scanToken(token: string): ScannedToken {
  const decoded = decodeRegistrationToken(token, TESTNET.networkPassphrase);
  return { decoded, description: describeToken(decoded), addressCode: addressCode(decoded.recipient) };
}

/** The attestation bytes, built locally (no network). */
export function localAttestationPayload(disburser: Disburser, r: Pick<OfflineRecipient, 'claimId' | 'publicKey'>): Uint8Array {
  return attestationPayload({
    networkId: networkId(disburser.networkPassphrase),
    contractId: disburser.contractId,
    claimId: r.claimId,
    recipient: r.publicKey,
  });
}

/**
 * The officer: sign the attestation bytes for (claim, recipient) with the officer key.
 * The amount is not part of it; the admin picks it later. `signer` defaults to the officer
 * (another key is used only to show that a wrong signature is rejected).
 */
export async function attest(
  disburser: Disburser,
  officer: Keypair,
  r: Pick<OfflineRecipient, 'claimId' | 'publicKey'>,
  amount: bigint,
  signer: Keypair = officer,
): Promise<Opening> {
  const attestation = signAttestation(signer, localAttestationPayload(disburser, r));
  return { claimId: r.claimId, recipient: r.publicKey, officer: officer.rawPublicKey(), attestation, amount };
}

/** Compare the local attestation bytes with the contract's `attestation_payload` (one read). */
export async function attestationMatchesContract(disburser: Disburser, r: Pick<OfflineRecipient, 'claimId' | 'publicKey'>): Promise<boolean> {
  const local = localAttestationPayload(disburser, r);
  const remote = await disburser.attestationPayload(r.claimId, r.publicKey);
  return local.length === remote.length && local.every((b, i) => b === remote[i]);
}
