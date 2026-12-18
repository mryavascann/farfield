import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hash, Keypair, StrKey } from '@stellar/stellar-sdk/base';
import { attestationPayload, networkId, signAttestation, verifyAttestation } from '../src/core/attestation';
import { TESTNET, USDC } from '../src/core/network';

const vector = JSON.parse(readFileSync(
  new URL('../contracts/disburser/test-vectors/attestation.json', import.meta.url),
  'utf8',
)) as {
  network_id: string;
  contract: string;
  claim_id: string;
  recipient: string;
  payload_hex: string;
};

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
}

const fields = {
  networkId: fromHex(vector.network_id),
  contractId: vector.contract,
  claimId: fromHex(vector.claim_id),
  recipient: vector.recipient,
};

describe('officer attestations', () => {
  it('hashes the UTF-8 network passphrase to a 32-byte network ID', () => {
    const passphrase = TESTNET.networkPassphrase + ' •';
    expect(networkId(passphrase)).toEqual(hash(passphrase));
    expect(networkId(passphrase)).toHaveLength(32);
  });

  it('matches the Rust disburser attestation payload vector', () => {
    const payload = attestationPayload(fields);
    const hex = Array.from(payload, (byte) => byte.toString(16).padStart(2, '0')).join('');
    expect(hex).toBe(vector.payload_hex);
  });

  it('signs the raw payload and verifies it against the officer public key', () => {
    const officer = Keypair.random();
    const payload = attestationPayload(fields);
    const signature = signAttestation(officer, payload);
    expect(signature).toHaveLength(64);
    expect(signature).toEqual(officer.sign(payload));
    expect(verifyAttestation(officer.rawPublicKey(), payload, signature)).toBe(true);
    expect(verifyAttestation(officer.rawPublicKey(), hash(payload), signature)).toBe(false);
    expect(verifyAttestation(Keypair.random().rawPublicKey(), payload, signature)).toBe(false);
  });

  it.each([
    ['recipient', { recipient: USDC.issuer }],
    ['claim', { claimId: new Uint8Array(32).fill(7) }],
    ['contract', { contractId: USDC.sac }],
    ['network', { networkId: networkId(TESTNET.networkPassphrase) }],
  ] as const)('rejects the signature for another %s', (_field, changed) => {
    const officer = Keypair.random();
    const signature = signAttestation(officer, attestationPayload(fields));
    const other = attestationPayload({ ...fields, ...changed });
    expect(verifyAttestation(officer.rawPublicKey(), other, signature)).toBe(false);
  });

  it('rejects malformed claim IDs, network IDs, and address types', () => {
    expect(() => attestationPayload({ ...fields, claimId: new Uint8Array(31) })).toThrow(/claim.*32 bytes/i);
    expect(() => attestationPayload({ ...fields, networkId: new Uint8Array(33) })).toThrow(/network.*32 bytes/i);
    expect(() => attestationPayload({ ...fields, contractId: vector.recipient })).toThrow(/contract/i);
    expect(() => attestationPayload({ ...fields, recipient: vector.contract })).toThrow(/recipient/i);
  });

  it('returns false for an invalid verification key or signature', () => {
    const payload = attestationPayload(fields);
    const invalidPoint = StrKey.decodeEd25519PublicKey(StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(255)));
    expect(verifyAttestation(new Uint8Array(31), payload, new Uint8Array(64))).toBe(false);
    expect(verifyAttestation(invalidPoint, payload, new Uint8Array(64))).toBe(false);
    expect(verifyAttestation(Keypair.random().rawPublicKey(), payload, new Uint8Array(63))).toBe(false);
  });
});
