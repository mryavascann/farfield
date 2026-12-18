import { addressCode } from '../core/address-code';
import { keypairFromMnemonic } from '../core/mnemonic';
import { decodeBackup } from './backup';
import type { RecipientRecord } from './state';

export type RestoreState =
  | { step: 'entry'; invalid?: boolean }
  | { step: 'replace-warning' | 'replace-confirm'; record: RecipientRecord; code: string; replacesExisting?: boolean }
  | { step: 'restored'; record: RecipientRecord; code: string };

type RestoreAction =
  | { type: 'input'; text: string; method: 'image' | 'camera' | 'words' }
  | { type: 'review' | 'confirm' | 'cancel' };

export function nextRestore(state: RestoreState, action: RestoreAction, existing: RecipientRecord | null): RestoreState {
  if (action.type === 'cancel') return { step: 'entry' };
  if (state.step === 'replace-warning' && action.type === 'review') return { ...state, step: 'replace-confirm' };
  if (state.step === 'replace-confirm' && action.type === 'confirm') {
    return { step: 'restored', record: state.record, code: state.code };
  }
  if (state.step !== 'entry' || action.type !== 'input') return state;

  try {
    const mnemonic = decodeBackup(action.text);
    const recipient = keypairFromMnemonic(mnemonic).publicKey();
    const record = { ...(existing?.recipient === recipient ? existing : {}), mnemonic, recipient, backedUp: true };
    const code = addressCode(recipient);
    if (existing && existing.recipient !== recipient) return { step: 'replace-warning', record, code, replacesExisting: true };
    return { step: 'replace-confirm', record, code };
  } catch {
    return { step: 'entry', invalid: true };
  }
}
