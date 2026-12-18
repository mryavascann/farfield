import { LEDGERS_PER_DAY, MAX_SIGNATURE_LEDGERS } from './network';

export { LEDGERS_PER_DAY, MAX_SIGNATURE_LEDGERS as MAX_SIGNATURE_LIFETIME_LEDGERS } from './network';

export const MAX_LEDGER = 0xffff_ffff;

interface LedgerEstimate {
  referenceLedger: number;
  referenceUnixSeconds: number;
  nowUnixSeconds: number;
  secondsPerLedger?: number;
}

interface LedgerExpiry extends LedgerEstimate {
  validityDays?: number;
}

/** Estimate the current ledger from a server reference and a local clock. */
export function estimateLedger({
  referenceLedger, referenceUnixSeconds, nowUnixSeconds, secondsPerLedger = 5,
}: LedgerEstimate): number {
  if (!Number.isSafeInteger(referenceLedger) || referenceLedger < 0 || referenceLedger > MAX_LEDGER) {
    throw new Error('referenceLedger must be an unsigned 32-bit integer');
  }
  if (!Number.isFinite(referenceUnixSeconds) || !Number.isFinite(nowUnixSeconds)) {
    throw new Error('Reference and current timestamps must be finite');
  }
  if (!Number.isFinite(secondsPerLedger) || secondsPerLedger <= 0) {
    throw new Error('secondsPerLedger must be finite and positive');
  }

  const elapsedSeconds = Math.max(0, nowUnixSeconds - referenceUnixSeconds);
  const ledger = referenceLedger + Math.floor(elapsedSeconds / secondsPerLedger);
  if (!Number.isSafeInteger(ledger)) throw new Error('Estimated ledger is out of range');
  return Math.min(ledger, MAX_LEDGER);
}

/** Estimate the signature expiration ledger, leaving room below the network limit. */
export function validUntilLedger({ validityDays = 90, ...reference }: LedgerExpiry): number {
  if (!Number.isInteger(validityDays) || validityDays < 1 || validityDays > 150) {
    throw new Error('validityDays must be an integer between 1 and 150');
  }
  return Math.min(
    estimateLedger(reference) + validityDays * LEDGERS_PER_DAY,
    reference.referenceLedger + MAX_SIGNATURE_LEDGERS,
    MAX_LEDGER,
  );
}
