import { keypairFromMnemonic } from '../core/mnemonic';
import { TESTNET, USDC } from '../core/network';
import { usableToken } from './online-registration';
import type { RecipientRecord } from './state';

export const STORAGE_KEY = 'farfield/v1';

export type StorageAccess = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type RegistrationNetwork = { networkPassphrase: string; usdcSac: string };
type StorageStatus = 'missing' | 'valid' | 'corrupt' | 'unavailable';

function readRecord(json: string, network: RegistrationNetwork): RecipientRecord {
  const record = JSON.parse(json) as Partial<RecipientRecord> | null;
  if (!record || typeof record.mnemonic !== 'string' || record.mnemonic.trim().split(/\s+/).length !== 12
    || typeof record.recipient !== 'string' || typeof record.backedUp !== 'boolean'
    || (record.registeredAt !== undefined && typeof record.registeredAt !== 'string')
    || keypairFromMnemonic(record.mnemonic).publicKey() !== record.recipient
    || (record.token !== undefined && (typeof record.token !== 'string'
      || !usableToken(record.token, record.recipient, network.networkPassphrase, network.usdcSac)))) {
    throw new Error('Invalid saved registration');
  }
  return record as RecipientRecord;
}

export function createRecipientStorage(
  getStorage: () => StorageAccess,
  network: RegistrationNetwork = { networkPassphrase: TESTNET.networkPassphrase, usdcSac: USDC.sac },
  key = STORAGE_KEY,
) {
  const corruptKey = `${key}/corrupt`;
  let storage: StorageAccess | undefined;
  let status: StorageStatus = 'unavailable';
  let record: RecipientRecord | null = null;
  let corrupt: string | undefined;
  let raw: string | null = null;
  let replaced = false;
  try {
    const candidate = getStorage();
    const json = candidate.getItem(key);
    storage = candidate;
    raw = json;
    if (json === null) status = 'missing';
    else {
      try {
        record = readRecord(json, network);
        status = 'valid';
      } catch {
        corrupt = json;
        status = 'corrupt';
        try { storage.setItem(corruptKey, json); } catch { /* Keep the original record intact. */ }
      }
    }
  } catch { /* Use memory when storage cannot be read. */ }

  /** Another tab saved something else since this page last read or wrote. A cleared slot is not a conflict. */
  function savedElsewhere(): boolean {
    try {
      const now = storage?.getItem(key) ?? null;
      return now !== null && now !== raw;
    } catch { return false; }
  }

  return {
    /** The last save was refused because another tab holds a different record: read the page again. */
    get replaced() { return replaced; },
    get persistent() { return status === 'valid' || status === 'missing'; },
    get status() { return status; },
    load: () => record,
    save(next: RecipientRecord | null, confirmedRecovery = false): boolean {
      replaced = savedElsewhere();
      if (replaced) return false;
      if (status === 'corrupt' && (!confirmedRecovery || !next)) return false;
      try {
        if (corrupt !== undefined) storage?.setItem(corruptKey, corrupt);
        const json = next && JSON.stringify(next);
        if (json) storage?.setItem(key, json);
        else storage?.removeItem(key);
        raw = json;
        status = storage ? (next ? 'valid' : 'missing') : 'unavailable';
        corrupt = undefined;
      } catch {
        if (status === 'corrupt') return false;
        status = 'unavailable';
        if (!next) return false;
      }
      record = next;
      return true;
    },
  };
}
