import { describe, expect, it } from 'vitest';
import {
  estimateLedger, LEDGERS_PER_DAY, MAX_SIGNATURE_LIFETIME_LEDGERS, validUntilLedger,
} from '../src/core/expiry';

const REFERENCE = {
  referenceLedger: 100_000,
  referenceUnixSeconds: 1_700_000_000,
};

describe('offline ledger estimate', () => {
  it.each([[0, 0], [4.9, 0], [5, 1], [14, 2]])('counts only complete ledgers after %s seconds', (elapsed, ledgers) => {
    expect(estimateLedger({ ...REFERENCE, nowUnixSeconds: REFERENCE.referenceUnixSeconds + elapsed }))
      .toBe(REFERENCE.referenceLedger + ledgers);
  });

  it('uses a supplied ledger duration', () => {
    expect(estimateLedger({ ...REFERENCE, nowUnixSeconds: REFERENCE.referenceUnixSeconds + 12, secondsPerLedger: 3 }))
      .toBe(REFERENCE.referenceLedger + 4);
  });

  it('keeps the reference ledger when the phone clock has been set back', () => {
    expect(estimateLedger({ ...REFERENCE, nowUnixSeconds: REFERENCE.referenceUnixSeconds - 16 }))
      .toBe(REFERENCE.referenceLedger);
  });

  it('rejects inputs that cannot produce a valid integer estimate', () => {
    const inputs = { ...REFERENCE, nowUnixSeconds: REFERENCE.referenceUnixSeconds + 5 };
    expect(() => estimateLedger({ ...inputs, referenceLedger: 1.5 })).toThrow(/referenceLedger/i);
    expect(() => estimateLedger({ ...inputs, nowUnixSeconds: Number.NaN })).toThrow(/timestamp/i);
    expect(() => estimateLedger({ ...inputs, secondsPerLedger: 0 })).toThrow(/secondsPerLedger/i);
  });
});

describe('offline signature expiry', () => {
  const inputs = { ...REFERENCE, nowUnixSeconds: REFERENCE.referenceUnixSeconds + 9 };
  const estimated = REFERENCE.referenceLedger + 1;

  it('exports the required lifetime constants and defaults to 90 days', () => {
    expect(LEDGERS_PER_DAY).toBe(17_280);
    expect(MAX_SIGNATURE_LIFETIME_LEDGERS).toBe(3_110_400);
    expect(validUntilLedger(inputs)).toBe(estimated + 90 * 17_280);
  });

  it.each([1, 150])('accepts the %i-day boundary', (validityDays) => {
    expect(validUntilLedger({ ...inputs, validityDays })).toBe(estimated + validityDays * 17_280);
  });

  it.each([0, 1.5, 151, Number.NaN])('rejects a validity period of %s days', (validityDays) => {
    expect(() => validUntilLedger({ ...inputs, validityDays })).toThrow(/validityDays/i);
  });
});

it('bounds expiry by the Stellar u32 limit and the reference ledger lifetime', () => {
  expect(validUntilLedger({ ...REFERENCE, referenceLedger: 0xffff_ffff - 2, nowUnixSeconds: REFERENCE.referenceUnixSeconds })).toBe(0xffff_ffff);
  expect(validUntilLedger({ ...REFERENCE, nowUnixSeconds: REFERENCE.referenceUnixSeconds + 365 * 86400 }))
    .toBe(REFERENCE.referenceLedger + MAX_SIGNATURE_LIFETIME_LEDGERS);
});
