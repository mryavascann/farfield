/**
 * Offline signature for the recipient's phone.
 *
 * The recipient signs exactly one thing: a Soroban authorization entry whose root
 * invocation is `USDC_SAC.trust(recipient)` with no sub-invocations. It carries no
 * amount, no sender and no organization contract. The organization later decides
 * the amount and submits the transaction (CAP-73).
 *
 * No network access: everything here is pure computation. Safe for insecure
 * browser contexts (no `crypto.subtle`).
 */
import { Address, Keypair, StrKey, authorizeEntry, xdr } from '@stellar/stellar-sdk/base';

import { MAX_LEDGER, MAX_SIGNATURE_LIFETIME_LEDGERS } from './expiry';

export interface TrustAuthParams {
  /** Recipient keypair, freshly generated on the phone. */
  recipient: Keypair;
  /** USDC Stellar Asset Contract address (C...). */
  usdcSac: string;
  /** Signed 64-bit nonce. Any value works for a brand-new address. */
  nonce: bigint;
  /** Last ledger at which the signature is still valid. */
  validUntilLedger: number;
  /** Latest ledger supplied by the caller when known. */
  referenceLedger?: number;
  networkPassphrase: string;
}

const I64_MIN = -(1n << 63n);
const I64_MAX = (1n << 63n) - 1n;

/** Random signed i64 from `crypto.getRandomValues` (available in insecure contexts). */
export function randomNonce(): bigint {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return new DataView(bytes.buffer).getBigInt64(0, false);
}

/** The unsigned entry: root `usdcSac.trust(recipient)`, V2 address credentials. */
export function buildTrustAuthEntry(recipient: string, usdcSac: string, nonce: bigint): xdr.SorobanAuthorizationEntry {
  if (!StrKey.isValidEd25519PublicKey(recipient)) throw new Error('recipient must be a G... address');
  if (!StrKey.isValidContract(usdcSac)) throw new Error('usdcSac must be a C... address');
  if (nonce < I64_MIN || nonce > I64_MAX) throw new Error('nonce out of i64 range');

  const root = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(usdcSac).toScAddress(),
        functionName: 'trust',
        args: [Address.fromString(recipient).toScVal()],
      }),
    ),
    subInvocations: [],
  });
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(recipient).toScAddress(),
        nonce,
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: root,
  });
}

/** Build and sign the `trust` authorization entry. */
export async function signTrustAuthorization(p: TrustAuthParams): Promise<xdr.SorobanAuthorizationEntry> {
  if (!Number.isInteger(p.validUntilLedger) || p.validUntilLedger <= 0 || p.validUntilLedger > MAX_LEDGER) {
    throw new Error('validUntilLedger must be a positive unsigned 32-bit integer');
  }
  if (p.referenceLedger !== undefined && (!Number.isInteger(p.referenceLedger) || p.referenceLedger < 0
    || p.validUntilLedger <= p.referenceLedger || p.validUntilLedger - p.referenceLedger > MAX_SIGNATURE_LIFETIME_LEDGERS)) {
    throw new Error('Signature expiry is outside the network lifetime for the reference ledger');
  }
  const unsigned = buildTrustAuthEntry(p.recipient.publicKey(), p.usdcSac, p.nonce);
  return authorizeEntry(unsigned, p.recipient, p.validUntilLedger, p.networkPassphrase);
}

export function encodeAuthEntry(entry: xdr.SorobanAuthorizationEntry): string {
  return entry.toXdr('base64');
}

export function decodeAuthEntry(base64: string): xdr.SorobanAuthorizationEntry {
  return xdr.SorobanAuthorizationEntry.fromXdr(base64, 'base64');
}

export interface AuthEntrySummary {
  credentialType: string;
  address: string;
  nonce: bigint;
  validUntilLedger: number;
  contract: string;
  functionName: string;
  args: string[];
  subInvocations: number;
  signed: boolean;
}

function addressCredentials(c: xdr.SorobanCredentials): xdr.SorobanAddressCredentials | null {
  switch (c.type) {
    case 'sorobanCredentialsAddress':
      return c.address;
    case 'sorobanCredentialsAddressV2':
      return c.addressV2;
    case 'sorobanCredentialsAddressWithDelegates':
      return c.addressWithDelegates.addressCredentials;
    default:
      return null;
  }
}

function scValToText(v: xdr.ScVal): string {
  try {
    return Address.fromScVal(v).toString();
  } catch {
    return v.toXdr('base64');
  }
}

/** Human-readable view of an authorization entry (used by tests and the org side). */
export function summarizeAuthEntry(entry: xdr.SorobanAuthorizationEntry): AuthEntrySummary {
  const cred = addressCredentials(entry.credentials);
  if (!cred) throw new Error(`unsupported credential type ${entry.credentials.type}`);
  const fn = entry.rootInvocation.function;
  if (fn.type !== 'sorobanAuthorizedFunctionTypeContractFn') throw new Error(`root is not a contract call: ${fn.type}`);
  const call = fn.contractFn;
  return {
    credentialType: entry.credentials.type,
    address: Address.fromScAddress(cred.address).toString(),
    nonce: cred.nonce,
    validUntilLedger: cred.signatureExpirationLedger,
    contract: Address.fromScAddress(call.contractAddress).toString(),
    functionName: String(call.functionName),
    args: call.args.map(scValToText),
    subInvocations: entry.rootInvocation.subInvocations.length,
    signed: cred.signature.type !== 'scvVoid',
  };
}
