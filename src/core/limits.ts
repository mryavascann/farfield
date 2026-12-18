/**
 * Per-transaction Soroban resource limits and the metrics we compare against them.
 * Pure: no network access.
 */
import { scValToNative, type xdr } from '@stellar/stellar-sdk';

/**
 * Testnet per-transaction limits (protocol 30), read with
 * `stellar network settings --network testnet` on 18 December 2026.
 */
export const TESTNET_TX_LIMITS = {
  instructions: 400_000_000,
  diskReadEntries: 200,
  writeEntries: 200,
  writeBytes: 132_096,
  txSizeBytes: 132_096,
  contractEventsBytes: 16_384,
} as const;

export type LimitName = keyof typeof TESTNET_TX_LIMITS;

/**
 * Largest number of openings that fit in one `open_and_pay` on testnet, measured with
 * `npm run measure:batch` (docs/measurements/batch.md, `largestPassingN`). The contract
 * events limit is reached first. Callers split larger selections with `splitBatches`.
 */
export const MAX_OPENINGS_PER_TX = 29;

/** Split `items` into consecutive groups of at most `size`, keeping their order. */
export function splitBatches<T>(items: readonly T[], size: number = MAX_OPENINGS_PER_TX): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error('batch size must be a positive integer');
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export interface TxMetrics {
  instructions: number;
  readOnlyEntries: number;
  readWriteEntries: number;
  /** Classic entries (accounts, trustlines) in the footprint: these are read from disk. */
  diskReadEntries: number;
  diskReadBytes: number;
  writeBytes: number;
  /** Size of the signed transaction envelope in bytes. */
  txSizeBytes: number;
  /** XDR size of all contract events (what stellar-core counts against the event limit). */
  contractEventsBytes: number;
  resourceFee: bigint;
}

export interface ExceededLimit {
  limit: LimitName;
  value: number;
  max: number;
}

const METRIC_FOR_LIMIT: Record<LimitName, (m: TxMetrics) => number> = {
  instructions: (m) => m.instructions,
  diskReadEntries: (m) => m.diskReadEntries,
  writeEntries: (m) => m.readWriteEntries,
  writeBytes: (m) => m.writeBytes,
  txSizeBytes: (m) => m.txSizeBytes,
  contractEventsBytes: (m) => m.contractEventsBytes,
};

export function metricFor(limit: LimitName, m: TxMetrics): number {
  return METRIC_FOR_LIMIT[limit](m);
}

/** Limits the metrics go over, in the order of `TESTNET_TX_LIMITS`. Equal to the limit is allowed. */
export function exceededLimits(m: TxMetrics, limits: Record<LimitName, number> = TESTNET_TX_LIMITS): ExceededLimit[] {
  const out: ExceededLimit[] = [];
  for (const name of Object.keys(limits) as LimitName[]) {
    const value = METRIC_FOR_LIMIT[name](m);
    if (value > limits[name]) out.push({ limit: name, value, max: limits[name] });
  }
  return out;
}

function isCountedContractEvent(e: xdr.DiagnosticEvent): boolean {
  return e.inSuccessfulContractCall && e.event.type.name === 'contract';
}

/** Sum of XDR sizes of the contract events emitted by successful calls. */
export function contractEventsBytes(events: readonly xdr.DiagnosticEvent[]): number {
  let total = 0;
  for (const e of events) if (isCountedContractEvent(e)) total += e.event.toXdr().length;
  return total;
}

function firstTopic(e: xdr.ContractEvent): string {
  const topic = e.body.v0.topics[0];
  if (!topic) return '(no topic)';
  try {
    return String(scValToNative(topic));
  } catch {
    return topic.type;
  }
}

/** Contract event count and bytes grouped by the first topic (`transfer`, `opened`, ...). */
export function eventBytesByName(events: readonly xdr.DiagnosticEvent[]): Record<string, { count: number; bytes: number }> {
  const out: Record<string, { count: number; bytes: number }> = {};
  for (const e of events) {
    if (!isCountedContractEvent(e)) continue;
    const name = firstTopic(e.event);
    const slot = (out[name] ??= { count: 0, bytes: 0 });
    slot.count += 1;
    slot.bytes += e.event.toXdr().length;
  }
  return out;
}

export interface LinearFit {
  perItem: number;
  fixed: number;
}

/** Least-squares line `value = fixed + perItem * n`. */
export function linearFit(points: ReadonlyArray<{ n: number; value: number }>): LinearFit {
  const distinct = new Set(points.map((p) => p.n));
  if (distinct.size < 2) throw new Error('linear fit needs at least two distinct counts');
  const k = points.length;
  const sx = points.reduce((s, p) => s + p.n, 0);
  const sy = points.reduce((s, p) => s + p.value, 0);
  const sxx = points.reduce((s, p) => s + p.n * p.n, 0);
  const sxy = points.reduce((s, p) => s + p.n * p.value, 0);
  const perItem = (k * sxy - sx * sy) / (k * sxx - sx * sx);
  const fixed = (sy - perItem * sx) / k;
  return { perItem, fixed };
}

/** Largest whole count whose projected value stays at or under `limit`. */
export function maxCountUnder(fit: LinearFit, limit: number): number {
  if (fit.perItem <= 0) return fit.fixed <= limit ? Infinity : 0;
  return Math.max(0, Math.floor((limit - fit.fixed) / fit.perItem + 1e-9));
}
