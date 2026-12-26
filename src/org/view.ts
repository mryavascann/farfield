/**
 * Organisation panel DOM. Draws the whole page from the state and the in-memory UI model;
 * every input has a stable id so focus and typing survive a redraw.
 */
import qrcode from 'qrcode-generator';
import { PRODUCT_NAME, RECORDED_PAGE, REPO_URL, SITE_URL } from '../core/brand';
import type { Claim } from '../core/disburser';
import { MAX_OPENINGS_PER_TX } from '../core/limits';
import { toStroops } from '../core/network';
import { SETUP_STEPS, SETUP_STEP_SECONDS, remainingSetupSeconds, type SetupStepId } from '../core/org-setup';
import { explorerContractUrl, type PanelConfig } from './config';
import type { Counters, LedgerReference } from './chain';
import {
  byStatus,
  canCompare,
  confirmedMissing,
  displayUsdc,
  latestPayment,
  ledgerTime,
  openStep,
  openingCapacity,
  paymentTotal,
  programmeNumbers,
  setupComplete,
  shortAddress,
  shortHash,
  type OrgState,
  type Registration,
  type Step,
} from './model';
import { countPayments } from './payment-report';
import { copy, fill, setupTransactionLabel, setupTransactionsSummary, trancheCount, validUntilLine } from './strings';

export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';
export type Notice = { text: string; kind: 'status' | 'alert' };

export type OpeningEffects = { amount: string } | { warning: string };
type ResultRow = { code: string } & OpeningEffects;

export interface ResultBlock {
  title: string;
  hash?: string;
  rows: ResultRow[];
  error?: string;
  checking?: boolean;
}

export const STEPS: readonly Step[] = ['register', 'approve', 'pay'];
export type View = Step | 'compare';

/** The step in the address. `#manager` is what Pay was called in links from before. */
function viewInAddress(): View | undefined {
  const name = location.hash.slice(1);
  return name === 'manager' ? 'pay' : ([...STEPS, 'compare'] as View[]).find((view) => view === name);
}

export interface Ui {
  view: View;
  setupRunning: boolean;
  stepStatus: Partial<Record<SetupStepId, StepStatus>>;
  resetPending: boolean;
  recovery?: Notice & { hash: string };
  /** The live network stopped the last step: point to the recorded run. */
  networkTrouble?: boolean;
  /** The test network was reset: nothing here can go on. */
  gone?: boolean;
  /** The amount for everyone while it is being typed and is not one yet. */
  amountDraft?: string;
  accountStatus: Record<string, 'checking' | 'open' | 'missing' | 'error'>;
  notice?: Notice;
  pasteDraft?: string;
  /** The person brought forward on Approve; otherwise whoever came first. */
  front?: string;
  inboxError: boolean;
  camera: { state: 'off' | 'starting' | 'on'; video?: HTMLVideoElement; error?: string };
  refDrafts: Record<string, string>;
  refErrors: Record<string, string>;
  counters: { state: 'idle' | 'loading' | 'ready' | 'error'; data?: Counters; error?: string; at?: Date };
  amountDrafts: Record<string, string>;
  amountErrors: Record<string, string>;
  selected: Set<string>;
  sending: boolean;
  submitting: boolean;
  selectionError?: string;
  results: ResultBlock[];
  claims: Record<string, Claim | null>;
  trancheDrafts: Record<string, string>;
  /** Who of the paid gets the next payment together. Nobody, until somebody chooses them. */
  again: Set<string>;
  againError?: string;
  rowBusy: Record<string, boolean>;
  rowMessages: Record<string, Notice & { hash?: string }>;
  unbindPending: Set<string>;
  compareTarget?: string;
  compareBusy: 'today' | 'farfield' | null;
  compareResult?: { recipient: string; effects?: OpeningEffects };
  compareError?: string;
  /** Progress or outcome of the last payment export. */
  report?: Notice | 'reading';
  /** The payment that was asked for last did not go out. */
  notPaid?: boolean;
  /** Where a payment was just refused with the test money spent: on Pay, in the comparison or in a paid person's row. */
  spentAt?: string;
  ledgerRef?: LedgerReference;
}

export function initialUi(state: OrgState | null): Ui {
  return {
    view: viewInAddress() ?? openStep(state),
    setupRunning: false,
    stepStatus: {},
    resetPending: false,
    accountStatus: {},
    inboxError: false,
    camera: { state: 'off' },
    refDrafts: {},
    refErrors: {},
    counters: { state: 'idle' },
    amountDrafts: {},
    amountErrors: {},
    // Whoever is approved is there to be paid.
    selected: new Set(state ? byStatus(state, 'attested').map((r) => r.recipient) : []),
    sending: false,
    submitting: false,
    results: [],
    claims: {},
    trancheDrafts: {},
    again: new Set(),
    rowBusy: {},
    rowMessages: {},
    unbindPending: new Set(),
    compareBusy: null,
  };
}

export interface Handlers {
  startSetup(): void;
  requestReset(): void;
  cancelReset(): void;
  reload(): void;
  confirmReset(): void;
  showView(view: View): void;
  /** From the header, which stays where it is: the screen below can be pressed at once. */
  openStep(view: View): void;
  openPractice(): void;
  newPractice(): void;
  /** Put the practice phone away and show the code a phone of their own scans. */
  realPhone(): void;
  nextPerson(): void;
  bringForward(recipient: string): void;
  pasteDraft(text: string): void;
  paste(text: string): void;
  startCamera(): void;
  stopCamera(): void;
  refDraft(recipient: string, value: string): void;
  attest(recipient: string): void;
  /** Another code is on their phone. */
  wrongCode(recipient: string): void;
  remove(recipient: string): void;
  refresh(): void;
  sharedAmount(value: string): void;
  amountDraft(recipient: string, value: string): void;
  toggle(recipient: string, on: boolean): void;
  toggleAll(on: boolean): void;
  sendSelected(): void;
  trancheDraft(recipient: string, value: string): void;
  payTranche(recipient: string): void;
  toggleAgain(recipient: string, on: boolean): void;
  toggleAllAgain(on: boolean): void;
  payChosen(): void;
  requestUnbind(recipient: string): void;
  cancelUnbind(recipient: string): void;
  confirmUnbind(recipient: string): void;
  exportPayments(): void;
  compareTarget(recipient: string): void;
  compareToday(): void;
  compareFarfield(): void;
}

export interface ViewModel {
  config: PanelConfig;
  state: OrgState | null;
  ui: Ui;
  storageOk: boolean;
  storageError?: string;
  /** Loading the page again brings back what is saved. */
  reloadHelps?: boolean;
  /** The phone beside the panel, the code of its person once the panel has them, and what is left to do until they are paid. */
  practice?: { open: boolean; registered?: string; owed?: 'approve' | 'pay' };
}

/** Nothing can be deleted while a payment is under way. On a network that was reset there is nobody left to send it. */
export const resetBusy = (ui: Ui, state: OrgState | null) => writeBusy(ui, ui.gone && state ? { ...state, pending: undefined } : state);

export function writeBusy(ui: Ui, state: OrgState | null): boolean {
  return ui.setupRunning || ui.sending || !!ui.compareBusy || Object.values(ui.rowBusy).some(Boolean) || !!state?.pending;
}

// ---------------------------------------------------------------- helpers

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (className) n.className = className;
  return n;
}

function btn(text: string, onClick: () => void, opts: { primary?: boolean; disabled?: boolean; id?: string; danger?: boolean } = {}): HTMLButtonElement {
  const b = el('button', text);
  b.type = 'button';
  if (opts.primary) b.classList.add('primary');
  if (opts.danger) b.classList.add('danger');
  if (opts.id) b.id = opts.id;
  b.disabled = !!opts.disabled;
  b.addEventListener('click', (e) => { if (!secondClick(e)) onClick(); });
  return b;
}

/**
 * One press, one decision. After it the page changes, and the second click of a double click, or an
 * Enter key that is still held down, would press whatever comes to lie there.
 */
const secondClick = (e: MouseEvent) => e.detail > 1;

function submitOnce(form: HTMLFormElement, onSubmit: () => void): void {
  form.addEventListener('click', (e) => { if (secondClick(e)) e.preventDefault(); });
  form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.repeat) e.preventDefault(); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    onSubmit();
  });
}

/** A closed part of the page that stays as the person left it when the page is drawn again. */
function disclosure(id: string, summary: string, content: Array<HTMLElement | null>, open = false): HTMLDetailsElement {
  const box = el('details');
  box.id = id;
  box.open = open || ((document.getElementById(id) as HTMLDetailsElement | null)?.open ?? false);
  box.append(el('summary', summary), ...content.filter((node): node is HTMLElement => !!node));
  return box;
}

const hidden = (text: string) => el('span', text, 'visually-hidden');

function para(text: string, role?: 'status' | 'alert', className?: string): HTMLParagraphElement {
  const p = el('p', text, className);
  if (role) p.setAttribute('role', role);
  return p;
}

function notice(n: Notice | undefined): HTMLParagraphElement | null {
  if (!n) return null;
  return para(n.text, n.kind, n.kind === 'alert' ? 'notice error' : 'notice');
}

/** Append `text` to `node`, with the first `code` in it set in the shared code style. */
function withCode(node: HTMLElement, text: string, code: string): void {
  const at = text.indexOf(code);
  if (at < 0) node.append(text);
  else node.append(text.slice(0, at), el('strong', code, 'code'), text.slice(at + code.length));
}

function link(text: string, href: string): HTMLAnchorElement {
  const a = el('a', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function txLink(config: PanelConfig, hash: string, text = shortHash(hash)): HTMLAnchorElement {
  const a = link(text, config.explorerTxUrl + hash);
  a.className = 'hash';
  a.title = hash;
  return a;
}

function appendOpeningEffects(container: HTMLElement, effects: OpeningEffects, config: PanelConfig, hash: string): void {
  if ('warning' in effects) {
    container.append(para(effects.warning));
  } else {
    const list = el('ul', undefined, 'effects');
    for (const effect of [copy.effectAccount, copy.effectTrustline, fill(copy.effectCredit, { amount: effects.amount })]) {
      list.append(el('li', effect));
    }
    container.append(list, para(copy.effectSummary, undefined, 'effect-summary'));
  }
  container.append(txLink(config, hash, copy.viewTransaction));
}

/** Safe id fragment for a G... address. */
const idFor = (prefix: string, recipient: string) => `${prefix}-${recipient}`;

function field(id: string, label: string, input: HTMLInputElement | HTMLTextAreaElement, hint?: string): HTMLDivElement {
  const wrap = el('div', undefined, 'field');
  const l = el('label', label);
  l.htmlFor = id;
  input.id = id;
  wrap.append(l, input);
  if (hint) {
    const h = para(hint, undefined, 'hint');
    h.id = `${id}-hint`;
    input.setAttribute('aria-describedby', h.id);
    wrap.append(h);
  }
  return wrap;
}

function textInput(value: string, onInput: (v: string) => void, invalid = false): HTMLInputElement {
  const i = el('input');
  i.type = 'text';
  i.value = value;
  i.autocomplete = 'off';
  i.spellcheck = false;
  if (invalid) i.setAttribute('aria-invalid', 'true');
  i.addEventListener('input', () => onInput(i.value));
  return i;
}

/** Amounts are set as large as their place allows; a longer one gets smaller figures instead of being cut. */
function amountInput(value: string, onInput: (v: string) => void, invalid = false): HTMLInputElement {
  const i = textInput(value, (v) => { fitAmount(i); onInput(v); }, invalid);
  i.inputMode = 'decimal';
  fitAmount(i);
  return i;
}
const fitAmount = (i: HTMLInputElement) => { i.className = i.value.length > 9 ? 'long' : i.value.length > 6 ? 'medium' : ''; };

function errorFor(input: HTMLElement, id: string, text: string | undefined): HTMLParagraphElement | null {
  if (!text) return null;
  const p = para(text, undefined, 'field-error');
  p.id = `${id}-error`;
  const prev = input.getAttribute('aria-describedby');
  input.setAttribute('aria-describedby', prev ? `${prev} ${p.id}` : p.id);
  return p;
}

function estimateDate(ledger: number, ref: LedgerReference | undefined): string | undefined {
  if (!ref) return undefined;
  return ledgerTime(ledger, ref).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
}

// ---------------------------------------------------------------- page

const siteUrl = (config: PanelConfig, page: string) => (config.served === 'hosted' ? page : `${SITE_URL}/${page}`);

/** Nothing else is asked for while the setup has stopped or a reset waits for its answer. */
const stopped = ({ state, ui }: ViewModel) => ui.resetPending || (!!state?.setup.error && !ui.setupRunning && !setupComplete(state));

/** Somebody is to register in the practice phone: the work is there now, not on the page. */
export const phonesTurn = (vm: ViewModel): boolean =>
  vm.storageOk && vm.ui.view === 'register' && !!vm.practice?.open && !vm.practice.registered && !stopped(vm);

/** The person to approve now: the one brought forward, or whoever came first. */
function inFront(state: OrgState, ui: Ui): Registration | undefined {
  const received = byStatus(state, 'received');
  return received.find((r) => r.recipient === ui.front) ?? received[0];
}

/** Which screen this is: another name means that other buttons lie where the last ones were. */
export function screenOf({ state, ui, practice }: ViewModel): string {
  if (!state) return 'start';
  switch (ui.view) {
    case 'register': return `register/${!practice?.open ? '' : practice.registered ? 'done' : 'phone'}`;
    case 'approve': return `approve/${inFront(state, ui)?.recipient ?? ''}`;
    case 'pay': return `pay/${byStatus(state, 'attested').length ? 'amount' : byStatus(state, 'paid').length ? 'paid' : ''}`;
    default: return ui.view;
  }
}

const heading = (view: View | 'start', text: string) => {
  const h2 = el('h2', text);
  h2.id = `${view}-title`;
  h2.tabIndex = -1;
  return h2;
};

/** Draws the page and returns the one thing to press on it, if there is one. */
export function drawPanel(root: HTMLElement, vm: ViewModel, h: Handlers): HTMLElement | null {
  const active = document.activeElement as HTMLInputElement | null;
  const focusId = active?.id;
  const selection = active && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;

  const { state, ui } = vm;
  const sheet = el('div', undefined, 'panel-sheet');
  if (!vm.storageOk) {
    sheet.append(para(vm.storageError ?? copy.storageError, 'alert', 'notice error'));
    const reload = vm.reloadHelps ? btn(copy.reload, h.reload, { id: 'storage-reload', primary: true }) : null;
    if (reload) sheet.append(reload);
    root.replaceChildren(drawHeader(vm, h), sheet);
    return reload;
  }
  if (ui.gone) {
    const asked = drawResetConfirm(vm, h);
    sheet.append(para(copy.organisationGone, 'alert', 'notice error'), asked ?? newOrganisation(vm, h));
    root.replaceChildren(drawHeader(vm, h), sheet);
    return root.querySelector<HTMLElement>('.primary:not(:disabled)');
  }
  const pending = ui.submitting ? undefined : state?.pending;
  const result = pending ? {
    text: fill(copy.pendingCodes, { codes: pending.items.map((it) => state?.registrations.find((r) => r.recipient === it.recipient)?.addressCode).join(', ') }),
    kind: 'status' as const, hash: pending.hash,
  } : ui.recovery;
  if (result) {
    const p = notice(result)!;
    p.append(' ', txLink(vm.config, result.hash));
    sheet.append(p);
  }
  if (ui.networkTrouble) {
    const p = para(`${copy.recordedRun} `, 'status', 'notice recorded-run');
    p.append(link(copy.recordedRunLink, siteUrl(vm.config, RECORDED_PAGE)));
    sheet.append(p);
  }
  const reset = drawResetConfirm(vm, h);
  if (reset) sheet.append(reset);
  const said = notice(ui.notice);
  if (said) sheet.append(said);
  sheet.append(!state ? drawStart(vm, h) : { register: drawRegister, approve: drawApprove, pay: drawPay, compare: drawCompare }[ui.view](vm, h));
  const setup = drawSetup(vm, h);
  root.replaceChildren(drawHeader(vm, h), ...(setup ? [setup] : []), sheet);

  if (focusId) {
    const again = document.getElementById(focusId) as HTMLInputElement | null;
    // A button that is gone or waits leaves the keyboard at the title of the screen, not at the top of the page.
    if (!again || again.disabled) document.getElementById(`${ui.view}-title`)?.focus({ preventScroll: true });
    else if (again !== document.activeElement) {
      again.focus({ preventScroll: true });
      if (selection && 'setSelectionRange' in again && typeof selection[0] === 'number') {
        try {
          again.setSelectionRange(selection[0], selection[1] ?? selection[0]);
        } catch {
          /* not a text field */
        }
      }
    }
  }
  return root.querySelector<HTMLElement>('.primary:not(:disabled)');
}

function drawHeader(vm: ViewModel, h: Handlers): HTMLElement {
  const { state, ui, config } = vm;
  const header = el('header', undefined, 'panel-header');
  const title = el('h1');
  const brand = el('b', PRODUCT_NAME);
  if (config.served === 'hosted') {
    const home = el('a');
    home.href = './';
    home.append(brand);
    title.append(home);
  } else title.append(brand);
  title.append(' ', el('span', copy.testnet, 'badge'));
  header.append(title);
  if (state && vm.storageOk) {
    const nav = el('nav', undefined, 'panel-steps');
    nav.setAttribute('aria-label', copy.stepsLabel);
    const waiting: Partial<Record<Step, number>> = { approve: byStatus(state, 'received').length, pay: byStatus(state, 'attested').length };
    for (const [i, step] of STEPS.entries()) {
      const b = btn('', () => h.openStep(step), { id: `step-${step}` });
      b.append(el('span', String(i + 1), 'step-number'), el('span', copy.stepNames[step], 'step-name'));
      const count = waiting[step];
      if (count) {
        const mark = el('span', String(count), 'step-count');
        mark.setAttribute('aria-hidden', 'true');
        b.append(mark, hidden(`, ${fill(copy.waitingCount, { count })}`));
      }
      if (ui.view === step) b.setAttribute('aria-current', 'step');
      nav.append(b);
    }
    header.append(nav);
  }
  header.append(drawMenu(vm, h));
  return header;
}

function drawMenu(vm: ViewModel, h: Handlers): HTMLElement {
  const { state, ui, config } = vm;
  const list = el('div', undefined, 'menu-list');
  list.append(link(copy.howItWorks, siteUrl(config, 'details.html')), link(copy.recordedRunLink, siteUrl(config, RECORDED_PAGE)));
  // The laptop's own copy is used where there may be no internet.
  if (config.served === 'hosted' && REPO_URL) list.append(link(copy.codeLink, REPO_URL));
  if (state && vm.storageOk) {
    list.append(btn(copy.compareLink, () => h.openStep('compare'), { id: 'open-compare' }));
    if (state.setup.contractId) list.append(link(copy.contractLink, explorerContractUrl(config, state.setup.contractId)));
    if (setupComplete(state) && Object.keys(state.setup.txs).length) list.append(setupTransactions(vm));
    if (!ui.setupRunning) list.append(btn(copy.reset, h.requestReset, { id: 'reset', disabled: resetBusy(ui, state) || ui.resetPending }));
  }
  list.append(para(copy.keysNote, undefined, 'keys-note'));
  const menu = disclosure('menu', copy.menu, [list]);
  menu.className = 'menu';
  return menu;
}

function setupTransactions({ state, config }: ViewModel): HTMLElement {
  const txs = Object.entries(state!.setup.txs);
  const list = el('ul', undefined, 'tx-list');
  for (const [id, hash] of txs) {
    const li = el('li', `${setupTransactionLabel(id)}: `);
    li.append(txLink(config, hash));
    list.append(li);
  }
  return disclosure('setup-transactions', setupTransactionsSummary(txs.length), [list]);
}

function drawResetConfirm({ state, ui }: ViewModel, h: Handlers): HTMLElement | null {
  if (!state || !ui.resetPending || ui.setupRunning) return null;
  const box = el('div', undefined, 'confirm');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', copy.reset);
  box.append(para(ui.gone ? copy.resetWarning : `${copy.resetWarning} ${copy.contractStays}`), btn(copy.resetConfirm, h.confirmReset, { danger: true, id: 'reset-confirm', disabled: resetBusy(ui, state) }),
    btn(copy.cancel, h.cancelReset, { id: 'reset-cancel' }));
  return box;
}

// ---------------------------------------------------------------- first visit and setup

function drawStart(vm: ViewModel, h: Handlers): HTMLElement {
  const section = el('section', undefined, 'start');
  section.setAttribute('aria-labelledby', 'start-title');
  const title = heading('start', '');
  copy.startTitle.forEach((line, i) => title.append(...(i ? [' '] : []), el('span', line)));
  section.append(title, para(copy.startText, undefined, 'lead'),
    btn(copy.setupStart, h.startSetup, { primary: true, id: 'setup-start', disabled: vm.ui.setupRunning }),
    para(copy.startNote, undefined, 'small'), disclosure('start-details', copy.details, [para(copy.setupIntro, undefined, 'hint')]));
  return section;
}

/** The setup runs behind the first steps: a line and the time left, and only an error asks for attention. */
function drawSetup(vm: ViewModel, h: Handlers): HTMLElement | null {
  const { state, ui } = vm;
  if (!state) return null;
  if (setupComplete(state)) return para(copy.setupDone, 'status', 'visually-hidden');
  const { done, error } = state.setup;
  const section = el('section', undefined, 'setup');
  section.id = 'setup';
  section.setAttribute('aria-label', copy.setupTitle);
  const list = el('ol', undefined, 'steps');
  let finished = 0;
  for (const step of SETUP_STEPS) {
    const status: StepStatus = ui.stepStatus[step] ?? (done.includes(step) ? 'done' : error?.step === step ? 'failed' : 'pending');
    if (status === 'done' || status === 'skipped') finished++;
    const li = el('li', undefined, `step step-${status}`);
    li.append(el('span', copy.steps[step], 'step-label'), ' ');
    const statusText = {
      pending: copy.stepPending, running: copy.stepRunning, done: copy.stepDone, failed: copy.stepFailed, skipped: copy.stepSkipped,
    }[status];
    li.append(el('span', `${statusText}${status === 'pending' || status === 'running' ? ` · ${fill(copy.stepSeconds, { seconds: SETUP_STEP_SECONDS[step] })}` : ''}`, 'step-status'));
    list.append(li);
  }
  const bar = el('div', undefined, 'setup-progress');
  bar.setAttribute('aria-hidden', 'true');
  const fillBar = el('span');
  fillBar.style.width = `${Math.round((finished / SETUP_STEPS.length) * 100)}%`;
  bar.append(fillBar);
  section.append(bar);
  if (error && !ui.setupRunning) {
    section.classList.add('setup-stopped');
    section.append(para(fill(copy.setupFailed, { step: copy.steps[error.step], message: error.message }), 'alert', 'notice error'),
      btn(copy.setupRetry, h.startSetup, { primary: !ui.resetPending, id: 'setup-retry' }), para(copy.setupRetryNote, undefined, 'hint'));
  } else section.append(para(fill(copy.setupRunning, { seconds: remainingSetupSeconds(done) }), 'status', 'loading'));
  section.append(disclosure('setup-details', copy.details, [list, ...(Object.keys(state.setup.txs).length ? [setupTransactions(vm)] : [])]));
  return section;
}

/** Under a button that waits for the setup. The time left stands at the top, once. */
const opensItself = () => para(copy.opensItself, undefined, 'hint ready-in');

// ---------------------------------------------------------------- register

const qrImages = new Map<string, string>();

function phoneQr(url: string): HTMLElement {
  let source = qrImages.get(url);
  if (!source) {
    const qr = qrcode(0, 'M');
    qr.addData(url, 'Byte');
    qr.make();
    const cell = 12;
    source = qr.createDataURL(cell, 4 * cell);
    qrImages.set(url, source);
  }
  const image = el('img');
  image.src = source;
  image.alt = fill(copy.phoneQr, { url });
  image.className = 'phone-qr';
  const figure = el('figure', undefined, 'phone-address');
  figure.append(image, el('figcaption', url.replace(/^https:\/\//, '')));
  return figure;
}

/** What happens on their phone, in three small drawings. */
const PHONE_DRAWINGS = {
  page: '<path class="ink" d="M15 21h26M15 29h26M15 37h16"/><rect class="sun" x="14" y="66" width="28" height="12" rx="3"/>',
  wifi: '<path class="ink" d="M13 46a21 21 0 0 1 30 0M18.500 52.500a13.500 13.500 0 0 1 19 0"/><circle class="dot" cx="28" cy="60" r="3.500"/>',
  noSignal: '<path class="faint" d="M13 44h6v8h-6zM21 38h6v14h-6zM29 31h6v21h-6zM37 24h6v28h-6z"/><path class="ink" d="M13 24l30 28"/><rect class="sun" x="14" y="66" width="28" height="12" rx="3"/>',
  code: '<rect class="sun" x="12" y="27" width="32" height="32" rx="2"/><path class="dot" d="M16 31h8v8h-8zM32 31h8v8h-8zM16 47h8v8h-8zM28 43h4v4h-4zM34 45h6v4h-6zM30 51h4v4h-4zM36 52h4v3h-4zM26 31h3v6h-3z"/><path class="ink" d="M16 68h24"/>',
};
const PICTURES = { hosted: ['page', 'noSignal', 'code'], kiosk: ['wifi', 'page', 'code'] } as const;

function pictures(served: PanelConfig['served']): HTMLElement {
  const list = el('ol', undefined, 'phone-pictures');
  PICTURES[served].forEach((drawing, i) => {
    const li = el('li');
    const picture = el('span', undefined, 'phone-picture');
    picture.setAttribute('aria-hidden', 'true');
    picture.innerHTML = `<svg viewBox="0 0 56 92"><rect class="phone" x="4" y="3" width="48" height="86" rx="8"/>${PHONE_DRAWINGS[drawing]}</svg>`;
    li.append(picture, el('span', copy.pictures[served][i]));
    list.append(li);
  });
  return list;
}

/** The way on from the practice phone, once its person is paid. */
const realPhone = (h: Handlers) => btn(copy.realPhone, h.realPhone, { id: 'real-phone' });

function drawRegister(vm: ViewModel, h: Handlers): HTMLElement {
  const { ui, config, practice } = vm;
  const section = el('section', undefined, 'register');
  section.setAttribute('aria-labelledby', 'register-title');
  if (practice?.open) {
    // The phone beside it is the one thing to use now.
    section.classList.add('at-the-phone');
    section.append(heading('register', practice.registered ? copy.practiceDone : copy.practiceTitle));
    if (practice.registered && practice.owed) {
      // Their key is in this phone only. It stays there until the money has come.
      const { owed } = practice;
      const line = para('', undefined, 'lead');
      withCode(line, fill(copy.practiceOwed, { code: practice.registered }), practice.registered);
      section.append(line, btn(owed === 'pay' ? copy.goPay : copy.goApprove, () => h.showView(owed), { primary: !stopped(vm), id: `go-${owed}` }));
    } else if (practice.registered) section.append(btn(copy.practiceNew, h.newPractice, { primary: !stopped(vm), id: 'practice-new' }), realPhone(h));
    else section.append(para(copy.practiceText, undefined, 'lead'));
    return section;
  }

  const recipientPage = config.served === 'hosted' ? config.recipientUrl ?? 'recipient.html' : '/';
  const [first, ...other] = config.served === 'hosted' ? [new URL(recipientPage, location.href).href] : config.recipientUrls;
  if (first) section.append(phoneQr(first));
  else section.append(para(copy.phoneNoAddress, undefined, 'phone-address empty'));

  const side = el('div', undefined, 'register-side');
  side.append(heading('register', copy.registerTitle), pictures(config.served));
  if (config.served === 'kiosk') side.append(para(copy.inboxKiosk, undefined, 'arrives'));
  if (ui.inboxError) side.append(para(copy.inboxKioskError, 'status', 'notice'));
  const cam = el('div', undefined, ui.camera.state === 'off' ? 'camera' : 'camera camera-open');
  // Phones on the kiosk's own network hand their code over by themselves. Elsewhere the camera reads it, but
  // until somebody has registered, whoever tries the page may have no second phone to hold in front of it.
  const main = config.served === 'kiosk' || ui.camera.state !== 'off' ? null : vm.state?.registrations.length ? 'scan' : 'practice';
  if (ui.camera.state === 'off') cam.append(btn(copy.scan, h.startCamera, { id: 'scan-start', primary: main === 'scan' && !stopped(vm) }));
  else {
    if (ui.camera.video) cam.append(ui.camera.video);
    cam.append(para(ui.camera.state === 'starting' ? copy.scanStarting : copy.scanHint, 'status', ui.camera.state === 'starting' ? 'loading' : 'hint'), btn(copy.scanStop, h.stopCamera, { id: 'scan-stop' }));
  }
  if (ui.camera.error) cam.append(para(ui.camera.error, 'alert', 'notice error'));
  const open = btn(copy.practiceOpen, h.openPractice, { id: 'practice-open', primary: main === 'practice' && !stopped(vm) });
  side.append(...(main === 'practice' ? [open, cam] : [cam, open]));

  const form = el('form', undefined, 'paste');
  const area = el('textarea');
  area.rows = 3;
  area.spellcheck = false;
  area.autocomplete = 'off';
  area.setAttribute('autocapitalize', 'none');
  area.value = ui.pasteDraft ?? '';
  area.addEventListener('input', () => h.pasteDraft(area.value));
  const submit = el('button', copy.pasteAdd);
  submit.type = 'submit';
  form.append(field('paste-token', copy.pasteLabel, area), submit);
  submitOnce(form, () => h.paste(area.value));
  const tab = link(copy.openRecipient, recipientPage);
  tab.id = 'open-recipient';
  side.append(disclosure('register-details', copy.details, [form, tab,
    para(config.served === 'kiosk' ? copy.phoneWifi : copy.inboxHosted, undefined, 'hint'),
    config.served === 'kiosk' ? null : para(copy.testOffline, undefined, 'hint'),
    other.length ? disclosure('phone-other-addresses', copy.phoneOther, other.map(phoneQr)) : null]));
  section.append(side);
  return section;
}

// ---------------------------------------------------------------- approve

function drawApprove(vm: ViewModel, h: Handlers): HTMLElement {
  const { ui } = vm;
  const s = vm.state!;
  const section = el('section', undefined, 'approve');
  section.setAttribute('aria-labelledby', 'approve-title');
  const received = byStatus(s, 'received');
  const front = inFront(s, ui);
  if (front) {
    const numbers = programmeNumbers(s, ui.refDrafts, vm.config.served === 'hosted');
    section.append(heading('approve', copy.approveTitle), drawReceived(front, numbers[front.recipient]!, vm, h));
    if (received.length > 1) {
      const others = el('div', undefined, 'also-waiting');
      others.append(el('span', copy.alsoWaiting));
      for (const r of received) {
        if (r === front) continue;
        const b = btn(r.addressCode, () => h.bringForward(r.recipient), { id: idFor('front', r.recipient) });
        b.classList.add('code');
        b.setAttribute('aria-label', fill(copy.showWaiting, { code: r.addressCode }));
        others.append(b);
      }
      section.append(others);
    }
  } else {
    const pay = byStatus(s, 'attested').length > 0;
    section.classList.add('nobody');
    section.append(heading('approve', copy.noneWaiting), btn(pay ? copy.goPay : copy.registerSomeone,
      () => h.showView(pay ? 'pay' : 'register'), { primary: !stopped(vm), id: pay ? 'go-pay' : 'go-register' }));
  }

  const attested = byStatus(s, 'attested');
  if (attested.length) {
    const ul = el('ul', undefined, 'plain approved');
    for (const r of attested) {
      const li = el('li');
      withCode(li, fill(copy.attestedLine, { code: r.addressCode, ref: r.ref ?? '' }), r.addressCode);
      const remove = btn(copy.removeApproval, () => h.remove(r.recipient), { id: idFor('remove', r.recipient), disabled: writeBusy(ui, s) });
      remove.append(hidden(` ${r.addressCode}`));
      li.append(' ', remove);
      ul.append(li);
    }
    section.append(disclosure('approved', `${copy.attestedTitle} (${attested.length})`, [ul]));
  }
  return section;
}

function drawReceived(r: Registration, number: string, vm: ViewModel, h: Handlers): HTMLElement {
  const { ui } = vm;
  const card = el('div', undefined, 'person');
  card.id = idFor('card', r.recipient);
  const ask = el('p', undefined, 'ask-code');
  ask.append(el('strong', r.addressCode, 'code'));
  card.append(ask);

  const form = el('form', undefined, 'attest');
  const id = idFor('ref', r.recipient);
  const input = textInput(number, (v) => h.refDraft(r.recipient, v), !!ui.refErrors[r.recipient]);
  const f = field(id, copy.refLabel, input, vm.config.served === 'hosted' ? copy.refHint : copy.refHintField);
  const err = para(ui.refErrors[r.recipient] ?? '', undefined, 'field-error');
  err.id = `${id}-error`;
  err.hidden = !err.textContent;
  err.setAttribute('aria-live', 'polite');
  input.setAttribute('aria-describedby', `${id}-hint ${err.id}`);
  f.append(err);
  const waits = !vm.state!.setup.contractId && !!ui.setupRunning;
  const submit = el('button', waits ? copy.attestWaits : copy.attest);
  submit.type = 'submit';
  if (!stopped(vm)) submit.className = 'primary';
  submit.id = idFor('attest', r.recipient);
  // The field officer's signature names the contract, which the setup may still be putting on the ledger.
  submit.disabled = !vm.state!.setup.contractId;
  form.append(f, submit);
  if (waits) form.append(opensItself());
  form.append(btn(copy.wrongCode, () => h.wrongCode(r.recipient), { id: idFor('wrong', r.recipient) }));
  submitOnce(form, () => h.attest(r.recipient));
  card.append(form);

  const lines = el('ul', undefined, 'plain');
  for (const t of [copy.signedTrust, copy.signedAmount, copy.signedSender, copy.signedOrg]) {
    const line = el('li', undefined, t === copy.signedTrust ? 'signed-yes' : undefined);
    const at = t.indexOf(': ') + 2;
    line.append(t.slice(0, at), el('b', t.slice(at)));
    lines.append(line);
  }
  const meta = el('p', undefined, 'meta');
  meta.append(fill(copy.address, { address: shortAddress(r.recipient) }), ' · ', copy.source[r.source]);
  meta.title = r.recipient;
  const hashLine = el('p', undefined, 'claim-hash');
  hashLine.id = idFor('hash', r.recipient);
  hashLine.setAttribute('aria-live', 'polite');
  const signed = el('div', undefined, 'inspector');
  signed.append(para(copy.signedShort, undefined, 'signed-short'),
    disclosure('approve-details', copy.details, [el('h3', copy.inspectorTitle), lines, meta,
      para(validUntilLine(r.validUntilLedger, estimateDate(r.validUntilLedger, ui.ledgerRef)), undefined, 'meta'), hashLine,
      disclosure('raw-token', copy.rawToken, [el('p', r.token, 'token')])]));
  card.append(signed);
  return card;
}

/** Fill the claim-hash line of a card without a redraw (called while typing). */
export function showClaimHash(recipient: string, hash: string | null, error?: string): void {
  const id = idFor('ref', recipient);
  const warning = document.getElementById(`${id}-error`);
  if (warning) {
    warning.textContent = error ?? '';
    warning.hidden = !error;
    document.getElementById(id)?.setAttribute('aria-invalid', String(!!error));
  }
  const line = document.getElementById(idFor('hash', recipient));
  if (!line) return;
  line.replaceChildren();
  if (!hash) return;
  line.append(el('b', fill(copy.claimHash, { hash: shortHash(hash) })), ' ', el('span', copy.hashNote, 'hint'));
}

// ---------------------------------------------------------------- pay

/** What a person is paid unless a different amount was typed for them. */
export const sharedAmount = (ui: Ui, state: OrgState): string => ui.amountDraft ?? state.defaultAmount;
const amountOf = (ui: Ui, state: OrgState, recipient: string): string => ui.amountDrafts[recipient] ?? sharedAmount(ui, state);

/** The one person to pay, if it is one: the large amount is theirs then. */
export function onlyOne(state: OrgState): Registration | undefined {
  const [one, ...more] = byStatus(state, 'attested');
  return more.length ? undefined : one;
}
function largeAmount(ui: Ui, state: OrgState): string {
  const one = onlyOne(state);
  return one ? amountOf(ui, state, one.recipient) : sharedAmount(ui, state);
}

/** Among several people, an amount that is not everyone's stands beside the code it is for. */
function showOwnAmount(node: HTMLElement, ui: Ui, state: OrgState, recipient: string): void {
  const own = amountOf(ui, state, recipient).trim();
  node.hidden = own === sharedAmount(ui, state).trim();
  node.textContent = node.hidden ? '' : `${own || '?'} USDC`;
}

/** What the button pays: everyone who is selected, each their amount. */
function selectedTotal(ui: Ui, state: OrgState): string | undefined {
  return paymentTotal(byStatus(state, 'attested').filter((r) => ui.selected.has(r.recipient))
    .map((r) => amountOf(ui, state, r.recipient)));
}
const payLabel = (total: string | undefined) => (total ? fill(copy.paySelected, { total }) : copy.payIncomplete);

const nextAmount = (ui: Ui, state: OrgState, recipient: string): string => ui.trancheDrafts[recipient] ?? sharedAmount(ui, state);
const chosenAgain = (ui: Ui, state: OrgState) => byStatus(state, 'paid').filter((r) => ui.again.has(r.recipient));
function chosenLabel(ui: Ui, state: OrgState): string {
  const chosen = chosenAgain(ui, state);
  const total = paymentTotal(chosen.map((r) => nextAmount(ui, state, r.recipient)));
  return total ? fill(chosen.length === 1 ? copy.payChosen.one : copy.payChosen.other, { count: chosen.length, total }) : copy.payChosenNone;
}

/** The button for everyone chosen says what it pays while an amount is typed. */
export function showChosen(ui: Ui, state: OrgState): void {
  const button = document.getElementById('pay-chosen');
  if (button) button.textContent = chosenLabel(ui, state);
}

/** Carry a typed amount to the button and to the people who get it, without a redraw. */
export function showAmounts(ui: Ui, state: OrgState): void {
  const button = document.getElementById('send-selected');
  if (button) button.textContent = payLabel(selectedTotal(ui, state));
  const put = (id: string, value: string) => {
    const input = document.getElementById(id) as HTMLInputElement | null;
    // The field that is being typed in keeps its text and its caret.
    if (!input || input === document.activeElement) return;
    input.value = value;
    fitAmount(input);
  };
  put('default-amount', largeAmount(ui, state));
  for (const r of state.registrations) {
    put(idFor('amt', r.recipient), amountOf(ui, state, r.recipient));
    put(idFor('tranche', r.recipient), nextAmount(ui, state, r.recipient));
    const own = document.getElementById(idFor('own', r.recipient));
    if (own) showOwnAmount(own, ui, state, r.recipient);
  }
  showChosen(ui, state);
}

function drawPay(vm: ViewModel, h: Handlers): HTMLElement {
  const s = vm.state!;
  const ready = byStatus(s, 'attested');
  const paid = byStatus(s, 'paid');
  const section = el('section', undefined, 'pay');
  section.setAttribute('aria-labelledby', 'pay-title');
  // Once everyone is paid, whatever only stands beside the payment is folded into the one “Details” at the foot.
  const settled = !ready.length && paid.length > 0;
  const beside: HTMLElement[] = [];
  if (ready.length) section.append(...drawReady(ready, vm, h));
  else if (paid.length) section.append(...drawPaidNow(vm, h));
  else {
    const waiting = byStatus(s, 'received').length > 0;
    section.classList.add('nobody');
    section.append(heading('pay', copy.noReady), btn(waiting ? copy.goApprove : copy.registerSomeone,
      () => h.showView(waiting ? 'approve' : 'register'), { primary: !stopped(vm), id: waiting ? 'go-approve' : 'go-register' }));
  }
  const results = drawResults(vm);
  if (results && !results.calm) section.append(results.list);
  else if (results && settled) beside.push(el('h3', copy.resultsTitle), results.list);
  else if (results) section.append(disclosure('results', copy.resultsTitle, [results.list]));
  const only = settled && paid.length === 1 ? paid[0] : undefined;
  const again = drawPaid(vm, h, !ready.length, only && beside);
  if (again) section.append(again);
  const compare = btn(copy.compareLink, () => h.showView('compare'), { id: 'see-compare' });
  const details = drawPayDetails(ready, vm, h, settled ? copy.details : undefined, beside, !!only && vm.ui.unbindPending.has(only.recipient));
  section.append(details);
  if (settled) details.append(para(copy.rolesNote, undefined, 'hint'), compare);
  else {
    const foot = el('div', undefined, 'pay-foot');
    foot.append(compare, para(copy.rolesNote, undefined, 'small'));
    section.append(foot);
  }
  return section;
}

/** The way on where the test money is spent. It asks before it deletes anything. */
const newOrganisation = (vm: ViewModel, h: Handlers) => btn(copy.newOrganisation, h.requestReset, { id: 'new-organisation', primary: !stopped(vm), disabled: resetBusy(vm.ui, vm.state) });

const payBlocked = ({ state, ui }: ViewModel) => ui.sending || !!ui.compareBusy || (!!state!.pending && !ui.submitting);

/** Among several people, whoever was given an amount of their own. */
const hasOwnRow = (ready: readonly Registration[], ui: Ui, r: Registration) => ready.length > 1 && ui.amountDrafts[r.recipient] !== undefined;

/** The people to pay, one amount, one button. */
function drawReady(ready: readonly Registration[], vm: ViewModel, h: Handlers): HTMLElement[] {
  const { ui } = vm;
  const s = vm.state!;
  const blocked = payBlocked(vm);
  const people = el('div', undefined, 'people');
  if (ready.length > 1) {
    const all = el('input');
    all.type = 'checkbox';
    all.id = 'select-all';
    all.checked = ready.every((r) => ui.selected.has(r.recipient));
    all.disabled = ui.sending;
    all.addEventListener('change', () => h.toggleAll(all.checked));
    const label = el('label', undefined, 'check');
    label.append(all, el('span', copy.selectAll));
    people.append(label);
  }
  for (const r of ready) {
    const box = el('input');
    box.type = 'checkbox';
    box.id = idFor('sel', r.recipient);
    box.checked = ui.selected.has(r.recipient);
    box.disabled = ui.sending;
    box.setAttribute('aria-label', fill(copy.select, { code: r.addressCode }));
    box.addEventListener('change', () => h.toggle(r.recipient, box.checked));
    const label = el('label', undefined, 'check person-chip');
    label.append(box, el('strong', r.addressCode, 'code'), el('span', r.ref ?? ''));
    if (ready.length > 1) {
      const own = el('b', undefined, 'own-amount');
      own.id = idFor('own', r.recipient);
      showOwnAmount(own, ui, s, r.recipient);
      label.append(own);
    }
    people.append(label);
  }

  const form = el('form', undefined, 'pay-form');
  // An amount typed for one person is corrected in their own row.
  const wrong = ready.find((r) => ui.amountErrors[r.recipient] && !hasOwnRow(ready, ui, r));
  const amount = amountInput(largeAmount(ui, s), h.sharedAmount, !!wrong);
  amount.disabled = blocked;
  const place = field('default-amount', copy.amountLabel, amount);
  place.classList.add('pay-amount');
  const error = errorFor(amount, amount.id, wrong && ui.amountErrors[wrong.recipient]);
  if (error) place.append(error);
  const none = ui.selected.size === 0;
  const submit = el('button', payLabel(selectedTotal(ui, s)));
  submit.type = 'submit';
  submit.id = 'send-selected';
  const over = ui.spentAt === 'pay';
  if (!stopped(vm) && !over) submit.className = 'primary';
  submit.disabled = blocked || none || !setupComplete(s);
  form.append(place, submit);
  submitOnce(form, h.sendSelected);
  if (ui.sending) form.append(para(copy.sending, 'status', 'loading'));
  else if (none) form.append(para(copy.selectionEmpty, 'status', 'hint'));
  else if (!setupComplete(s) && ui.setupRunning) form.append(opensItself());
  if (ui.selectionError) form.append(para(ui.selectionError, 'alert', 'notice error'));
  if (over) form.append(newOrganisation(vm, h));
  return [heading('pay', ready.length > 1 ? copy.payTitle.other : copy.payTitle.one), people, form];
}

/** Everyone approved is paid: what just happened, what their phone shows, and the next person. */
function drawPaidNow(vm: ViewModel, h: Handlers): HTMLElement[] {
  const s = vm.state!;
  const last = latestPayment(s, vm.ui.results.flatMap((r) => r.hash ?? []))!;
  // The sum of the payment before says nothing about one that failed or is still looked for.
  const unknown = !!s.pending && !vm.ui.submitting;
  const failed = !!vm.ui.notPaid;
  const trouble = unknown || failed;
  const title = heading('pay', unknown ? copy.pendingTitle : failed ? copy.notPaidTitle : copy.paidTitle);
  if (!trouble) title.className = 'paid-now';
  const onPhone = para('', 'status', 'paid-on-phone');
  const [code] = last.codes;
  // A phone elsewhere may have no signal, and a kiosk's own page shows no balance. The practice phone is online.
  const here = !!vm.practice?.open && vm.practice.registered === code && !vm.practice.owed;
  if (last.codes.length === 1) withCode(onPhone, fill(here ? copy.paidOnPhone.practice : copy.paidOnPhone.one, { code: code! }), code!);
  else onPhone.textContent = fill(copy.paidOnPhone.other, { count: last.codes.length });
  const waiting = byStatus(s, 'received').length > 0;
  // Whoever tried it with the practice phone has used the app itself: say so, right over the two ways on.
  const tried = here && !waiting;
  const next = el('div', undefined, tried ? 'paid-next goes-on' : 'paid-next');
  if (tried) next.append(para(copy.appItself, undefined, 'app-itself'));
  next.append(btn(waiting ? copy.goApprove : copy.nextPerson, waiting ? () => h.showView('approve') : h.nextPerson, { primary: !stopped(vm) && !vm.ui.rowMessages[vm.ui.spentAt ?? ''], id: 'next-person' }));
  if (tried) next.append(realPhone(h));
  const done = el('div', undefined, 'paid-done');
  done.append(title, ...(trouble ? [] : [el('p', `${displayUsdc(last.amount)} USDC`, 'paid-sum'), onPhone]), next);
  return [done];
}

/** What the last press did. A batch on its way, an error and a missing effect have to be in sight; what is `calm` can be a click away. */
function drawResults({ ui, config }: ViewModel): { list: HTMLElement; calm: boolean } | null {
  if (!ui.results.length) return null;
  const list = el('div', undefined, 'results');
  list.setAttribute('aria-live', 'polite');
  let calm = true;
  for (const b of ui.results) {
    const block = el('div', undefined, 'result');
    const t = el('p', b.title, b.error ? 'notice error' : undefined);
    if (b.hash && !b.rows.length) t.append(' · ', txLink(config, b.hash, copy.viewTransaction));
    block.append(t);
    if (b.error) block.append(para(b.error, 'alert', 'notice error'));
    if (b.checking) block.append(para(copy.effectsChecking, 'status', 'hint loading'));
    if (b.hash && b.rows.length) {
      const ul = el('ul', undefined, 'plain');
      for (const row of b.rows) {
        const li = el('li', undefined, 'warning' in row ? 'warn' : 'ok');
        li.append(el('span', row.code, 'code'));
        appendOpeningEffects(li, row, config, b.hash);
        ul.append(li);
      }
      block.append(ul);
    }
    if (b.error || !b.rows.length || b.rows.some((row) => 'warning' in row)) calm = false;
    list.append(block);
  }
  return { list, calm };
}

/** The amounts one by one, what else was put `beside` them, and what the contract holds. */
function drawPayDetails(ready: readonly Registration[], vm: ViewModel, h: Handlers, title: string | undefined, beside: HTMLElement[], open: boolean): HTMLElement {
  const { ui } = vm;
  const s = vm.state!;
  const parts: HTMLElement[] = [...beside];
  let wrong = open;
  if (ready.length) {
    const table = el('table', undefined, 'ready-table');
    const head = el('thead');
    const hr = el('tr');
    for (const t of copy.columns) {
      const th = el('th', t);
      th.scope = 'col';
      hr.append(th);
    }
    head.append(hr);
    const body = el('tbody');
    for (const r of ready) {
      const tr = el('tr');
      const error = hasOwnRow(ready, ui, r) ? ui.amountErrors[r.recipient] : undefined;
      wrong ||= !!error;
      const amount = amountInput(amountOf(ui, s, r.recipient), (v) => h.amountDraft(r.recipient, v), !!error);
      amount.id = idFor('amt', r.recipient);
      amount.disabled = payBlocked(vm);
      amount.setAttribute('aria-label', fill(copy.amountFor, { code: r.addressCode }));
      const last = el('td');
      last.append(amount);
      const e = errorFor(amount, amount.id, error);
      if (e) last.append(e);
      const addr = el('td', shortAddress(r.recipient));
      addr.title = r.recipient;
      const codeCell = el('td', undefined, 'code-cell');
      codeCell.append(el('span', r.addressCode, 'code'));
      tr.append(codeCell, el('td', r.ref ?? ''), addr, last);
      body.append(tr);
    }
    table.append(head, body);
    const scroll = el('div', undefined, 'table-scroll');
    scroll.append(table);
    const cap = ui.counters.data?.config.firstTrancheCap;
    parts.push(el('h3', copy.amountsTitle), scroll, para(`${cap !== undefined ? `${fill(copy.capNote, { cap: displayUsdc(cap) })} ` : ''}${fill(copy.batchNote, { max: MAX_OPENINGS_PER_TX })}`, undefined, 'hint'));
  }
  // With nobody to pay, all that is left in it is the contract.
  return disclosure('pay-details', title ?? (ready.length ? copy.details : copy.countersTitle), [...parts, drawCounters(vm, h), para(copy.sharedNote, undefined, 'hint shared-note')], wrong);
}

function drawCounters(vm: ViewModel, h: Handlers): HTMLElement {
  const { ui } = vm;
  const section = el('section', undefined, 'counters');
  section.setAttribute('aria-labelledby', 'counters-title');
  const title = el('h3', copy.countersTitle);
  title.id = 'counters-title';
  section.append(title);
  const data = ui.counters.data;
  const dl = el('dl', undefined, 'stats');
  const add = (label: string, value: string) => {
    const d = el('div');
    d.append(el('dt', label), el('dd', value));
    dl.append(d);
  };
  add(copy.openingsIncludingRebinds, data ? String(data.stats.accountsOpened) : '…');
  add(copy.totalPaid, data ? displayUsdc(data.stats.totalPaid) : '…');
  add(copy.contractXlm, data ? displayUsdc(data.xlm) : '…');
  add(copy.contractUsdc, data ? displayUsdc(data.usdc) : '…');
  add(copy.capacity, data ? String(openingCapacity(data.xlm, data.config.openingXlm)) : '…');
  section.append(dl);
  const status = para(
    ui.counters.state === 'loading' ? copy.refreshing : ui.counters.state === 'error' ? fill(copy.countersError, { message: ui.counters.error ?? '' }) : ui.counters.at ? fill(copy.updated, { time: ui.counters.at.toLocaleTimeString('en') }) : '',
    ui.counters.state === 'error' ? 'alert' : 'status',
    ui.counters.state === 'loading' ? 'hint loading' : 'hint',
  );
  section.append(status, btn(copy.refresh, h.refresh, { id: 'refresh', disabled: ui.counters.state === 'loading' || !setupComplete(vm.state) }));
  return section;
}

/** The payments as a file, for the organisation's own accounts. */
function drawExport({ report }: Ui, h: Handlers): HTMLElement {
  const box = el('div', undefined, 'export');
  const button = btn(copy.exportPayments, h.exportPayments, { id: 'export-payments' });
  // Not `disabled`, which would take the keyboard away from it.
  if (report === 'reading') button.setAttribute('aria-disabled', 'true');
  box.append(button, para(copy.exportNote, undefined, 'hint'));
  if (report === 'reading') box.append(para(copy.exportReading, 'status', 'hint loading'));
  else if (report) box.append(notice(report)!);
  return box;
}

function checkbox(id: string, checked: boolean, disabled: boolean, onChange: (on: boolean) => void): HTMLInputElement {
  const box = el('input');
  box.type = 'checkbox';
  box.id = id;
  box.checked = checked;
  box.disabled = disabled;
  box.addEventListener('change', () => onChange(box.checked));
  return box;
}

/** The next payment for several people in one transaction. */
function drawPayChosen(paid: readonly Registration[], vm: ViewModel, h: Handlers): HTMLElement {
  const { ui } = vm;
  const s = vm.state!;
  const busy = writeBusy(ui, s);
  const form = el('form', undefined, 'pay-chosen');
  const all = el('label', undefined, 'check');
  all.append(checkbox('again-all', paid.every((r) => ui.again.has(r.recipient)), busy, h.toggleAllAgain), el('span', copy.selectAll));
  const submit = el('button', chosenLabel(ui, s));
  submit.type = 'submit';
  submit.id = 'pay-chosen';
  submit.disabled = busy || !chosenAgain(ui, s).length;
  form.append(all, submit);
  submitOnce(form, h.payChosen);
  if (ui.againError) form.append(para(ui.againError, 'alert', 'notice error'));
  return form;
}

/** Everyone who was paid, each with the next payment one press away. What else is known of an only one goes to `beside`. */
function drawPaid(vm: ViewModel, h: Handlers, shown: boolean, beside?: HTMLElement[]): HTMLElement | null {
  const { ui, config } = vm;
  const s = vm.state!;
  const paid = byStatus(s, 'paid');
  const unbound = byStatus(s, 'unbound');
  if (!paid.length && !unbound.length) return null;
  const parts: HTMLElement[] = [];
  let news = false;
  const list = el('ul', undefined, 'paid-people');
  for (const r of paid) {
    const li = el('li');
    const line = paid.length > 1 ? el('label', undefined, 'check paid-line') : el('p', undefined, 'paid-line');
    if (paid.length > 1) {
      const box = checkbox(idFor('again', r.recipient), ui.again.has(r.recipient), writeBusy(ui, s), (on) => h.toggleAgain(r.recipient, on));
      box.setAttribute('aria-label', fill(copy.select, { code: r.addressCode }));
      line.append(box);
    }
    line.append(el('strong', r.addressCode, 'code'), ' ', el('span', r.ref ?? ''));
    line.title = r.recipient;
    const busy = !!ui.rowBusy[r.recipient] || (!!s.pending && !ui.submitting);
    const form = el('form', undefined, 'tranche');
    const id = idFor('tranche', r.recipient);
    const input = amountInput(nextAmount(ui, s, r.recipient), (v) => h.trancheDraft(r.recipient, v));
    input.id = id;
    input.disabled = busy;
    input.setAttribute('aria-label', fill(copy.nextAmount, { code: r.addressCode }));
    const submit = el('button', copy.nextTranche);
    submit.type = 'submit';
    submit.id = idFor('pay', r.recipient);
    submit.disabled = busy;
    submit.append(hidden(` ${r.addressCode}`));
    form.append(input, el('span', 'USDC', 'unit'), submit);
    submitOnce(form, () => h.payTranche(r.recipient));
    li.append(line, form);
    const msg = ui.rowMessages[r.recipient];
    if (msg) {
      const p = para(msg.text, msg.kind, msg.kind === 'alert' ? 'notice error' : 'notice');
      if (msg.hash) p.append(' ', txLink(config, msg.hash));
      li.append(p);
      if (ui.spentAt === r.recipient) li.append(newOrganisation(vm, h));
    }

    const live = ui.claims[r.recipient];
    const claim = live?.bound && live.recipient === r.recipient ? live : undefined;
    const more: HTMLElement[] = [para(`${copy.noRecipientSignature} ${fill(copy.address, { address: shortAddress(r.recipient) })}`, undefined, 'meta'),
      para(claim ? fill(copy.paidTotals, { tranches: trancheCount(claim.tranchesPaid), total: displayUsdc(claim.totalPaid) })
        : trancheCount(r.payments.length), undefined, 'meta')];
    const last = r.payments.at(-1);
    if (last) {
      const lp = el('p', undefined, 'meta');
      lp.append(last.kind === 'opening' ? copy.lastOpening : fill(copy.lastTranche, { tranche: last.tranche }), txLink(config, last.hash));
      more.push(lp);
    }
    const unbinding = ui.unbindPending.has(r.recipient);
    if (unbinding) {
      const box = el('div', undefined, 'confirm');
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', copy.unbind);
      box.append(
        para(copy.unbindWarning),
        btn(copy.unbindConfirm, () => h.confirmUnbind(r.recipient), { danger: true, id: idFor('unbind-confirm', r.recipient), disabled: busy }),
        btn(copy.cancel, () => h.cancelUnbind(r.recipient), { id: idFor('unbind-cancel', r.recipient), disabled: busy }),
      );
      more.push(box);
    } else more.push(btn(copy.unbind, () => h.requestUnbind(r.recipient), { id: idFor('unbind', r.recipient), disabled: busy }));
    if (beside) beside.push(...more);
    else li.append(disclosure(idFor('paid-details', r.recipient), copy.details, more, unbinding));
    news ||= !!msg || busy || unbinding;
    list.append(li);
  }
  if (paid.length > 1) parts.push(drawPayChosen(paid, vm, h));
  if (paid.length) parts.push(list);
  if (unbound.length) {
    const ul = el('ul', undefined, 'plain');
    for (const r of unbound) {
      const li = el('li', `${r.addressCode} · ${r.ref ?? ''} · ${shortAddress(r.recipient)}`);
      const hash = ui.rowMessages[r.recipient]?.hash;
      if (hash) li.append(' · ', txLink(config, hash));
      ul.append(li);
    }
    parts.push(disclosure('unbound', `${copy.unboundTitle} (${unbound.length})`, [ul]));
  }
  if (countPayments(s)) parts.push(drawExport(ui, h));
  // While someone waits for a first payment, the paid ones stay folded away unless something happens there.
  if (!shown && paid.length) {
    const folded = disclosure('paid-list', `${copy.paidTitle} (${paid.length})`, parts, news);
    folded.className = 'paid';
    return folded;
  }
  const section = el('section', undefined, 'paid');
  if (paid.length) {
    const title = el('h3', copy.payAgainTitle);
    title.id = 'paid-title';
    section.setAttribute('aria-labelledby', title.id);
    section.append(title);
  }
  section.append(...parts);
  return section;
}

// ---------------------------------------------------------------- comparison

function drawCompare(vm: ViewModel, h: Handlers): HTMLElement {
  const { state, ui, config } = vm;
  const s = state!;
  const section = el('section', undefined, 'compare');
  section.id = 'compare';
  section.setAttribute('aria-labelledby', 'compare-title');
  section.append(heading('compare', copy.compareTitle));
  const back = (primary: boolean) => btn(copy.backToPay, () => h.showView('pay'), { primary: primary && !stopped(vm), id: 'compare-back' });
  const candidates = s.registrations.filter((r) => r.status === 'attested' || r.recipient === ui.compareTarget);
  if (!candidates.length) {
    const waiting = byStatus(s, 'received').length > 0;
    section.append(para(copy.compareNone, undefined, 'empty'), btn(waiting ? copy.goApprove : copy.registerSomeone,
      () => h.showView(waiting ? 'approve' : 'register'), { primary: !stopped(vm), id: waiting ? 'go-approve' : 'go-register' }));
    return section;
  }
  const target = candidates.find((r) => r.recipient === ui.compareTarget) ?? candidates[0]!;
  section.append(para(`${copy.compareIntro} ${fill(copy.compareCode, { code: target.addressCode })}`, undefined, 'hint'));
  const select = el('select');
  select.id = 'compare-target';
  select.disabled = ui.compareBusy !== null;
  for (const r of candidates) {
    const o = el('option', `${r.addressCode} · ${r.ref ?? ''} · ${shortAddress(r.recipient)}`);
    o.value = r.recipient;
    o.selected = r.recipient === target.recipient;
    select.append(o);
  }
  select.addEventListener('change', () => h.compareTarget(select.value));
  const wrap = el('div', undefined, 'field');
  const label = el('label', copy.compareChoose);
  label.htmlFor = select.id;
  wrap.append(label, select);
  if (candidates.length > 1) section.append(wrap);

  const cards = el('div', undefined, 'compare-cards');
  const left = el('article', undefined, 'compare-card compare-today');
  left.append(el('h4', copy.todayTitle));
  const c = target.comparison;
  const confirmed = confirmedMissing(c);
  const blocked = !!ui.compareBusy || ui.sending || (!!s.pending && !ui.submitting);
  const account = ui.accountStatus[target.recipient];
  if (c) {
    const message = confirmed ? fill(copy.todayFailed, { code: c.resultCode }) :
      c.resultCode === 'success' ? copy.classicSuccess :
      c.verified ? fill(copy.classicOther, { code: c.resultCode }) : copy.classicUnknown;
    if (confirmed) left.append(el('strong', copy.todayVerdict, 'verdict'));
    left.append(para(message, undefined, confirmed ? 'outcome failed' : 'outcome'));
    const lp = el('p');
    lp.append(txLink(config, c.classicHash, `${copy.txLink} ${shortHash(c.classicHash)}`));
    left.append(lp);
  } else if (target.status === 'attested' && account !== 'missing') {
    section.append(para(account === 'open' ? copy.alreadyOpen : account === 'error' ? copy.accountUnknown : copy.checkingAccount, 'status', account === 'error' || account === 'open' ? 'notice' : 'hint loading'));
    if (account === 'error') section.append(btn(copy.refresh, h.refresh, { id: 'refresh', primary: !stopped(vm) }));
    section.append(back(account === 'open'));
    return section;
  } else {
    left.append(btn(copy.todaySend, h.compareToday, { id: 'compare-today', primary: !stopped(vm), disabled: blocked || !setupComplete(s) || target.status !== 'attested' }));
  }
  if (ui.compareBusy === 'today') left.append(para(copy.working, 'status', 'loading'));
  left.append(para(copy.todayNote, undefined, 'hint'));

  const over = ui.spentAt === 'compare';
  const right = el('article', undefined, 'compare-card compare-farfield');
  right.append(el('h4', PRODUCT_NAME));
  const opened = target.payments.find((p) => p.kind === 'opening');
  if (opened) {
    const res = ui.compareResult?.recipient === target.recipient ? ui.compareResult : undefined;
    if (res && !res.effects) {
      right.append(para(copy.effectsChecking, 'status', 'hint loading'), txLink(config, opened.hash, copy.viewTransaction));
    } else {
      const effects = res?.effects ?? { amount: displayUsdc(toStroops(opened.amount)) };
      if ('amount' in effects) right.append(el('strong', copy.paidTitle, 'verdict'));
      appendOpeningEffects(right, effects, config, opened.hash);
    }
  } else {
    const amount = ui.amountDrafts[target.recipient] ?? sharedAmount(ui, s);
    right.append(btn(fill(copy.farfieldSend, { amount: amount.trim() || '?' }), h.compareFarfield, { primary: confirmed && !stopped(vm) && !over, id: 'compare-farfield', disabled: !confirmed || blocked }));
    if (!c) right.append(para(copy.farfieldFirst, undefined, 'hint'));
  }
  if (ui.compareBusy === 'farfield') right.append(para(copy.working, 'status', 'loading'));
  cards.append(left, right);
  section.append(cards);
  if (ui.compareError) section.append(para(ui.compareError, 'alert', 'notice error'));
  if (over) section.append(newOrganisation(vm, h));
  section.append(back(!!opened || (!!c && !confirmed)));
  return section;
}
