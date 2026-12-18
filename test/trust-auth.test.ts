import { describe, expect, it } from 'vitest';
import { Keypair, StrKey, buildAuthorizationEntryPreimage, hash, scValToNative } from '@stellar/stellar-sdk/base';
import { MAX_SIGNATURE_LEDGERS, TESTNET, USDC } from '../src/core/network';
import {
  buildTrustAuthEntry,
  decodeAuthEntry,
  encodeAuthEntry,
  randomNonce,
  signTrustAuthorization,
  summarizeAuthEntry,
} from '../src/core/trust-auth';

const LEDGER = 1_234_567;

async function signed(nonce = 42n) {
  const recipient = Keypair.random();
  const entry = await signTrustAuthorization({
    recipient,
    usdcSac: USDC.sac,
    nonce,
    validUntilLedger: LEDGER,
    networkPassphrase: TESTNET.networkPassphrase,
  });
  return { recipient, entry };
}

describe('signTrustAuthorization', () => {
  it('root is USDC_SAC.trust(recipient) with no sub-invocations', async () => {
    const { recipient, entry } = await signed();
    const s = summarizeAuthEntry(entry);
    expect(s.credentialType).toBe('sorobanCredentialsAddressV2');
    expect(s.address).toBe(recipient.publicKey());
    expect(s.contract).toBe(USDC.sac);
    expect(s.functionName).toBe('trust');
    expect(s.args).toEqual([recipient.publicKey()]);
    expect(s.subInvocations).toBe(0);
    expect(s.nonce).toBe(42n);
    expect(s.validUntilLedger).toBe(LEDGER);
    expect(s.signed).toBe(true);
  });

  it('carries no amount and no sender: the only address anywhere is the recipient (plus the SAC)', async () => {
    const { recipient, entry } = await signed();
    const fn = entry.rootInvocation.function;
    if (fn.type !== 'sorobanAuthorizedFunctionTypeContractFn') throw new Error('unexpected');
    expect(fn.contractFn.args).toHaveLength(1);
    expect(fn.contractFn.args[0]!.type).toBe('scvAddress');
    // No numeric ScVal (an amount would be i128/u64/...) anywhere in the invocation.
    const json = JSON.stringify(entry.rootInvocation.toJson());
    expect(json).not.toMatch(/i128|u128|i64|u64|u32|i32/);
    // Every G/C strkey that appears in the decoded entry is the recipient or the USDC SAC.
    const keys = new Set(JSON.stringify(entry.toJson()).match(/\b[GC][A-Z2-7]{55}\b/g));
    expect([...keys].sort()).toEqual([recipient.publicKey(), USDC.sac].sort());
  });

  it('signature verifies against the V2 (address-bound) preimage', async () => {
    const { recipient, entry } = await signed();
    const cred = entry.credentials;
    if (cred.type !== 'sorobanCredentialsAddressV2') throw new Error('unexpected');
    const preimage = buildAuthorizationEntryPreimage(entry, LEDGER, TESTNET.networkPassphrase);
    expect(preimage.type).toBe('envelopeTypeSorobanAuthorizationWithAddress');
    const payload = hash(preimage.toXdr());
    const native = scValToNative(cred.addressV2.signature) as Array<{ public_key: Uint8Array; signature: Uint8Array }>;
    expect(native).toHaveLength(1);
    const { public_key, signature } = native[0]!;
    expect(StrKey.encodeEd25519PublicKey(Uint8Array.from(public_key))).toBe(recipient.publicKey());
    expect(recipient.verify(payload, Uint8Array.from(signature))).toBe(true);
    // A different network would produce a different payload.
    const other = hash(buildAuthorizationEntryPreimage(entry, LEDGER, 'Public Global Stellar Network ; September 2015').toXdr());
    expect(recipient.verify(other, Uint8Array.from(signature))).toBe(false);
  });

  it('XDR round trip is lossless and fits a QR code', async () => {
    const { entry } = await signed(randomNonce());
    const b64 = encodeAuthEntry(entry);
    const back = decodeAuthEntry(b64);
    expect(encodeAuthEntry(back)).toBe(b64);
    expect(summarizeAuthEntry(back)).toEqual(summarizeAuthEntry(entry));
    expect(entry.toXdr().length).toBe(336);
    expect(b64.length).toBe(448);
  });

  it('works with extreme nonces and rejects bad input', async () => {
    await expect(signed(-(1n << 63n))).resolves.toBeTruthy();
    await expect(signed((1n << 63n) - 1n)).resolves.toBeTruthy();
    expect(() => buildTrustAuthEntry(Keypair.random().publicKey(), USDC.sac, 1n << 63n)).toThrow();
    expect(() => buildTrustAuthEntry(USDC.sac, USDC.sac, 1n)).toThrow();
    expect(() => buildTrustAuthEntry(Keypair.random().publicKey(), USDC.issuer, 1n)).toThrow();
  });

  it('checks the signature ledger limits before calling the SDK', async () => {
    const recipient = Keypair.random();
    const params = { recipient, nonce: 1n, usdcSac: USDC.sac, networkPassphrase: TESTNET.networkPassphrase };
    await expect(signTrustAuthorization({ ...params, validUntilLedger: 0x1_0000_0000 })).rejects.toThrow(/32-bit/);
    await expect(signTrustAuthorization({
      ...params, referenceLedger: LEDGER, validUntilLedger: LEDGER + MAX_SIGNATURE_LEDGERS + 1,
    })).rejects.toThrow(/network lifetime/);
  });

  it('randomNonce returns varied signed 64-bit values', () => {
    const set = new Set(Array.from({ length: 50 }, randomNonce));
    expect(set.size).toBe(50);
    for (const n of set) expect(n >= -(1n << 63n) && n < 1n << 63n).toBe(true);
  });
});
