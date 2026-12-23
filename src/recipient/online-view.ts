import { StrKey } from '@stellar/stellar-sdk/base';
import { fromStroops, toStroops } from '../core/network';
import type { CashOutState } from './cash-out';
import type { OnlineConfig } from './config';
import type { AccountBalance, Payment } from './horizon';
import type { LanguagePreference } from './language';
import { FEE_SHARE_XLM, moveFee, type PaymentMemo } from './move';
import type { RestoreState } from './restore';
import type { RecipientRecord } from './state';
import { copy as english, fill, strings, type CopyKey, type Language, type RecipientCopy } from './strings';
import { showWhereToPress } from './where-to-press';
import { backupCard, button, element, lead, localized, ltr, registrationCode, screenTop, textSize, warning, whatISigned, type Look } from './view';

export type AccountView =
  | { step: 'unavailable' | 'loading' | 'unopened' | 'error' }
  | { step: 'ready'; balance: AccountBalance; payments: Payment[] };

export interface MoveFields { destination: string; amount: string; memo: string }
export interface OnlineDraft {
  backupAcknowledged?: boolean;
  restoreWords?: string;
  move?: MoveFields;
  cashAmount?: string;
}

type MoveView =
  | { step: 'entry'; fields: MoveFields; error?: CopyKey }
  | { step: 'checking'; fields: MoveFields }
  | { step: 'confirm' | 'sending'; fields: MoveFields; shareFees: boolean }
  | { step: 'sent'; hash: string; shareFees: boolean }
  | { step: 'failed'; error: CopyKey };

export type Screen =
  | { step: 'welcome'; error?: CopyKey }
  | { step: 'storage-error' }
  | { step: 'backup'; record: RecipientRecord; code: string }
  | { step: 'restore'; restore: RestoreState; notice?: CopyKey; video?: HTMLVideoElement }
  | { step: 'account'; secret?: 'warning' | 'confirm' | { key: string; mnemonic: string }; error?: CopyKey }
  | { step: 'move'; move: MoveView }
  | { step: 'cash'; cash: CashOutState };

type ButtonAction = 'create' | 'backup-saved' | 'restore' | 'replace-review' | 'replace-confirm' | 'back' | 'camera' | 'stop-camera'
  | 'refresh' | 'show-secret' | 'review-secret' | 'confirm-secret' | 'hide-secret' | 'move' | 'move-send'
  | 'cash' | 'cash-send' | 'cash-cancel' | 'send-panel' | 'retry-registration' | PersonAction;

/** The two-tab demo: add a second person next to the saved one, or change who is shown. */
export type PersonAction = 'another-person' | 'first-person' | 'second-person';

/** The registration shown while the account is not open yet (online face). */
export type RegistrationPanel =
  | { step: 'preparing' | 'error' | 'needs-reference' }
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
  readyOffline?: boolean;
  offlineFailed?: boolean;
  needsReference?: boolean;
  person?: PersonAction;
  language?: LanguagePreference;
  draft?: OnlineDraft;
  /** Beside the panel in this browser: one person who makes a key and hands the registration over, and nothing else to choose. */
  practice?: boolean;
}

function drawRegistration(section: HTMLElement, registration: RegistrationPanel, dispatch: Dispatch, copy: RecipientCopy, practice = false): void {
  const title = element('h2', copy.registrationOnlineTitle);
  if (registration.step !== 'ready') {
    section.append(title);
    if (registration.step === 'preparing') section.append(loading(copy.preparing));
    else section.append(paragraph(registration.step === 'needs-reference' ? copy.registrationInternet : copy.preparationError, 'alert'),
      actionButton(copy.tryAgain, dispatch, 'retry-registration'));
    return;
  }
  const send = actionButton(copy.sendToPanel, dispatch, 'send-panel', practice ? 'primary' : 'plain');
  send.disabled = registration.handoff === 'sending';
  const status = registration.handoff === 'received'
    ? localized('p', copy.panelReceived, { code: registration.panelCode ?? registration.code })
    : paragraph({ idle: '', sending: copy.panelSending, rejected: copy.panelRejected, silent: copy.panelSilent }[registration.handoff]);
  status.setAttribute('role', registration.handoff === 'rejected' || registration.handoff === 'silent' ? 'alert' : 'status');
  status.className = `delivery delivery-${{ idle: 'idle', sending: 'sending', received: 'sent', rejected: 'failed', silent: 'failed' }[registration.handoff]}`;
  section.append(
    ...registrationCode(registration.token, registration.code, copy, 5), title, paragraph(copy.registrationOnlineIntro),
    ...(practice && registration.handoff === 'received' ? [] : [send]), status,
    whatISigned({ scope: copy.acceptUsdc, amount: copy.none, sender: copy.none }, registration.token, copy),
  );
}

type Dispatch = (action: OnlineAction) => void;

function actionButton(label: string, dispatch: Dispatch, type: ButtonAction, look: Look = 'plain'): HTMLButtonElement {
  return button(label, () => dispatch({ type }), look);
}

/** The only thing left to do on a screen that has nothing to decide. */
function onlyAction(label: string, dispatch: Dispatch, type: ButtonAction): HTMLButtonElement {
  const node = actionButton(label, dispatch, type, 'primary');
  node.className += ' closing';
  return node;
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

/** An amount set large. The number stands by itself, so that it can fill the width in any length. */
function largeAmount(copy: RecipientCopy, value: string, asset: string, className: string): HTMLParagraphElement {
  const line = ltr(element('p'));
  line.className = className;
  const number = element('b', value);
  // The width in figures. The point takes half the room of one.
  number.setAttribute('style', `--figures:${value.length - (value.includes('.') ? 0.5 : 0)}`);
  line.append(number, fill(copy.balance.replace('{value}', ''), { asset }));
  return line;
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
  const node = localized('p', text, { code });
  if (role) node.setAttribute('role', role);
  node.className = className;
  return node;
}

function link(label: string, href: string): HTMLAnchorElement {
  const result = element('a', label);
  result.href = href;
  result.target = '_blank';
  result.rel = 'noopener noreferrer';
  return result;
}

function txLink(config: OnlineConfig, hash: string, copy: RecipientCopy): HTMLAnchorElement | undefined {
  if (config.explorerTxUrl) return link(copy.transactionLink, config.explorerTxUrl + hash);
}

function appendTransaction(section: HTMLElement, config: OnlineConfig, hash: string, copy: RecipientCopy): void {
  const value = element('p');
  value.append(ltr(element('code', hash)));
  value.className = 'token';
  section.append(element('h2', copy.txHash), value);
  const explorer = txLink(config, hash, copy);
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

function amountField(config: OnlineConfig, input: HTMLInputElement, copy: RecipientCopy, value = '') {
  ltr(input).inputMode = 'decimal';
  const hint = localized('small', copy.amountDecimal);
  hint.id = 'amount-decimal';
  input.setAttribute('aria-describedby', hint.id);
  const label = field(fill(copy.transferAmount, { asset: config.usdcAssetCode }), input, value);
  label.className += ' amount';
  return [label, hint] as const;
}

function submitForm(label: string, submit: () => void, submitting = false) {
  const form = element('form');
  const submitButton = element('button', label);
  submitButton.type = 'submit';
  submitButton.className = `primary ${textSize(label)}`;
  submitButton.disabled = submitting;
  form.append(submitButton);
  form.addEventListener('submit', (event) => { event.preventDefault(); if (!submitting) submit(); });
  return { form, submitButton };
}

function drawRestore(
  section: HTMLElement, screen: Extract<Screen, { step: 'restore' }>, dispatch: Dispatch, copy: RecipientCopy, draft: OnlineDraft,
): ((key: CopyKey) => void) | undefined {
  const state = screen.restore;
  if (state.step === 'restored') {
    section.append(codeParagraph(copy.restoreCode, state.code, 'restore-code', 'status'), actionButton(copy.openAccount, dispatch, 'back', 'primary'));
    return;
  }
  const cancel = actionButton(copy.cancel, dispatch, 'back', 'row back');
  if (state.step === 'replace-warning') {
    section.append(warning(copy.replaceWarning), actionButton(copy.replaceReview, dispatch, 'replace-review', 'primary'), cancel);
    return;
  }
  if (state.step === 'replace-confirm') {
    if (state.replacesExisting) section.append(warning(copy.replaceFinalWarning));
    const address = ltr(paragraph(state.record.recipient));
    address.className = 'token';
    section.append(
      codeParagraph(copy.restoreReviewCode, state.code, 'restore-code'), element('h2', copy.accountAddress), address,
      actionButton(state.replacesExisting ? copy.replaceConfirm : copy.restoreConfirm, dispatch, 'replace-confirm', 'primary'), cancel,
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
  if (screen.video) {
    screen.video.setAttribute('aria-label', copy.cameraPreview);
    section.append(screen.video, actionButton(copy.stopCamera, dispatch, 'stop-camera'));
  }
  else section.append(actionButton(copy.restoreCamera, dispatch, 'camera'));
  const notice = paragraph(screen.notice ? copy[screen.notice] : '', 'status');
  notice.className = 'scan-notice';
  section.append(notice);
  const words = ltr(element('textarea'));
  words.rows = 3;
  const { form, submitButton } = submitForm(copy.restoreSubmit, () => dispatch({ type: 'words', value: words.value }));
  submitButton.before(field(copy.restoreWords, words, draft.restoreWords));
  words.lang = 'en';
  words.addEventListener('input', () => { draft.restoreWords = words.value; });
  if (state.invalid) submitButton.before(paragraph(copy.invalidBackup, 'alert'));
  section.append(form, cancel);
  return (key) => { notice.textContent = copy[key]; };
}

function drawAccount(section: HTMLElement, model: ViewModel, dispatch: Dispatch, copy: RecipientCopy, language: Language): void {
  const { account, config, code, record, cashEnabled, registration } = model;
  const refresh = actionButton(copy.refresh, dispatch, 'refresh');
  refresh.disabled = account.step === 'loading';
  const failed = account.step === 'error' && !registration;
  if (account.step === 'ready') {
    const xlm = localized('p', copy.spendableXlm, { value: displayAmount(account.balance.spendableXlm) });
    xlm.className = 'spendable';
    section.append(largeAmount(copy, displayAmount(account.balance.usdcBalance), config.usdcAssetCode, 'account-balance'), xlm);
    const pair = element('div');
    pair.className = `pair ${cashEnabled ? textSize(copy.move, copy.cashOut) : textSize(copy.move)}`;
    pair.append(actionButton(copy.move, dispatch, 'move'));
    if (cashEnabled) pair.append(actionButton(copy.cashOut, dispatch, 'cash'));
    section.append(pair);
    if (!cashEnabled) section.append(unavailable(copy));
    const head = element('div');
    head.className = 'list-head';
    head.append(element('h2', copy.payments), refresh);
    section.append(head);
    const list = element('ul');
    list.className = 'payments';
    for (const payment of account.payments) {
      const amount = localized('span', payment.direction === 'received' ? copy.paymentReceived : copy.paymentSent, {
        value: displayDecimal(payment.amount), asset: config.usdcAssetCode,
      });
      amount.className = 'payment-amount';
      const date = element('time', new Date(payment.date).toLocaleString(language, { numberingSystem: 'latn' }));
      date.dateTime = payment.date;
      const item = element('li');
      item.append(amount, date);
      const explorer = txLink(config, payment.hash, copy);
      if (explorer) item.append(explorer);
      list.append(item);
    }
    const none = paragraph(copy.noPayments);
    none.className = 'empty';
    section.append(list.childElementCount ? list : none);
  } else {
    if (registration) drawRegistration(section, registration, dispatch, copy, model.practice);
    if (account.step === 'unopened') section.append(paragraph(copy.accountNotOpen), codeParagraph(copy.askCode, code ?? '', 'ask-code'));
    else if (account.step === 'loading' && !registration) section.append(loading(copy.accountLoading));
    else if (failed) section.append(paragraph(copy.networkError, 'alert'));
    if (account.step !== 'unavailable' && (account.step !== 'error' || registration?.step === 'ready')) section.append(refresh);
    if (!cashEnabled) section.append(unavailable(copy));
  }
  if (record) {
    const details = element('details');
    const address = ltr(paragraph(record.recipient));
    address.className = 'token';
    details.append(element('summary', copy.accountAddress), address);
    section.append(rows(details, actionButton(copy.showSecret, dispatch, 'show-secret', 'row'), actionButton(copy.restore, dispatch, 'restore', 'row')));
  }
  if (failed) section.append(actionButton(copy.tryAgain, dispatch, 'refresh', 'primary'));
}

function unavailable(copy: RecipientCopy): HTMLParagraphElement {
  const note = paragraph(copy.cashOutUnavailable);
  note.className = 'aside';
  return note;
}

/** Lines that lead elsewhere, together at the foot of the screen. */
function rows(...lines: (HTMLElement | undefined)[]): HTMLElement {
  const group = element('div');
  group.className = 'rows';
  for (const line of lines) if (line) group.append(line);
  return group;
}

function drawSecret(
  section: HTMLElement, secret: NonNullable<Extract<Screen, { step: 'account' }>['secret']>, dispatch: Dispatch, copy: RecipientCopy,
): void {
  section.append(warning(copy.secretWarning));
  if (typeof secret === 'object') {
    const key = ltr(paragraph(secret.key));
    const words = ltr(paragraph(secret.mnemonic));
    words.lang = 'en';
    key.className = words.className = 'token';
    section.append(element('h2', copy.secretKey), key, element('h2', copy.secretWords), words, onlyAction(copy.hide, dispatch, 'hide-secret'));
  } else {
    const next = secret === 'warning' ? actionButton(copy.secretReview, dispatch, 'review-secret', 'primary')
      : actionButton(copy.secretConfirm, dispatch, 'confirm-secret', 'primary');
    section.append(next, actionButton(copy.cancel, dispatch, 'hide-secret', 'row back'));
  }
}

/** Where the payment goes and what it costs, one fact a line. */
function paymentDetails(
  section: HTMLElement, destination: string, fee: bigint, copy: RecipientCopy, memo?: Exclude<PaymentMemo, string>, note?: HTMLElement,
): void {
  const short = `${destination.slice(0, 6)}…${destination.slice(-6)}`;
  const full = element('details');
  const address = ltr(paragraph(destination));
  address.className = 'token';
  full.append(element('summary', copy.accountAddress), address);
  const memoTypes = { text: copy.memoText, id: copy.memoId, hash: copy.memoHash };
  const facts = element('div');
  facts.className = 'facts';
  facts.append(
    localized('p', copy.moveTarget, { address: short }), full,
    memo ? localized('p', copy.paymentMemo, { type: memoTypes[memo.type], value: memo.value }) : paragraph(copy.paymentNoMemo),
    localized('p', copy.moveFee, { value: displayAmount(fee) }),
  );
  if (note) facts.append(note);
  section.append(facts);
}

function drawMove(
  section: HTMLElement, move: MoveView, model: ViewModel, dispatch: Dispatch, copy: RecipientCopy, draft: OnlineDraft,
): void {
  const { config, account } = model;
  const back = () => actionButton(copy.backToAccount, dispatch, 'back', 'row back');
  if (move.step === 'entry' || move.step === 'checking') {
    const destination = ltr(element('input'));
    const amount = element('input');
    const memo = element('input');
    const busy = move.step === 'checking';
    const values = () => ({ destination: destination.value, amount: amount.value, memo: memo.value });
    const remember = () => { draft.move = values(); };
    const { form, submitButton } = submitForm(copy.reviewPayment, () => {
      const fields = values();
      draft.move = undefined;
      dispatch({ type: 'move-review', fields: { ...fields, destination: fields.destination.trim(), amount: fields.amount.trim() } });
    }, busy);
    destination.disabled = amount.disabled = memo.disabled = busy;
    const max = button(copy.max, () => {
      if (account.step === 'ready') {
        amount.value = displayAmount(account.balance.availableUsdc);
        remember();
      }
    });
    max.disabled = busy;
    const fields = busy ? move.fields : draft.move ?? move.fields;
    const [amountLabel, hint] = amountField(config, amount, copy, fields.amount);
    const line = element('div');
    line.className = 'amount-line';
    line.append(amountLabel, max);
    submitButton.before(field(copy.destination, destination, fields.destination), line, hint, field(copy.memo, memo, fields.memo));
    for (const input of [destination, amount, memo]) input.addEventListener('input', remember);
    if (move.step === 'entry' && move.error) submitButton.before(paragraph(copy[move.error], 'alert'));
    if (busy) submitButton.before(loading(copy.checkingPayment));
    section.append(form, back());
  } else if (move.step === 'confirm' || move.step === 'sending') {
    section.append(largeAmount(copy, displayDecimal(move.fields.amount), config.usdcAssetCode, 'payment-sum'));
    paymentDetails(section, move.fields.destination, moveFee(move.shareFees), copy,
      move.fields.memo ? { type: 'text', value: move.fields.memo } : undefined,
      move.shareFees ? localized('p', copy.moveShareAmount, { value: FEE_SHARE_XLM }) : undefined);
    const send = actionButton(copy.moveSend, dispatch, 'move-send', 'primary');
    if (move.step === 'sending') {
      send.disabled = true;
      section.append(loading(copy.submitting), send);
    } else section.append(send, back());
  } else {
    if (move.step === 'sent') {
      if (move.shareFees) section.append(localized('p', copy.moveShareAmount, { value: FEE_SHARE_XLM }));
      appendTransaction(section, config, move.hash, copy);
    } else if (move.step === 'failed') section.append(paragraph(copy[move.error], 'alert'));
    section.append(onlyAction(copy.backToAccount, dispatch, 'back'));
  }
}

function withdrawalUnit(asset?: string): string | undefined {
  if (!asset) return;
  if (asset === 'stellar:native') return 'XLM';
  const stellar = /^stellar:([a-zA-Z0-9]{1,12}):(G[A-Z2-7]{55})$/.exec(asset);
  if (stellar && StrKey.isValidEd25519PublicKey(stellar[2]!)) return stellar[1];
  return /^iso4217:([A-Z]{3})$/.exec(asset)?.[1];
}

const cashErrors = {
  timeout: 'cashTimeout', error: 'cashError', expired: 'cashExpired', refunded: 'cashRefunded',
  anchor: 'cashAnchorError', payment: 'paymentFailed',
} as const;

function drawCash(
  section: HTMLElement, cash: CashOutState, config: OnlineConfig, dispatch: Dispatch, copy: RecipientCopy, draft: OnlineDraft,
): void {
  const cancel = () => actionButton('hash' in cash && cash.hash ? copy.cashStopTracking : copy.cancel, dispatch, 'cash-cancel', 'row back');
  switch (cash.step) {
    case 'entry': {
      const input = element('input');
      const { form, submitButton } = submitForm(copy.continue, () => dispatch({ type: 'cash-start', value: input.value }));
      submitButton.before(...amountField(config, input, copy, draft.cashAmount));
      input.addEventListener('input', () => { draft.cashAmount = input.value; });
      const { minimum, maximum } = config.cashOutLimits;
      const range = localized('span', copy.cashRange, { minimum: displayAmount(minimum), maximum: displayAmount(maximum), asset: config.usdcAssetCode });
      const message = paragraph('', cash.invalid ? 'alert' : undefined);
      message.append(range);
      section.append(message, form, cancel());
      return;
    }
    case 'starting': section.append(loading(copy.cashStarting), cancel()); return;
    case 'waiting': case 'polling':
      section.append(loading(cash.hash ? copy.cashTracking : copy.cashWaiting));
      if (cash.retrying) section.append(paragraph(copy.cashRetrying, 'status'));
      if (!cash.hash) {
        const anchor = link(copy.cashOpenAnchor, cash.interactiveUrl);
        anchor.className = `primary ${textSize(copy.cashOpenAnchor)}`;
        section.append(anchor);
      }
      section.append(cancel());
      return;
    case 'confirm': case 'sending': {
      const sum = localized('p', copy.cashConfirm, { value: displayDecimal(cash.payment.amount), asset: config.usdcAssetCode });
      sum.className = 'lead';
      section.append(sum);
      paymentDetails(section, cash.payment.destination, moveFee(), copy, cash.payment.memo === undefined
        ? undefined : { type: cash.payment.memoType ?? 'text', value: cash.payment.memo });
      const send = actionButton(copy.moveSend, dispatch, 'cash-send', 'primary');
      if (cash.step === 'sending') {
        send.disabled = true;
        section.append(loading(copy.submitting), send);
      } else section.append(send, cancel());
      return;
    }
    case 'completed':
      if (cash.amountOut) {
        const asset = withdrawalUnit(cash.amountOutAsset);
        const template = asset ? copy.cashAmountOut : copy.cashAmountOut.replace(' {asset}', '');
        section.append(localized('p', template, { value: displayDecimal(cash.amountOut), asset: asset ?? '' }));
      }
      break;
    case 'failed': section.append(paragraph(copy[cash.message ?? cashErrors[cash.error]], 'alert')); break;
    case 'cancelled': section.append(paragraph(cash.hash ? copy.cashTrackingStopped : copy.cashCancelled, 'status')); break;
  }
  if (cash.hash) appendTransaction(section, config, cash.hash, copy);
  section.append(onlyAction(copy.backToAccount, dispatch, 'back'));
}

/** How far this person has come: a key, a saved backup, a registration to show, an open account. */
function stepOf(screen: Screen, account: AccountView): number {
  switch (screen.step) {
    case 'welcome': case 'storage-error': return 1;
    case 'backup': case 'restore': return 2;
    case 'account': return account.step === 'ready' ? 4 : 3;
    default: return 4;
  }
}

export function drawOnline(root: HTMLElement, model: ViewModel, dispatch: Dispatch, focusHeading: boolean) {
  const { screen, config, language, draft = {} } = model;
  const copy = language ? strings[language.language] : english;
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
  // Where the screen is only named after the programme, its name stands at the top and a sentence takes the heading's place.
  const named = screen.step === 'welcome' || screen.step === 'storage-error';
  section.append(...screenTop(named ? heading : element('b', config.programName), stepOf(screen, model.account), language));
  if (!named) section.append(heading);

  const footer = element('footer');
  if (model.readyOffline) {
    const ready = paragraph(copy.readyOffline, 'status');
    ready.className = 'ready';
    footer.append(ready);
  } else if (model.offlineFailed) footer.append(paragraph(copy.offlineFailed, 'status'));
  else if (model.needsReference && !model.registration) footer.append(paragraph(copy.registrationInternet, 'status'));
  if (!model.persistent) footer.append(paragraph(copy.storageWarning));
  const person = model.person && actionButton(
    { 'another-person': copy.registerAnother, 'first-person': copy.firstPerson, 'second-person': copy.secondPerson }[model.person],
    dispatch, model.person, model.person === 'first-person' ? 'row back' : 'row',
  );

  let updateScan: ((key: CopyKey) => void) | undefined;
  switch (screen.step) {
    case 'welcome':
      section.append(lead(copy.onlineWelcome));
      if (screen.error) section.append(paragraph(copy[screen.error], 'alert'));
      if (footer.childElementCount) section.append(footer);
      if (!model.practice) section.append(rows(actionButton(copy.restore, dispatch, 'restore', 'row'), person));
      section.append(actionButton(copy.createKey, dispatch, 'create', 'primary'));
      break;
    case 'storage-error':
      section.append(paragraph(copy.corruptOnlineStorage, 'alert'));
      if (person) section.append(rows(person));
      section.append(actionButton(copy.restore, dispatch, 'restore', 'primary'));
      break;
    case 'backup': {
      const checkbox = element('input');
      checkbox.type = 'checkbox';
      checkbox.checked = draft.backupAcknowledged ?? false;
      const label = element('label');
      label.className = 'confirm-check';
      label.append(checkbox, copy.backupSaved);
      const next = actionButton(copy.continue, dispatch, 'backup-saved', 'primary');
      next.disabled = !checkbox.checked;
      checkbox.addEventListener('change', () => {
        draft.backupAcknowledged = checkbox.checked;
        next.disabled = !checkbox.checked;
        showWhereToPress(root, 'backup', language?.language ?? 'en');
      });
      const card = backupCard(screen.record.mnemonic, screen.code, language?.language ?? 'en');
      section.append(warning(copy.backupWarning), paragraph(copy.backupInstruction), card, label, next);
      if (person) section.append(rows(person));
      break;
    }
    case 'restore':
      if (screen.restore.step === 'restored') heading.className = 'success';
      updateScan = drawRestore(section, screen, dispatch, copy, draft);
      break;
    case 'account':
      if (screen.error) section.append(paragraph(copy[screen.error], 'alert'));
      if (screen.secret) drawSecret(section, screen.secret, dispatch, copy);
      else {
        if (model.registration?.step === 'ready' && model.account.step !== 'ready') heading.className = 'small';
        drawAccount(section, model, dispatch, copy, language?.language ?? 'en');
      }
      if (person) section.append(rows(person));
      break;
    case 'move':
      if (screen.move.step === 'sent') heading.className = 'success';
      drawMove(section, screen.move, model, dispatch, copy, draft);
      break;
    case 'cash':
      if (screen.cash.step === 'completed') heading.className = 'success';
      drawCash(section, screen.cash, config, dispatch, copy, draft);
      break;
  }
  if (screen.step !== 'welcome' && footer.childElementCount) section.append(footer);
  root.replaceChildren(section);
  if (focusHeading) heading.focus();
  return updateScan;
}
