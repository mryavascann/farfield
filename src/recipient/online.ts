import { addressCode } from '../core/address-code';
import { keypairFromMnemonic } from '../core/mnemonic';
import { fromStroops, toStroops } from '../core/network';
import { cashOutCommand, initialCashOut, nextCashOut, type CashOutAction, type CashOutState } from './cash-out';
import { pageMode, type OnlineConfig } from './config';
import { createHorizon, PaymentSubmissionError } from './horizon';
import { browserLanguage } from './language';
import { buildMovePayment, validateMove, type MoveError, type PaymentMemo } from './move';
import { drawOnline, type AccountView, type MoveFields, type OnlineAction, type OnlineDraft, type Screen } from './online-view';
import type { CashOutPort } from './ports';
import { openHandoff, type HandoffEndpoint } from '../core/handoff';
import { registrationLedger, usableToken } from './online-registration';
import type { RegistrationPanel } from './online-view';
import { createAidKey, createRegistration } from './registration';
import { nextRestore } from './restore';
import { scanCamera, scanImage } from './scan-media';
import type { RecipientRecord } from './state';
import { createRecipientStorage } from './storage';
import type { CopyKey } from './strings';
import { redrawLanguage } from './view';

const moveErrors: Record<MoveError, CopyKey> = {
  address: 'moveBadAddress', self: 'moveOwnAddress', missing: 'moveTargetMissing',
  noTrust: 'paymentNoTrust', capacity: 'moveCapacity', amount: 'moveBadAmount',
  balance: 'moveBalance', fee: 'moveNoFee', memo: 'moveMemo',
};

type PaymentDraft = Parameters<typeof buildMovePayment>[0];
type PaymentSigner = ReturnType<typeof keypairFromMnemonic>;

export function startOnline(root: HTMLElement, config: OnlineConfig, port?: CashOutPort, preference = browserLanguage()) {
  const storage = createRecipientStorage(() => window.localStorage, config);
  const usdc = config.usdcIssuer ? { code: config.usdcAssetCode, issuer: config.usdcIssuer } : undefined;
  const horizon = usdc && config.horizonUrl ? createHorizon(config.horizonUrl, usdc) : undefined;
  const cashEnabled = Boolean(port && horizon && config.anchorHomeDomain);
  let record = storage.load();
  let code = record ? addressCode(record.recipient) : undefined;
  function homeScreen(): Screen {
    if (storage.status === 'corrupt') return { step: 'storage-error' };
    if (!record) return { step: 'welcome' };
    return pageMode(true, record) === 'backup'
      ? { step: 'backup', record, code: addressCode(record.recipient) } : { step: 'account' };
  }
  let screen = homeScreen();
  let draft: OnlineDraft = {};
  let account: AccountView = { step: 'unavailable' };
  let accountRequest = 0;
  let scanRequest = 0;
  let stopCamera: (() => void) | undefined;
  let updateScan: ((key: CopyKey) => void) | undefined;
  let secretTimer: number | undefined;
  let cashTimer: number | undefined;
  let registration: RegistrationPanel | undefined;
  const hosted = config.served === 'hosted';
  const ledger = registrationLedger(hosted, config.horizonUrl);
  let knownOpen = false;
  let workerReady = false;
  let handoff: HandoffEndpoint | undefined;
  let handoffId: string | undefined;
  let handoffTimer: number | undefined;

  function render(focus = false): void {
    updateScan = drawOnline(root, {
      screen, account, record, code, config, cashEnabled, persistent: storage.persistent, registration, draft,
      readyOffline: workerReady && ledger.readyOffline,
      needsReference: workerReady && !ledger.signingReference && !record?.token && !knownOpen,
      language: {
        language: preference.language,
        select(language) {
          preference.select(language);
          redrawLanguage(root, render);
        },
      },
    }, dispatch, focus);
  }

  function showSaved(current: RecipientRecord): boolean {
    const saved = usableToken(current.token, current.recipient, config.networkPassphrase, config.usdcSac, ledger.current);
    if (!saved) return false;
    if (registration?.step !== 'ready' || registration.token !== saved.token) {
      registration = { step: 'ready', ...saved, handoff: 'idle' };
    }
    return true;
  }

  async function prepareRegistration(): Promise<void> {
    if (!record || knownOpen) return;
    const current = record;
    if (registration?.step === 'preparing' || (hosted && showSaved(current))) {
      renderAccount();
      return;
    }
    registration = { step: 'preparing' };
    renderAccount();
    try {
      if (!hosted || !ledger.signingReference) await ledger.refresh();
      if (record !== current || knownOpen) return;
      const reference = ledger.signingReference;
      if (!reference) {
        registration = { step: hosted ? 'needs-reference' : 'error' };
        renderAccount();
        return;
      }
      if (!hosted && showSaved(current)) {
        renderAccount();
        return;
      }
      const token = await createRegistration(current, {
        networkPassphrase: config.networkPassphrase, usdcSac: config.usdcSac, programName: config.programName,
        referenceLedger: reference.ledger, referenceUnixSeconds: reference.unixSeconds,
      }, Math.floor(Date.now() / 1000));
      if (record !== current || knownOpen) return;
      save({ ...current, token, registeredAt: undefined });
      registration = { step: 'ready', token, code: addressCode(current.recipient), handoff: 'idle' };
    } catch {
      if (record === current && !knownOpen) registration = { step: 'error' };
    }
    renderAccount();
  }

  function sendToPanel(): void {
    if (registration?.step !== 'ready' || registration.handoff === 'sending') return;
    handoff ??= openHandoff((m) => {
      if (m.type === 'registration' || m.id !== handoffId || registration?.step !== 'ready') return;
      window.clearTimeout(handoffTimer);
      registration = m.type === 'received' ? { ...registration, handoff: 'received', panelCode: m.addressCode } : { ...registration, handoff: 'rejected' };
      renderAccount();
    });
    handoffId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    registration = { ...registration, handoff: 'sending' };
    handoff.post({ type: 'registration', token: registration.token, id: handoffId });
    window.clearTimeout(handoffTimer);
    handoffTimer = window.setTimeout(() => {
      if (registration?.step === 'ready' && registration.handoff === 'sending') {
        registration = { ...registration, handoff: 'silent' };
        renderAccount();
      }
    }, 4_000);
    renderAccount();
  }

  function show(next: Screen, focus = true): void {
    if (next.step !== screen.step) draft = {};
    screen = next;
    render(focus);
  }

  function renderAccount(): void {
    if (screen.step === 'account' && !screen.secret) render();
  }

  function save(next: RecipientRecord, confirmedRecovery = false): boolean {
    if (!storage.save(next, confirmedRecovery)) return false;
    if (record?.recipient !== next.recipient) {
      accountRequest++;
      knownOpen = false;
      account = { step: 'unavailable' };
      registration = undefined;
    }
    record = next;
    code = addressCode(next.recipient);
    return true;
  }

  function askForPersistence(): void {
    void Promise.resolve().then(() => navigator.storage?.persist?.()).catch(() => {});
  }

  async function refresh(afterBackup = false): Promise<void> {
    if (!record) return;
    const request = ++accountRequest;
    const recipient = record.recipient;
    if (hosted && (!horizon || navigator.onLine === false)) {
      account = { step: 'error' };
      if (knownOpen) renderAccount();
      else void prepareRegistration();
      return;
    }
    if (!horizon) return;
    account = { step: 'loading' };
    if (hosted && !knownOpen && !showSaved(record) && afterBackup) void prepareRegistration();
    renderAccount();
    let result: AccountView;
    try {
      const balance = await horizon.account(recipient);
      if (request !== accountRequest) return;
      knownOpen = !!balance;
      if (knownOpen) registration = undefined;
      result = balance ? { step: 'ready', balance, payments: await horizon.payments(recipient) } : { step: 'unopened' };
    } catch {
      result = { step: 'error' };
    }
    if (request !== accountRequest) return;
    account = result;
    if (result.step === 'unopened' || (hosted && !knownOpen && result.step === 'error')) void prepareRegistration();
    else renderAccount();
  }

  function stopScanning(): number {
    stopCamera?.();
    stopCamera = undefined;
    return ++scanRequest;
  }

  function closeCamera(): void {
    if (screen.step !== 'restore' || !screen.video) return;
    stopScanning();
    show({ ...screen, video: undefined, notice: undefined }, false);
  }

  function restoreText(value: string, method: 'image' | 'camera' | 'words'): void {
    if (screen.step !== 'restore' || screen.restore.step !== 'entry') return;
    stopScanning();
    showRestore(nextRestore(screen.restore, { type: 'input', text: value, method }, record));
  }

  function showRestore(restore: Extract<Screen, { step: 'restore' }>['restore']): void {
    if (restore.step !== 'entry') draft.restoreWords = undefined;
    if (restore.step === 'restored') {
      if (!save(restore.record, true)) {
        show({ step: 'storage-error' });
        return;
      }
      askForPersistence();
    }
    show({ step: 'restore', restore }, restore.step !== 'entry');
  }

  async function chooseImage(file: File): Promise<void> {
    if (screen.step !== 'restore' || screen.restore.step !== 'entry') return;
    const request = stopScanning();
    show({ step: 'restore', restore: { step: 'entry' }, notice: 'imageReading' }, false);
    const text = await scanImage(file).catch(() => null);
    if (request !== scanRequest || screen.step !== 'restore') return;
    if (text === null) show({ ...screen, notice: 'imageError' }, false);
    else restoreText(text, 'image');
  }

  function openCamera(): void {
    if (screen.step !== 'restore' || screen.restore.step !== 'entry' || screen.video) return;
    const request = stopScanning();
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    show({ step: 'restore', restore: { step: 'entry' }, video, notice: 'cameraStarting' }, false);
    stopCamera = scanCamera(video, () => {
      if (request === scanRequest && screen.step === 'restore') {
        screen = { ...screen, notice: 'cameraScanning' };
        updateScan?.('cameraScanning');
      }
    }, (text) => {
      if (request === scanRequest) restoreText(text, 'camera');
    }, () => {
      if (request !== scanRequest || screen.step !== 'restore') return;
      stopScanning();
      show({ ...screen, video: undefined, notice: 'cameraError' }, false);
    });
  }

  function hideSecret(focus = true): void {
    window.clearTimeout(secretTimer);
    secretTimer = undefined;
    if (screen.step === 'account' && screen.secret) show({ step: 'account' }, focus);
  }

  function recipientKey(current: RecipientRecord) {
    const key = keypairFromMnemonic(current.mnemonic);
    if (key.publicKey() !== current.recipient) throw new Error('Saved key does not match the recipient address');
    return key;
  }

  function revealSecret(): void {
    if (!record || screen.step !== 'account' || screen.secret !== 'confirm') return;
    try {
      show({ step: 'account', secret: { key: recipientKey(record).secret(), mnemonic: record.mnemonic } });
      secretTimer = window.setTimeout(() => hideSecret(), 60_000);
    } catch {
      show({ step: 'account', error: 'secretError' });
    }
  }

  async function reviewMove(fields: MoveFields): Promise<void> {
    if (!record || !horizon || account.step !== 'ready' || screen.step !== 'move' || screen.move.step !== 'entry') return;
    const draft = { ...fields, source: record.recipient, ...account.balance };
    const invalid = validateMove(draft);
    if (typeof invalid === 'string') {
      show({ step: 'move', move: { step: 'entry', fields, error: moveErrors[invalid] } }, false);
      return;
    }
    const pending: Screen = { step: 'move', move: { step: 'checking', fields } };
    show(pending, false);
    let error: CopyKey | undefined;
    let shareFees = false;
    try {
      const target = await horizon.account(fields.destination);
      const plan = validateMove({ ...draft, target });
      if (typeof plan === 'string') error = moveErrors[plan];
      else shareFees = plan.shareFees;
    } catch {
      error = 'networkError';
    }
    if (screen !== pending) return;
    show({ step: 'move', move: error ? { step: 'entry', fields, error }
      : { step: 'confirm', shareFees, fields: { ...fields, amount: fromStroops(toStroops(fields.amount)) } } });
  }

  async function preparePayment(current: RecipientRecord, payment: { destination: string; amount: string; memo?: PaymentMemo }, kind: 'move' | 'cash'):
    Promise<{ draft: PaymentDraft; signer: PaymentSigner } | { error: CopyKey }> {
    if (!horizon || !usdc) return { error: 'networkError' };
    let signer: PaymentSigner;
    try { signer = recipientKey(current); } catch { return { error: 'secretError' }; }
    try {
      const source = current.recipient;
      const [sourceAccount, target] = await Promise.all([horizon.account(source), horizon.account(payment.destination)]);
      if (!sourceAccount) return { error: 'accountNotOpen' };
      const draft = { ...sourceAccount, ...payment, source };
      const plan = validateMove({ ...draft, target }, kind);
      if (typeof plan === 'string') return { error: moveErrors[plan] };
      return { draft: { ...draft, ...plan, usdc, networkPassphrase: config.networkPassphrase }, signer };
    } catch {
      return { error: 'networkError' };
    }
  }

  async function sendPayment(draft: PaymentDraft, signer: PaymentSigner, expiresAt?: number): Promise<{ hash: string } | { error: CopyKey }> {
    if (!horizon) return { error: 'networkError' };
    if (expiresAt !== undefined && Date.now() >= expiresAt) return { error: 'cashTimeout' };
    let envelope: string;
    try {
      const tx = buildMovePayment(draft);
      tx.sign(signer);
      envelope = tx.toXDR();
    } catch {
      return { error: 'networkError' };
    }
    if (expiresAt !== undefined && Date.now() >= expiresAt) return { error: 'cashTimeout' };
    try {
      return { hash: await horizon.submit(envelope) };
    } catch (error) {
      return { error: error instanceof PaymentSubmissionError ? error.key : 'paymentUncertain' };
    }
  }

  async function sendMove(): Promise<void> {
    if (screen.step !== 'move' || screen.move.step !== 'confirm' || !record) return;
    const { fields, shareFees } = screen.move;
    show({ step: 'move', move: { step: 'sending', fields, shareFees } }, false);
    const prepared = await preparePayment(record, fields, 'move');
    if ('error' in prepared) {
      show({ step: 'move', move: { step: 'failed', error: prepared.error } });
      void refresh();
      return;
    }
    const willShare = prepared.draft.shareFees;
    if (willShare && !shareFees) {
      show({ step: 'move', move: { step: 'confirm', fields, shareFees: true } });
      return;
    }
    if (shareFees !== willShare) show({ step: 'move', move: { step: 'sending', fields, shareFees: willShare } }, false);
    const result = await sendPayment(prepared.draft, prepared.signer);
    show({ step: 'move', move: 'hash' in result ? { step: 'sent', hash: result.hash, shareFees: willShare }
      : { step: 'failed', error: result.error } });
    void refresh();
  }

  function scheduleCash(state: CashOutState): void {
    window.clearTimeout(cashTimer);
    if (!('deadline' in state) || state.step === 'sending') return;
    const due = state.step === 'waiting' ? Math.min(state.nextPoll, state.deadline) : state.deadline;
    cashTimer = window.setTimeout(() => cashAction({ type: 'tick', now: Date.now() }), Math.max(0, due - Date.now()));
  }

  async function cashEffect(cash: CashOutState, current: RecipientRecord): Promise<void> {
    if (cash.step === 'sending') {
      const { destination, amount, memo, memoType } = cash.payment;
      const prepared = await preparePayment(current, {
        destination, amount, memo: memo === undefined ? undefined : { type: memoType ?? 'text', value: memo },
      }, 'cash');
      const result = 'error' in prepared ? prepared : await sendPayment(prepared.draft, prepared.signer, cash.deadline);
      if (screen.step !== 'cash' || screen.cash !== cash) return;
      cashAction('hash' in result ? { type: 'submitted', hash: result.hash, now: Date.now() } : { type: 'payment-failed', message: result.error });
      void refresh();
      return;
    }
    if (!port || (cash.step !== 'starting' && cash.step !== 'polling')) return;
    const result = await cashOutCommand(port, cash, () => recipientKey(current).secret(), Date.now);
    if (result && screen.step === 'cash' && screen.cash === cash) cashAction(result);
    else if (result?.type === 'started') port.close?.(result.result.id);
  }

  function cashAction(action: CashOutAction): void {
    if (screen.step !== 'cash' || !record) return;
    const previous = screen.cash;
    const cash = nextCashOut(previous, action);
    if (cash === previous) { scheduleCash(cash); return; }
    if (!('id' in cash)) {
      if ('id' in previous) port?.close?.(previous.id);
      else if (action.type === 'started') port?.close?.(action.result.id);
    }
    // Keep the anchor link and keyboard focus intact while a status request is in flight.
    if (cash.step === 'polling' || (cash.step === 'waiting' && previous.step === 'polling' && cash.retrying === previous.retrying)) screen = { step: 'cash', cash };
    else show({ step: 'cash', cash }, cash.step !== 'entry' && cash.step !== 'sending');
    scheduleCash(cash);
    void cashEffect(cash, record);
  }

  function back(afterBackup = false): void {
    if (screen.step === 'move' && screen.move.step === 'sending') return;
    if (screen.step === 'cash' && 'deadline' in screen.cash) return;
    stopScanning();
    const checkAccount = screen.step === 'restore' && screen.restore.step === 'restored';
    const home = homeScreen();
    show(home);
    if (home.step === 'account' && (checkAccount || account.step === 'unavailable')) void refresh(afterBackup);
  }

  function dispatch(action: OnlineAction): void {
    switch (action.type) {
      case 'create':
        if (screen.step !== 'welcome') return;
        try {
          const next = { ...createAidKey(), backedUp: false };
          save(next);
          show({ step: 'backup', record: next, code: addressCode(next.recipient) });
        } catch {
          show({ step: 'welcome', error: 'keyError' });
        }
        return;
      case 'backup-saved':
        if (screen.step !== 'backup') return;
        save({ ...screen.record, backedUp: true });
        askForPersistence();
        back(true);
        return;
      case 'restore':
        if (screen.step === 'account' && screen.secret) return;
        if (screen.step === 'account' || screen.step === 'welcome' || screen.step === 'storage-error') {
          show({ step: 'restore', restore: { step: 'entry' } });
        }
        return;
      case 'image': void chooseImage(action.file); return;
      case 'words': restoreText(action.value, 'words'); return;
      case 'camera': openCamera(); return;
      case 'stop-camera': closeCamera(); return;
      case 'replace-review': case 'replace-confirm':
        if (screen.step === 'restore') showRestore(nextRestore(screen.restore, { type: action.type === 'replace-review' ? 'review' : 'confirm' }, record));
        return;
      case 'back': back(); return;
      case 'refresh': if (account.step !== 'loading') void refresh(); return;
      case 'show-secret': if (screen.step === 'account' && !screen.secret) show({ step: 'account', secret: 'warning' }); return;
      case 'review-secret': if (screen.step === 'account' && screen.secret === 'warning') show({ step: 'account', secret: 'confirm' }); return;
      case 'confirm-secret': revealSecret(); return;
      case 'hide-secret': hideSecret(); return;
      case 'move':
        if (screen.step === 'account' && !screen.secret && account.step === 'ready') {
          show({ step: 'move', move: { step: 'entry', fields: { destination: '', amount: '', memo: '' } } });
        }
        return;
      case 'move-review': void reviewMove(action.fields); return;
      case 'move-send': void sendMove(); return;
      case 'cash':
        if (cashEnabled && screen.step === 'account' && !screen.secret && account.step === 'ready') show({ step: 'cash', cash: initialCashOut });
        return;
      case 'cash-start': cashAction({ type: 'start', amount: action.value, now: Date.now(), ...config.cashOutLimits }); return;
      case 'cash-send': cashAction({ type: 'send', now: Date.now() }); return;
      case 'cash-cancel': cashAction({ type: 'cancel' }); return;
      case 'send-panel': sendToPanel(); return;
      case 'retry-registration': registration = undefined; void prepareRegistration(); renderAccount(); return;
    }
  }

  function concealPrivateViews(): void {
    closeCamera();
    hideSecret(false);
  }

  window.addEventListener('pagehide', () => {
    concealPrivateViews();
    if (screen.step !== 'cash') return;
    if (screen.cash.step === 'sending') port?.close?.(screen.cash.id);
    else cashAction({ type: 'cancel' });
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) concealPrivateViews(); });
  document.title = config.programName;
  const opening = hosted ? ledger.refresh() : Promise.resolve();
  if (hosted) void opening.then(() => {
    if (record && registration?.step === 'ready' && !showSaved(record)) void prepareRegistration();
  });
  render();
  if (screen.step === 'account') void refresh();
  return async function onWorkerReady() {
    await opening;
    if (!ledger.readyOffline) await ledger.refresh();
    workerReady = true;
    if (ledger.signingReference && registration?.step === 'needs-reference') void prepareRegistration();
    else render();
  };
}
