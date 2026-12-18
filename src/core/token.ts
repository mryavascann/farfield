import { Address, buildAuthorizationEntryPreimage, hash, Keypair, nativeToScVal, StrKey, xdr } from '@stellar/stellar-sdk/base';
import { base32Decode, base32Encode } from './base32';
import { buildTrustAuthEntry } from './trust-auth';

const PREFIX = 'SP1.';
const VERSION = 1;
const BYTE_LENGTH = 145;
const NETWORK_OFFSET = 1;
const CONTRACT_OFFSET = 5;
const RECIPIENT_OFFSET = 37;
const NONCE_OFFSET = 69;
const EXPIRY_OFFSET = 77;
const SIGNATURE_OFFSET = 81;

type TokenErrorCode = 'BAD_PREFIX' | 'BAD_ENCODING' | 'BAD_LENGTH' | 'BAD_VERSION' | 'WRONG_NETWORK' | 'BAD_SIGNATURE';

export class TokenError extends Error {
  constructor(readonly code: TokenErrorCode, message: string) {
    super(message);
    this.name = 'TokenError';
  }
}

export interface DecodedRegistrationToken {
  recipient: string;
  usdcSac: string;
  nonce: bigint;
  validUntilLedger: number;
  entry: xdr.SorobanAuthorizationEntry;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function networkTag(networkPassphrase: string): Uint8Array {
  return hash(networkPassphrase).subarray(0, CONTRACT_OFFSET - NETWORK_OFFSET);
}

function signatureField(field: xdr.ScMapEntry | undefined, name: string): Uint8Array {
  if (field?.key.type !== 'scvSymbol' || field.key.value !== name || field.val.type !== 'scvBytes') {
    throw new Error(`Expected a signature map with a ${name} byte field`);
  }
  return field.val.bytes.value;
}

function readSignature(value: xdr.ScVal, recipientKey: Uint8Array): Uint8Array {
  const vector = value.type === 'scvVec' ? value.vec : null;
  const element = vector?.[0];
  if (vector?.length !== 1 || element?.type !== 'scvMap' || element.map?.length !== 2) {
    throw new Error('Expected a vector containing one Ed25519 signature map');
  }
  const publicKey = signatureField(element.map[0], 'public_key');
  const signature = signatureField(element.map[1], 'signature');
  if (!sameBytes(publicKey, recipientKey)) throw new Error('Signature public key must match the recipient');
  if (signature.length !== 64) throw new Error('Ed25519 signature must contain 64 bytes');
  return signature;
}

/** Encode the SDK's single-signature V2 authorization for `trust(recipient)`. */
export function encodeRegistrationToken(entry: xdr.SorobanAuthorizationEntry, networkPassphrase: string): string {
  const { credentials, rootInvocation } = entry;
  if (credentials.type !== 'sorobanCredentialsAddressV2') throw new Error('Expected V2 address credentials');
  const { address, nonce, signatureExpirationLedger, signature } = credentials.addressV2;
  if (address.type !== 'scAddressTypeAccount') throw new Error('Recipient must be a G... account address');
  const recipientKey = address.accountId.ed25519.value;
  if (typeof nonce !== 'bigint' || BigInt.asIntN(64, nonce) !== nonce) {
    throw new Error('Nonce must be a signed 64-bit integer');
  }
  if (!Number.isInteger(signatureExpirationLedger) || signatureExpirationLedger < 0 || signatureExpirationLedger > 0xffff_ffff) {
    throw new Error('Signature expiration ledger must be an unsigned 32-bit integer');
  }

  const fn = rootInvocation.function;
  if (fn.type !== 'sorobanAuthorizedFunctionTypeContractFn' || rootInvocation.subInvocations.length !== 0) {
    throw new Error('Expected a root contract call with no sub-invocations');
  }
  const { contractAddress, functionName, args } = fn.contractFn;
  if (contractAddress.type !== 'scAddressTypeContract') throw new Error('USDC SAC must be a C... contract address');
  const arg = args[0];
  if (String(functionName) !== 'trust' || args.length !== 1 || arg?.type !== 'scvAddress'
    || arg.address.type !== 'scAddressTypeAccount' || !sameBytes(arg.address.accountId.ed25519.value, recipientKey)) {
    throw new Error('Expected trust(recipient) with the credential address as its only argument');
  }

  const signatureBytes = readSignature(signature, recipientKey);
  const bytes = new Uint8Array(BYTE_LENGTH);
  bytes[0] = VERSION;
  bytes.set(networkTag(networkPassphrase), NETWORK_OFFSET);
  bytes.set(contractAddress.contractId.value, CONTRACT_OFFSET);
  bytes.set(recipientKey, RECIPIENT_OFFSET);
  const view = new DataView(bytes.buffer);
  view.setBigInt64(NONCE_OFFSET, nonce, false);
  view.setUint32(EXPIRY_OFFSET, signatureExpirationLedger, false);
  bytes.set(signatureBytes, SIGNATURE_OFFSET);
  return PREFIX + base32Encode(bytes);
}

/** Decode and verify an SP1 authorization against the full network passphrase. */
export function decodeRegistrationToken(text: string, networkPassphrase: string): DecodedRegistrationToken {
  const token = text.trim();
  if (token.slice(0, PREFIX.length).toUpperCase() !== PREFIX) {
    throw new TokenError('BAD_PREFIX', 'Expected the SP1. token prefix');
  }

  let bytes: Uint8Array;
  try {
    bytes = base32Decode(token.slice(PREFIX.length));
  } catch {
    throw new TokenError('BAD_ENCODING', 'Token body must be valid unpadded base32');
  }
  if (bytes.length !== BYTE_LENGTH) throw new TokenError('BAD_LENGTH', 'SP1 tokens must contain 145 bytes');
  if (bytes[0] !== VERSION) throw new TokenError('BAD_VERSION', 'Unsupported SP1 token version');
  if (!sameBytes(bytes.subarray(NETWORK_OFFSET, CONTRACT_OFFSET), networkTag(networkPassphrase))) {
    throw new TokenError('WRONG_NETWORK', 'Token belongs to a different Stellar network');
  }

  const usdcSac = StrKey.encodeContract(bytes.subarray(CONTRACT_OFFSET, RECIPIENT_OFFSET));
  const recipientKey = bytes.subarray(RECIPIENT_OFFSET, NONCE_OFFSET);
  const recipient = StrKey.encodeEd25519PublicKey(recipientKey);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nonce = view.getBigInt64(NONCE_OFFSET, false);
  const validUntilLedger = view.getUint32(EXPIRY_OFFSET, false);
  const signature = bytes.subarray(SIGNATURE_OFFSET);
  const signatureMap = nativeToScVal(
    { public_key: recipientKey, signature },
    { type: { public_key: ['symbol', null], signature: ['symbol', null] } },
  );
  const { rootInvocation } = buildTrustAuthEntry(recipient, usdcSac, nonce);
  const entry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(new xdr.SorobanAddressCredentials({
      address: Address.fromString(recipient).toScAddress(),
      nonce,
      signatureExpirationLedger: validUntilLedger,
      signature: xdr.ScVal.scvVec([signatureMap]),
    })),
    rootInvocation,
  });

  const preimage = buildAuthorizationEntryPreimage(entry, validUntilLedger, networkPassphrase);
  if (!Keypair.fromPublicKey(recipient).verify(hash(preimage.toXdr()), signature)) {
    throw new TokenError('BAD_SIGNATURE', 'Registration token signature is invalid');
  }
  return { recipient, usdcSac, nonce, validUntilLedger, entry };
}

/** Fields displayed by the signature inspector. */
export function describeToken({ recipient, usdcSac, validUntilLedger, nonce }: DecodedRegistrationToken) {
  return {
    signs: 'trust' as const,
    contract: usdcSac,
    recipient,
    validUntilLedger,
    nonce,
    amount: null,
    sender: null,
    organisationContract: null,
  };
}
