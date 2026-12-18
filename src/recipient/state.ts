export interface AidKey {
  mnemonic: string;
  recipient: string;
}

export interface RecipientRecord extends AidKey {
  token?: string;
  backedUp: boolean;
  registeredAt?: string;
}

export interface RecipientState {
  step: 'welcome' | 'backup' | 'registration' | 'done';
  record: RecipientRecord | null;
  backupAcknowledged: boolean;
  resetPending: boolean;
}

export type RecipientAction =
  | ({ type: 'create' } & AidKey)
  | { type: 'acknowledge'; checked: boolean }
  | { type: 'continue' }
  | { type: 'signed'; token: string }
  | { type: 'finish'; at: string }
  | { type: 'request-reset' }
  | { type: 'cancel-reset' }
  | { type: 'confirm-reset' };

export function initialState(record: RecipientRecord | null): RecipientState {
  let step: RecipientState['step'] = 'welcome';
  if (record) {
    step = 'backup';
    if (record.backedUp) step = record.token && record.registeredAt ? 'done' : 'registration';
  }
  return { step, record, backupAcknowledged: false, resetPending: false };
}

export function transition(state: RecipientState, action: RecipientAction): RecipientState {
  const { step, record, backupAcknowledged, resetPending } = state;
  if (resetPending) {
    switch (action.type) {
      case 'confirm-reset': return initialState(null);
      case 'cancel-reset': return { ...state, resetPending: false };
      default: return state;
    }
  }

  switch (action.type) {
    case 'create':
      return step === 'welcome'
        ? initialState({ mnemonic: action.mnemonic, recipient: action.recipient, backedUp: false })
        : state;
    case 'acknowledge':
      return step === 'backup' ? { ...state, backupAcknowledged: action.checked } : state;
    case 'continue':
      return step === 'backup' && record && backupAcknowledged
        ? initialState({ ...record, backedUp: true })
        : state;
    case 'signed':
      return step === 'registration' && record && !record.token
        ? initialState({ ...record, token: action.token })
        : state;
    case 'finish':
      return step === 'registration' && record?.token
        ? initialState({ ...record, registeredAt: action.at })
        : state;
    case 'request-reset':
      return record ? { ...state, resetPending: true } : state;
    default:
      return state;
  }
}
