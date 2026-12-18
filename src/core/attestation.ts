import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { Address, hash, Keypair, StrKey } from '@stellar/stellar-sdk/base';

const DOMAIN = utf8ToBytes('AirplaneMode/attest/v1');

interface AttestationFields {
  networkId: Uint8Array;
  contractId: string;
  claimId: Uint8Array;
  recipient: string;
}

export function networkId(passphrase: string): Uint8Array {
  return hash(passphrase);
}

/** Reproduce the disburser contract's attestation_payload bytes. */
export function attestationPayload(fields: AttestationFields): Uint8Array {
  if (fields.networkId.length !== 32) throw new Error('Network ID must contain 32 bytes');
  if (fields.claimId.length !== 32) throw new Error('Claim ID must contain 32 bytes');
  if (!StrKey.isValidContract(fields.contractId)) throw new Error('Contract ID must be a C... address');
  if (!StrKey.isValidEd25519PublicKey(fields.recipient)) throw new Error('Recipient must be a G... address');

  return concatBytes(
    DOMAIN,
    fields.networkId,
    Address.fromString(fields.contractId).toScVal().toXdr(),
    fields.claimId,
    Address.fromString(fields.recipient).toScVal().toXdr(),
  );
}

export function signAttestation(officer: Keypair, payload: Uint8Array): Uint8Array {
  return officer.sign(payload);
}

export function verifyAttestation(officerPublicKey: Uint8Array, payload: Uint8Array, signature: Uint8Array): boolean {
  if (officerPublicKey.length !== 32 || signature.length !== 64) return false;
  return Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(officerPublicKey)).verify(payload, signature);
}
