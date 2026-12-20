import { authorizeEntry, Keypair } from '@stellar/stellar-sdk/base';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode } from '../src/core/base32';
import { claimId } from '../src/core/claim';
import { splitBatches } from '../src/core/limits';
import { fromStroops, TESTNET, toStroops, USDC } from '../src/core/network';
import { decodeRegistrationToken, encodeRegistrationToken, TokenError } from '../src/core/token';
import { buildTrustAuthEntry } from '../src/core/trust-auth';
import {
  buildMovePayment, FEE_SHARE_THRESHOLD_XLM, FEE_SHARE_XLM, MIN_KEEP_XLM, moveFee, validateMove,
} from '../src/recipient/move';

const passphrase = TESTNET.networkPassphrase;
const i64Min = -(1n << 63n);
const i64Max = (1n << 63n) - 1n;
const u32Max = 0xffff_ffff;
const tokenFields = fc.record({
  seed: fc.uint8Array({ minLength: 32, maxLength: 32 }),
  nonce: fc.bigInt({ min: i64Min, max: i64Max }),
  expiry: fc.integer({ min: 0, max: u32Max }),
});

async function signedTrustEntry({ seed, nonce, expiry }: { seed: Uint8Array; nonce: bigint; expiry: number }) {
  const key = Keypair.fromRawEd25519Seed(seed);
  const recipient = key.publicKey();
  // The codec accepts the full u32 field. The wallet signer requires a positive expiry.
  const entry = await authorizeEntry(buildTrustAuthEntry(recipient, USDC.sac, nonce), key, expiry, passphrase);
  return { entry, recipient };
}

describe('FF1 token properties', () => {
  it('preserves the signed entry byte for byte through the token codec', async () => {
    await fc.assert(fc.asyncProperty(tokenFields, async (fields) => {
      const { entry, recipient } = await signedTrustEntry(fields);
      const decoded = decodeRegistrationToken(encodeRegistrationToken(entry, passphrase), passphrase);
      expect(decoded).toMatchObject({ recipient, usdcSac: USDC.sac, nonce: fields.nonce, validUntilLedger: fields.expiry });
      expect(decoded.entry.toXdr()).toEqual(entry.toXdr());
    }), {
      numRuns: 100,
      examples: [
        [{ seed: new Uint8Array(32).fill(1), nonce: i64Min, expiry: 0 }],
        [{ seed: new Uint8Array(32).fill(2), nonce: i64Max, expiry: u32Max }],
      ],
    });
  });

  it('rejects a one-byte change at every payload offset', async () => {
    await fc.assert(fc.asyncProperty(tokenFields, fc.integer({ min: 1, max: 255 }), async (fields, mask) => {
      const { entry } = await signedTrustEntry(fields);
      const bytes = base32Decode(encodeRegistrationToken(entry, passphrase).slice('FF1.'.length));

      for (let offset = 0; offset < bytes.length; offset++) {
        const changed = bytes.slice();
        changed[offset] = changed[offset]! ^ mask;
        expect(() => decodeRegistrationToken(`FF1.${base32Encode(changed)}`, passphrase), `payload offset ${offset}`)
          .toThrow(TokenError);
      }
    }), { numRuns: 16 });
  });
});

describe('amount and claim properties', () => {
  it('round-trips non-negative stroop amounts exactly', () => {
    fc.assert(fc.property(fc.bigInt({ min: 0n, max: i64Max }), (stroops) => {
      const formatted = fromStroops(stroops);
      expect(formatted).toMatch(/^\d+\.\d{7}$/);
      expect(toStroops(formatted)).toBe(stroops);
    }), { numRuns: 100 });
  });

  it('rejects negative amounts, excess precision, and malformed decimals', () => {
    fc.assert(fc.property(fc.nat(), fc.integer({ min: 0, max: 99_999_999 }), (whole, fraction) => {
      const digits = fraction.toString().padStart(8, '0');
      for (const invalid of [`-${whole}`, `${whole}.${digits}`, `${whole}.`, `.${digits.slice(0, 7)}`, `${whole}e2`, `${whole},1`]) {
        expect(() => toStroops(invalid), invalid).toThrow(/invalid amount/);
      }
    }), { numRuns: 100 });
  });

  it('gives distinct salt and reference pairs distinct claim IDs', () => {
    const part = fc.string({ minLength: 1, maxLength: 24 });
    const pair = fc.tuple(part, part);
    const distinctPairs = fc.tuple(pair, pair)
      .filter(([[salt, ref], [otherSalt, otherRef]]) => salt !== otherSalt || ref !== otherRef);
    const shiftedBoundary = fc.tuple(part, fc.string({ maxLength: 24 }), part, fc.constantFrom('-', '/', ':', '\x1f'))
      .map(([left, middle, right, separator]): [[string, string], [string, string]] => [
        [`${left}${separator}${middle}`, right], [left, `${middle}${separator}${right}`],
      ]);

    const control = /[\u0000-\u001f\u007f]/;
    const idOrNull = (salt: string, ref: string) => {
      if (control.test(salt) || control.test(ref)) {
        expect(() => claimId(salt, ref)).toThrow(/control characters/);
        return null;
      }
      return claimId(salt, ref);
    };
    fc.assert(fc.property(fc.oneof(distinctPairs, shiftedBoundary), ([[salt, ref], [otherSalt, otherRef]]) => {
      const first = idOrNull(salt, ref);
      const second = idOrNull(otherSalt, otherRef);
      if (first && second) expect(first).not.toEqual(second);
    }), { numRuns: 100, examples: [[[['a\x1f', 'b'], ['a', '\x1fb']]]] });
  });
});

describe('payment and batching properties', () => {
  const keep = toStroops(MIN_KEEP_XLM);
  const share = toStroops(FEE_SHARE_XLM);
  const targetThreshold = toStroops(FEE_SHARE_THRESHOLD_XLM);
  const minToShare = keep + share + moveFee(true);
  const draft = {
    source: Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(1)).publicKey(),
    destination: Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(2)).publicKey(),
    amount: '1',
    availableUsdc: toStroops('1'),
    sequence: '1',
    usdc: USDC,
    networkPassphrase: passphrase,
  };

  function checkMove(sourceXlm: bigint, targetXlm: bigint) {
    return validateMove({
      ...draft,
      spendableXlm: sourceXlm,
      target: { canReceive: true, receiveCapacity: draft.availableUsdc, spendableXlm: targetXlm },
    });
  }

  it('adds the XLM share only below the destination threshold and with room for the share and fees', () => {
    const source = fc.oneof(fc.bigInt({ min: keep + moveFee(), max: 2n * minToShare }), fc.constantFrom(minToShare - 1n, minToShare));
    const target = fc.oneof(fc.bigInt({ min: 0n, max: 2n * targetThreshold }), fc.constantFrom(targetThreshold - 1n, targetThreshold));

    fc.assert(fc.property(source, target, (sourceXlm, targetXlm) => {
      const result = checkMove(sourceXlm, targetXlm);
      const shareFees = sourceXlm >= minToShare && targetXlm < targetThreshold;
      expect(result).toEqual({ shareFees });
      const tx = buildMovePayment({ ...draft, shareFees });
      const nativePayments = tx.operations.filter((op) => op.type === 'payment' && op.asset.isNative());
      expect(nativePayments).toHaveLength(shareFees ? 1 : 0);
      if (shareFees) {
        expect(nativePayments[0]).toMatchObject({ destination: draft.destination, amount: fromStroops(share) });
        expect(sourceXlm - share - BigInt(tx.fee)).toBeGreaterThanOrEqual(keep);
      }
    }), { numRuns: 100 });
  });

  // Move never sends XLM of the recipient's choosing. The only XLM it sends is the
  // fixed fee share, and only when MIN_KEEP_XLM stays spendable after it. A plain
  // Move still pays its 0.00001 XLM network fee, like any Stellar payment.
  it('sends XLM only as the fee share, and the share never takes the balance below MIN_KEEP_XLM', () => {
    fc.assert(fc.property(
      fc.bigInt({ min: keep, max: 2n * minToShare }),
      fc.bigInt({ min: 0n, max: 2n * targetThreshold }),
      (sourceXlm, targetXlm) => {
        const result = checkMove(sourceXlm, targetXlm);
        if (result === 'fee') return;
        if (typeof result === 'string') throw new Error(`Unexpected Move error: ${result}`);

        const tx = buildMovePayment({ ...draft, shareFees: result.shareFees });
        const nativeAmount = tx.operations.reduce((total, op) => (
          op.type === 'payment' && op.asset.isNative() ? total + toStroops(op.amount) : total
        ), 0n);
        if (result.shareFees) {
          expect(nativeAmount).toBe(share);
          expect(sourceXlm - nativeAmount - BigInt(tx.fee)).toBeGreaterThanOrEqual(keep);
        } else {
          expect(nativeAmount).toBe(0n);
          expect(BigInt(tx.fee)).toBe(moveFee(false));
        }
      },
    ), { numRuns: 100, examples: [[keep, 0n]] });
  });

  it('keeps every selected item in order and limits each batch to 29 items', () => {
    const selections = fc.array(fc.integer(), { maxLength: 200, size: 'max' });
    const boundaries = [28, 29, 30, 58, 59, 200];
    const lengths = new Set<number>();
    fc.assert(fc.property(selections, (amounts) => {
      lengths.add(amounts.length);
      const items = amounts.map((amount, index) => ({ amount, index }));
      const batches = splitBatches(items);
      expect(batches).toHaveLength(Math.ceil(items.length / 29));
      expect(batches.flat()).toEqual(items);
      for (const batch of batches) {
        expect(batch.length).toBeGreaterThan(0);
        expect(batch.length).toBeLessThanOrEqual(29);
      }
    }), {
      numRuns: 100,
      examples: boundaries.map((length): [number[]] => [Array.from({ length }, (_, i) => i)]),
    });
    expect([...lengths]).toEqual(expect.arrayContaining(boundaries));
    const sample = fc.sample(selections, { seed: 42, numRuns: 100 });
    expect(sample.some((items) => items.length > 100)).toBe(true);
  });
});
