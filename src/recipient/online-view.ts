import { fromStroops, toStroops } from '../core/network';
import type { CashOutState } from './cash-out';
import type { OnlineConfig } from './config';
import type { AccountBalance, Payment } from './horizon';
import { FEE_SHARE_XLM, moveFee } from './move';
import type { RestoreState } from './restore';
import type { RecipientRecord } from './state';
import { copy, fill } from './strings';
import { createRegistrationQr, QR_MARGIN_MODULES } from './backup';
import { backupCard, button, element, successMark, whatISigned } from './view';

export type AccountView =
  | { step: 'unavailable' | 'loading' | 'unopened' | 'error' }
  | { step: 'ready'; balance: AccountBalance; payments: Payment[] };

export interface MoveFields { destination: string; amount: string; memo: string }
type MoveView =
  | { step: 'entry'; fields: MoveFields; error?: string }
  | { step: 'checking'; fields: MoveFields }
  | { step: 'confirm' | 'sending'; fields: MoveFields; shareFees: boolean }
  | { step: 'sent'; hash: string; shareFees: boolean }
  | { step: 'failed'; error: string };

export type Screen =
  | { step: 'welcome'; error?: string }
  | { step: 'storage-error' }
  | { step: 'backup'; record: RecipientRecord; code: string }
  | { step: 'restore'; restore: RestoreState; notice?: string; video?: HTMLVideoElement }
  | { step: 'account'; secret?: 'warning' | 'confirm' | { key: string; mnemonic: string }; error?: string }
  | { step: 'move'; move: MoveView }
  | { step: 'cash'; cash: CashOutState };

type ButtonAction = 'create' | 'backup-saved' | 'restore' | 'replace-review' | 'replace-confirm' | 'back' | 'camera' | 'stop-camera'
  | 'refresh' | 'show-secret' | 'review-secret' | 'confirm-secret' | 'hide-secret' | 'move' | 'move-send'
  | 'cash' | 'cash-send' | 'cash-cancel' | 'send-panel' | 'retry-registration';

/** The registration shown while the account is not open yet (online face). */
export type RegistrationPanel =
  | { step: 'preparing' | 'error' }
  | { step: 'ready'; token: string; code: string; handoff: 'idle' | 'sending' | 'received' | 'rejected' | 'silent'; panelCode?: string };

export type OnlineAction =
  | { type: ButtonAction }
  | { type: 'words' | 'cash-start'; value: string }
  | { type: 'image'; file: File }
  | { type: 'move-review'; fields: MoveFields };

interface ViewModel {
  screen: Screen;
  account: AccountView;
  record: RecipientRecord | null;
  code?: string;
  persistent: boolean;
  cashEnabled: boolean;
  config: OnlineConfig;
  registration?: RegistrationPanel;
}

function drawRegistration(section: HTMLElement, registration: RegistrationPanel, dispatch: Dispatch): void {
  section.append(element('h2', copy.registrationOnlineTitle));
  if (registration.step !== 'ready') {
    if (registration.step === 'preparing') section.append(loading(copy.preparing));
    else section.append(paragraph(copy.preparationError, 'alert'), actionButton(copy.tryAgain, dispatch, 'retry-registration'));
    return;
  }
  section.append(paragraph(copy.registrationOnlineIntro));
  const cell = 5;
  const qr = createRegistrationQr(registration.token);
  const image = element('img');
  image.src = qr.createDataURL(cell, QR_MARGIN_MODULES * cell);
  image.alt = copy.registrationQr;
  image.className = 'registration-qr';
  const code = element('p');
  const text = fill(copy.showCode, { code: registration.code });
  const at = text.lastIndexOf(registration.code);
  code.append(text.slice(0, at), element('strong', registration.code), text.slice(at + registration.code.length));
  code.className = 'address-code';
  const details = whatISigned(
    copy.acceptUsdc, fill(copy.amount, { value: copy.none }), fill(copy.sender, { value: copy.none }), registration.token,
  );
  const send = actionButton(copy.sendToPanel, dispatch, 'send-panel', true);
  send.disabled = registration.handoff === 'sending';
  const status = paragraph({
    idle: '', sending: copy.panelSending, received: fill(copy.panelReceived, { code: registration.panelCode ?? registration.code }),
    rejected: copy.panelRejected, silent: copy.panelSilent,
  }[registration.handoff], registration.handoff === 'rejected' || registration.handoff === 'silent' ? 'alert' : 'status');
  section.append(image, code, details, send, status);
}

type Dispatch = (action: OnlineAction) => void;

function actionButton(label: string, dispatch: Dispatch, type: ButtonAction, primary = false): HTMLButtonElement {
  return button(label, () => dispatch({ type }), primary);
}

export function displayAmount(stroops: bigint): string { return fromStroops(stroops).replace(/\.?0+$/, ''); }

/** A decimal amount from Horizon or the form, shown like the balance ("1.7500000" → "1.75"). */
function displayDecimal(amount: string): string {
  try {
    return displayAmount(toStroops(amount));
  } catch {
    return amount;
  }
}

function paragraph(text: string, role?: 'status' | 'alert'): HTMLParagraphElement {
  const node = element('p', text);
  if (role) node.setAttribute('role', role);
  return node;
}

/** A status line for work in progress; the spinner is drawn by CSS. */
function loading(text: string): HTMLParagraphElement {
  const node = paragraph(text, 'status');
  node.className = 'loading';
  return node;
}

/** A sentence with the four-digit address code set in the shared code style. */
function codeParagraph(text: string, code: string, className: string, role?: 'status'): HTMLParagraphElement {
  const node = element('p');
  if (role) node.setAttribute('role', role);
  node.className = className;
  const at = code ? text.lastIndexOf(code) : -1;
  if (at < 0) node.textContent = text;
  else node.append(text.slice(0, at), element('strong', code), text.slice(at + code.length));
  return node;
}

function link(label: string, href: string): HTMLAnchorElement {
  const result = element('a', label);
  result.href = href;
  result.target = '_blank';
  result.rel = 'noopener noreferrer';
  return result;
}

function txLink(config: OnlineConfig, hash: string): HTMLAnchorElement | undefined {
  if (config.explorerTxUrl) return link(copy.transactionLink, config.explorerTxUrl + hash);
}

function appendTransaction(section: HTMLElement, config: OnlineConfig, hash: string): void {
  const value = element('p');
  value.append(element('code', hash));
  value.className = 'token';
  section.append(element('h2', copy.txHash), value);
  const explorer = txLink(config, hash);
  if (explorer) section.append(explorer);
}

function field<T extends HTMLInputElement | HTMLTextAreaElement>(label: string, input: T, value = '') {
  input.value = value;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('autocapitalize', 'none');
  const wrapper = element('label', label);
  wrapper.className = 'online-field';
  wrapper.append(input);
  return wrapper;
}

function amountField(config: OnlineConfig, input: HTMLInputElement, value = ''): HTMLLabelElement {
  input.inputMode = 'decimal';
  return field(fill(copy.transferAmount, { asset: config.usdcAssetCode }), input, value);
}

function submitForm(label: string, submit: () => void, submitting = false) {
  const form = element('form');
  const submitButton = element('button', label);
  submitButton.type = 'submit';
  submitButton.className = 'primary';
  submitButton.disabled = submitting;
  form.append(submitButton);
  form.addEventListener('submit', (event) => { event.preventDefault(); if (!submitting) submit(); });
  return { form, submitButton };
}

function drawRestore(section: HTMLElement, screen: Extract<Screen, { step: 'restore' }>, dispatch: Dispatch): ((text: string) => void) | undefined {
  const state = screen.restore;
  if (state.step === 'restored') {
    const code = codeParagraph(fill(copy.restoreCode, { code: state.code }), state.code, 'restore-code', 'status');
    section.prepend(successMark());
    section.append(code, actionButton(copy.openAccount, dispatch, 'back', true));
    return;
  }
  const cancel = actionButton(copy.cancel, dispatch, 'back');
  if (state.step === 'replace-warning') {
    section.append(paragraph(copy.replaceWarning), actionButton(copy.replaceReview, dispatch, 'replace-review', true), cancel);
    return;
  }
  if (state.step === 'replace-confirm') {
    if (state.replacesExisting) section.append(paragraph(copy.replaceFinalWarning));
    const address = paragraph(state.record.recipient);
    address.className = 'token';
    section.append(
      element('h2', copy.accountAddress), address,
      codeParagraph(fill(copy.restoreReviewCode, { code: state.code }), state.code, 'restore-code'),
      actionButton(state.replacesExisting ? copy.replaceConfirm : copy.restoreConfirm, dispatch, 'replace-confirm', true), cancel,
    );
    return;
  }
  if (state.step !== 'entry') return;

  const file = element('input');
  file.type = 'file';
  file.accept = 'image/*';
  file.addEventListener('change', () => {
    const chosen = file.files?.[0];
    if (chosen) dispatch({ type: 'image', file: chosen });
  });
  section.append(field(copy.restoreImage, file));
  if (screen.video) section.append(screen.video, actionButton(copy.stopCamera, dispatch, 'stop-camera'));
  else section.append(actionButton(copy.restoreCamera, dispatch, 'camera'));
  const notice = paragraph(screen.notice ?? '', 'status');
  section.append(notice);
  const words = element('textarea');
  words.rows = 3;
  const { form, submitButton } = submitForm(copy.restoreSubmit, () => dispatch({ type: 'words', value: words.value }));
  submitButton.before(field(copy.restoreWords, words));
  section.append(form);
  if (state.invalid) section.append(paragraph(copy.invalidBackup, 'alert'));
  section.append(cancel);
  return (text) => { notice.textContent = text; };
}

function drawAccount(section: HTMLElement, model: ViewModel, dispatch: Dispatch): void {
  const { account, config, code, record, cashEnabled } = model;
  if (account.step === 'unopened') {
    section.append(paragraph(copy.accountNotOpen), codeParagraph(fill(copy.askCode, { code: code ?? '' }), code ?? '', 'ask-code'));
    if (model.registration) drawRegistration(section, model.registration, dispatch);
  } else if (account.step === 'loading') {
    section.append(loading(copy.accountLoading));
  } else if (account.step === 'error') {
    section.append(paragraph(copy.networkError, 'alert'), actionButton(copy.tryAgain, dispatch, 'refresh', true));
  } else if (account.step === 'ready') {
    const balance = paragraph(fill(copy.balance, { value: displayAmount(account.balance.usdcBalance), asset: config.usdcAssetCode }));
    balance.className = 'account-balance';
    const xlm = paragraph(fill(copy.spendableXlm, { value: displayAmount(account.balance.spendableXlm) }));
    xlm.className = 'spendable';
    section.append(balance, xlm, actionButton(copy.move, dispatch, 'move', true));
    if (cashEnabled) section.append(actionButton(copy.cashOut, dispatch, 'cash'));
    section.append(element('h2', copy.payments));
    const list = element('ul');
    list.className = 'payments';
    for (const payment of account.payments) {
      const text = fill(payment.direction === 'received' ? copy.paymentReceived : copy.paymentSent, {
        value: displayDecimal(payment.amount), asset: config.usdcAssetCode,
      });
      const item = element('li');
      const amount = element('span', text);
      amount.className = 'payment-amount';
      item.append(amount);
      const date = element('time', new Date(payment.date).toLocaleString('en'));
      date.dateTime = payment.date;
      item.append(' · ', date);
      const explorer = txLink(config, payment.hash);
      if (explorer) item.append(' · ', explorer);
      list.append(item);
    }
    const none = paragraph(copy.noPayments);
    none.className = 'empty';
    section.append(list.childElementCount ? list : none);
  }
  if (account.step !== 'unavailable' && account.step !== 'error') {
    const refresh = actionButton(copy.refresh, dispatch, 'refresh');
    refresh.disabled = account.step === 'loading';
    section.append(refresh);
  }
  if (!cashEnabled) section.append(paragraph(copy.cashOutUnavailable));
  if (record) {
    const details = element('details');
    const address = paragraph(record.recipient);
    address.className = 'token';
    details.append(element('summary', copy.accountAddress), address);
    section.append(details, actionButton(copy.showSecret, dispatch, 'show-secret'), actionButton(copy.restore, dispatch, 'restore'));
  }
}

function drawSecret(section: HTMLElement, secret: NonNullable<Extract<Screen, { step: 'account' }>['secret']>, dispatch: Dispatch): void {
  section.append(paragraph(copy.secretWarning));
  if (typeof secret === 'object') {
    const key = paragraph(secret.key);
    const words = paragraph(secret.mnemonic);
    key.className = words.className = 'token';
    section.append(element('h2', copy.secretKey), key, element('h2', copy.secretWords), words, actionButton(copy.hide, dispatch, 'hide-secret', true));
  } else {
    const next = secret === 'warning' ? actionButton(copy.secretReview, dispatch, 'review-secret', true)
      : actionButton(copy.secretConfirm, dispatch, 'confirm-secret', true);
    section.append(next, actionButton(copy.cancel, dispatch, 'hide-secret'));
  }
}

function paymentDetails(
  section: HTMLElement, destination: string, fee = moveFee(), memo?: { type: string; value: string },
): void {
  const short = `${destination.slice(0, 6)}…${destination.slice(-6)}`;
  const full = element('details');
  const address = paragraph(destination);
  address.className = 'token';
  full.append(element('summary', copy.accountAddress), address);
  section.append(paragraph(fill(copy.moveTarget, { address: short })), full);
  section.append(paragraph(memo ? fill(copy.paymentMemo, memo) : copy.paymentNoMemo));
  section.append(paragraph(fill(copy.moveFee, { value: displayAmount(fee) })));
}

function drawMove(section: HTMLElement, move: MoveView, model: ViewModel, dispatch: Dispatch): void {
  const { config, account } = model;
  if (move.step === 'entry' || move.step === 'checking') {
    const destination = element('input');
    const amount = element('input');
    const memo = element('input');
    const busy = move.step === 'checking';
    const { form, submitButton } = submitForm(copy.reviewPayment, () => dispatch({
      type: 'move-review', fields: {
        destination: destination.value.trim(), amount: amount.value.trim(), memo: memo.value,
      },
    }), busy);
    destination.disabled = amount.disabled = memo.disabled = busy;
    const max = button(copy.max, () => {
      if (account.step === 'ready') amount.value = displayAmount(account.balance.availableUsdc);
    });
    max.disabled = busy;
    submitButton.before(
      field(copy.destination, destination, move.fields.destination), amountField(config, amount, move.fields.amount),
      max, field(copy.memo, memo, move.fields.memo),
    );
    section.append(form);
    if (move.step === 'entry' && move.error) section.append(paragraph(move.error, 'alert'));
    if (busy) section.append(loading(copy.checkingPayment));
  } else if (move.step === 'confirm' || move.step === 'sending') {
    section.append(paragraph(fill(copy.balance, { value: displayDecimal(move.fields.amount), asset: config.usdcAssetCode })));
    paymentDetails(section, move.fields.destination, moveFee(move.shareFees),
      move.fields.memo ? { type: 'text', value: move.fields.memo } : undefined);
    if (move.shareFees) section.append(paragraph(fill(copy.moveShareAmount, { value: FEE_SHARE_XLM })));
    const send = actionButton(copy.moveSend, dispatch, 'move-send', true);
    send.disabled = move.step === 'sending';
    section.append(send);
    if (send.disabled) section.append(loading(copy.submitting));
  } else if (move.step === 'sent') {
    section.prepend(successMark());
    if (move.shareFees) section.append(paragraph(fill(copy.moveShareAmount, { value: FEE_SHARE_XLM })));
    appendTransaction(section, config, move.hash);
  } else if (move.step === 'failed') {
    section.append(paragraph(move.error, 'alert'));
  }
  if (move.step !== 'sending') section.append(actionButton(copy.backToAccount, dispatch, 'back'));
}

const cashErrors = {
  timeout: copy.cashTimeout, error: copy.cashError, expired: copy.cashExpired, refunded: copy.cashRefunded,
  anchor: copy.cashAnchorError, payment: copy.paymentFailed,
};

function drawCash(section: HTMLElement, cash: CashOutState, config: OnlineConfig, dispatch: Dispatch): void {
  switch (cash.step) {
    case 'entry': {
      const input = element('input');
      const { form, submitButton } = submitForm(copy.continue, () => dispatch({ type: 'cash-start', value: input.value }));
      submitButton.before(amountField(config, input));
      const { minimum, maximum } = config.cashOutLimits;
      section.append(paragraph(fill(copy.cashRange, { minimum: displayAmount(minimum), maximum: displayAmount(maximum), asset: config.usdcAssetCode }), cash.invalid ? 'alert' : undefined), form);
      break;
    }
    case 'starting': section.append(loading(copy.cashStarting)); break;
    case 'waiting': case 'polling':
      section.append(loading(cash.hash ? copy.cashTracking : copy.cashWaiting));
      if (cash.retrying) section.append(paragraph(copy.cashRetrying, 'status'));
      if (!cash.hash) section.append(link(copy.cashOpenAnchor, cash.interactiveUrl));
      break;
    case 'confirm': case 'sending': {
      section.append(paragraph(fill(copy.cashConfirm, { value: displayDecimal(cash.payment.amount), asset: config.usdcAssetCode })));
      paymentDetails(section, cash.payment.destination, moveFee(), cash.payment.memo === undefined
        ? undefined : { type: cash.payment.memoType ?? 'text', value: cash.payment.memo });
      const send = actionButton(copy.moveSend, dispatch, 'cash-send', true);
      send.disabled = cash.step === 'sending';
      section.append(send);
      if (send.disabled) section.append(loading(copy.submitting));
      break;
    }
    case 'completed':
      section.prepend(successMark());
      if (cash.amountOut) section.append(paragraph(fill(copy.cashAmountOut, { value: cash.amountOut })));
      break;
    case 'failed': section.append(paragraph(cash.message ?? cashErrors[cash.error], 'alert')); break;
    case 'cancelled': section.append(paragraph(cash.hash ? copy.cashTrackingStopped : copy.cashCancelled, 'status')); break;
  }
  if ('hash' in cash && cash.hash && ['completed', 'failed', 'cancelled'].includes(cash.step)) appendTransaction(section, config, cash.hash);
  if (cash.step === 'completed' || cash.step === 'failed' || cash.step === 'cancelled') section.append(actionButton(copy.backToAccount, dispatch, 'back'));
  else if (cash.step !== 'sending') section.append(actionButton('hash' in cash && cash.hash ? copy.cashStopTracking : copy.cancel, dispatch, 'cash-cancel'));
}

export function drawOnline(root: HTMLElement, model: ViewModel, dispatch: Dispatch, focusHeading: boolean) {
  const { screen, config } = model;
  const title = {
    welcome: config.programName, 'storage-error': config.programName, backup: copy.backupTitle, restore: copy.restoreTitle,
    account: screen.step === 'account' && screen.secret ? copy.showSecret : copy.accountTitle,
    move: screen.step === 'move' && screen.move.step === 'sent' ? copy.moveSuccess
      : screen.step === 'move' && screen.move.step === 'confirm' ? copy.moveConfirm : copy.moveTitle,
    cash: screen.step === 'cash' && screen.cash.step === 'completed' ? copy.cashCompleted : copy.cashOut,
  }[screen.step];
  const section = element('section');
  const heading = element('h1', title);
  heading.tabIndex = -1;
  section.append(heading);
  let updateScan: ((text: string) => void) | undefined;
  switch (screen.step) {
    case 'welcome':
      section.append(paragraph(copy.onlineWelcome), actionButton(copy.createKey, dispatch, 'create', true), actionButton(copy.restore, dispatch, 'restore'));
      if (screen.error) section.append(paragraph(screen.error, 'alert'));
      break;
    case 'storage-error':
      section.append(paragraph(copy.corruptOnlineStorage, 'alert'), actionButton(copy.restore, dispatch, 'restore', true));
      break;
    case 'backup': {
      const checkbox = element('input');
      checkbox.type = 'checkbox';
      const label = element('label');
      label.className = 'confirm-check';
      label.append(checkbox, copy.backupSaved);
      const next = actionButton(copy.continue, dispatch, 'backup-saved', true);
      next.disabled = true;
      checkbox.addEventListener('change', () => { next.disabled = !checkbox.checked; });
      section.append(paragraph(copy.backupInstruction), backupCard(screen.record.mnemonic, screen.code), label, next);
      break;
    }
    case 'restore': updateScan = drawRestore(section, screen, dispatch); break;
    case 'account':
      if (screen.error) section.append(paragraph(screen.error, 'alert'));
      if (screen.secret) drawSecret(section, screen.secret, dispatch);
      else drawAccount(section, model, dispatch);
      break;
    case 'move': drawMove(section, screen.move, model, dispatch); break;
    case 'cash': drawCash(section, screen.cash, config, dispatch); break;
  }
  const footer = element('footer');
  if (!model.persistent) footer.append(paragraph(copy.storageWarning));
  root.replaceChildren(section, ...(footer.childElementCount ? [footer] : []));
  if (focusHeading) heading.focus();
  return updateScan;
}
