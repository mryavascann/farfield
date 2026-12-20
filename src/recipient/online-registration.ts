import { estimateLedger, MAX_LEDGER, validUntilLedger } from '../core/expiry';
import { addressCode } from '../core/address-code';
import { decodeRegistrationToken } from '../core/token';

export interface LedgerReference {
  ledger: number;
  unixSeconds: number;
}

const LEDGER_KEY = 'farfield/testnet/ledger';

function clock(ref: LedgerReference) {
  return { referenceLedger: ref.ledger, referenceUnixSeconds: ref.unixSeconds, nowUnixSeconds: Math.floor(Date.now() / 1000) };
}

/** An old reference can still rule out an expired token even if it cannot sign a new one. */
function savedReference(): LedgerReference | undefined {
  try {
    const ref = JSON.parse(window.localStorage.getItem(LEDGER_KEY) ?? 'null') as LedgerReference | null;
    if (!ref || !Number.isSafeInteger(ref.ledger) || ref.ledger <= 0 || ref.ledger > MAX_LEDGER
      || !Number.isSafeInteger(ref.unixSeconds) || ref.unixSeconds <= 0) return;
    return ref;
  } catch { /* Missing, corrupt or unavailable storage. */ }
}

function saveReference(ref: LedgerReference): boolean {
  try {
    window.localStorage.setItem(LEDGER_KEY, JSON.stringify(ref));
    return true;
  } catch { return false; }
}

export function registrationLedger(hosted: boolean, horizonUrl?: string) {
  let reference = hosted ? savedReference() : undefined;
  let persisted = !!reference;
  let pending: Promise<void> | undefined;

  function signingReference() {
    if (!reference) return;
    const time = clock(reference);
    if (estimateLedger(time) < validUntilLedger(time)) return reference;
  }

  return {
    get current() { return reference && estimateLedger(clock(reference)); },
    get signingReference() { return signingReference(); },
    get readyOffline() { return persisted && !!signingReference(); },
    refresh(): Promise<void> {
      if (!horizonUrl || (hosted && navigator.onLine === false)) return Promise.resolve();
      pending ??= fetchLedgerReference(horizonUrl).then((ref) => {
        reference = ref;
        if (hosted) persisted = saveReference(ref);
      }).catch(() => { /* Keep the last reference on network failure. */ }).finally(() => { pending = undefined; });
      return pending;
    },
  };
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
  const res = await f(`${horizonUrl}/`, {
    headers: { accept: 'application/json' }, cache: 'no-store', credentials: 'omit', redirect: 'error',
    signal: AbortSignal.timeout(8_000),
  });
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
