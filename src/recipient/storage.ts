import { StrKey } from '@stellar/stellar-sdk/base';
import { isValidMnemonic } from '../core/mnemonic';
import type { RecipientRecord } from './state';

export const STORAGE_KEY = 'airplane-mode/v1';

type StorageAccess = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function readRecord(json: string | null): RecipientRecord | null {
  if (json === null) return null;
  const record = JSON.parse(json) as Partial<RecipientRecord> | null;
  if (!record || typeof record.mnemonic !== 'string' || record.mnemonic.trim().split(/\s+/).length !== 12
    || !isValidMnemonic(record.mnemonic) || typeof record.recipient !== 'string'
    || !StrKey.isValidEd25519PublicKey(record.recipient) || typeof record.backedUp !== 'boolean'
    || (record.token !== undefined && (typeof record.token !== 'string' || !/^AM1\.[A-Z2-7]{232}$/.test(record.token)))
    || (record.registeredAt !== undefined && typeof record.registeredAt !== 'string')) {
    throw new Error('Invalid saved registration');
  }
  return record as RecipientRecord;
}

export function createRecipientStorage(getStorage: () => StorageAccess) {
  let storage: StorageAccess | undefined;
  let persistent = false;
  let record: RecipientRecord | null = null;
  try {
    storage = getStorage();
    record = readRecord(storage.getItem(STORAGE_KEY));
    persistent = true;
  } catch {
    // The same in-memory record is used when browser storage is unavailable.
  }

  return {
    get persistent() { return persistent; },
    load: () => record,
    save(next: RecipientRecord | null): boolean {
      try {
        if (next) storage?.setItem(STORAGE_KEY, JSON.stringify(next));
        else storage?.removeItem(STORAGE_KEY);
        persistent = storage !== undefined;
      } catch {
        persistent = false;
        if (!next) return false;
      }
      record = next;
      return true;
    },
  };
}
