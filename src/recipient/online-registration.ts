/**
 * Registration made on the recipient's online face (hosted site, or this machine's kiosk
 * page) for an account that is not open yet. The phone is online here, so the ledger
 * reference comes from Horizon instead of the kiosk.
 */
import { MAX_LEDGER } from '../core/expiry';
import { addressCode } from '../core/address-code';
import { decodeRegistrationToken } from '../core/token';

export interface LedgerReference {
  ledger: number;
  unixSeconds: number;
}

/** Horizon root document -> latest ledger and its close time. */
export function parseHorizonRoot(body: unknown): LedgerReference {
  const v = body as { history_latest_ledger?: unknown; history_latest_ledger_closed_at?: unknown } | null;
  const ledger = v?.history_latest_ledger;
  const closed = typeof v?.history_latest_ledger_closed_at === 'string' ? Date.parse(v.history_latest_ledger_closed_at) : NaN;
  if (typeof ledger !== 'number' || !Number.isSafeInteger(ledger) || ledger <= 0 || ledger > MAX_LEDGER || !Number.isFinite(closed) || closed <= 0) {
    throw new Error('Horizon gave no latest ledger');
  }
  return { ledger, unixSeconds: Math.floor(closed / 1000) };
}

export async function fetchLedgerReference(horizonUrl: string, f: typeof fetch = fetch): Promise<LedgerReference> {
  const res = await f(`${horizonUrl}/`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`Horizon ${res.status}`);
  return parseHorizonRoot(await res.json());
}

/** The saved token if it still belongs to this recipient and USDC contract, else null. */
export function usableToken(token: string | undefined, recipient: string, networkPassphrase: string, usdcSac: string, referenceLedger?: number): { token: string; code: string } | null {
  if (!token) return null;
  try {
    const d = decodeRegistrationToken(token, networkPassphrase);
    if (d.recipient !== recipient || d.usdcSac !== usdcSac
      || (referenceLedger !== undefined && d.validUntilLedger <= referenceLedger)) return null;
    return { token, code: addressCode(recipient) };
  } catch {
    return null;
  }
}
