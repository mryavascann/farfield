/**
 * Organisation panel DOM. Draws the whole page from the state and the in-memory UI model;
 * every input has a stable id so focus and typing survive a redraw.
 */
import qrcode from 'qrcode-generator';
import { PRODUCT_NAME, RECORDED_PAGE, SITE_URL } from '../core/brand';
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
  guideSteps,
  ledgerTime,
  openingCapacity,
  programmeNumbers,
  setupComplete,
  shortAddress,
  shortHash,
  type OrgState,
  type Registration,
} from './model';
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

export interface Ui {
  view: 'officer' | 'manager';
  guideHidden: boolean;
  setupRunning: boolean;
  stepStatus: Partial<Record<SetupStepId, StepStatus>>;
  resetPending: boolean;
  recovery?: Notice & { hash: string };
  /** The live network stopped the last step: point to the recorded run. */
  networkTrouble?: boolean;
  defaultDraft?: string;
  defaultError?: string;
  accountStatus: Record<string, 'checking' | 'open' | 'missing' | 'error'>;
  officerNotice?: Notice;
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
  rowBusy: Record<string, boolean>;
  rowMessages: Record<string, Notice & { hash?: string }>;
  unbindPending: Set<string>;
  compareTarget?: string;
  compareBusy: 'today' | 'farfield' | null;
  compareResult?: { recipient: string; effects?: OpeningEffects };
  compareError?: string;
  ledgerRef?: LedgerReference;
}

export function initialUi(): Ui {
  return {
    view: location.hash === '#manager' ? 'manager' : 'officer',
    guideHidden: false,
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
    selected: new Set(),
    sending: false,
    submitting: false,
    results: [],
    claims: {},
    trancheDrafts: {},
    rowBusy: {},
    rowMessages: {},
    unbindPending: new Set(),
    compareBusy: null,
  };
}

/** Where the guide's button leads: the registration card, the comparison, or the row to pay. */
export type GuideTarget = 'attest' | 'compare' | 'pay';

export interface Handlers {
  startSetup(): void;
  requestReset(): void;
  cancelReset(): void;
  confirmReset(): void;
  toggleGuide(): void;
  showView(view: Ui['view']): void;
  guide(target: GuideTarget): void;
  paste(text: string): void;
  startCamera(): void;
  stopCamera(): void;
  refDraft(recipient: string, value: string): void;
  attest(recipient: string): void;
  remove(recipient: string): void;
  refresh(): void;
  defaultAmount(value: string): void;
  applyDefault(): void;
  amountDraft(recipient: string, value: string): void;
  toggle(recipient: string, on: boolean): void;
  toggleAll(on: boolean): void;
  sendSelected(): void;
  trancheDraft(recipient: string, value: string): void;
  payTranche(recipient: string): void;
  requestUnbind(recipient: string): void;
  cancelUnbind(recipient: string): void;
  confirmUnbind(recipient: string): void;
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
}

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
  b.addEventListener('click', onClick);
  return b;
}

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
  const fit = () => { i.className = i.value.length > 9 ? 'long' : i.value.length > 6 ? 'medium' : ''; };
  const i = textInput(value, (v) => { fit(); onInput(v); }, invalid);
  i.inputMode = 'decimal';
  fit();
  return i;
}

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

export function drawPanel(root: HTMLElement, vm: ViewModel, h: Handlers): void {
  const active = document.activeElement as HTMLInputElement | null;
  const focusId = active?.id;
  const selection = active && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;

  const header = el('header', undefined, 'panel-header');
  const title = el('h1');
  title.append(el('b', PRODUCT_NAME), ' ', el('span', copy.heading), ' ', el('span', copy.testnet, 'badge'));
  header.append(title, para(copy.keysNote, undefined, 'keys-note'));

  const body = el('div', undefined, 'panel-body');
  const sheet = el('div', undefined, 'panel-sheet');
  if (!vm.storageOk) {
    sheet.append(para(vm.storageError ?? copy.storageError, 'alert', 'notice error'));
    body.append(sheet);
    root.replaceChildren(header, body);
    return;
  }
  const pending = vm.ui.submitting ? undefined : vm.state?.pending;
  const result = pending ? {
    text: fill(copy.pendingCodes, { codes: pending.items.map((it) => vm.state?.registrations.find((r) => r.recipient === it.recipient)?.addressCode).join(', ') }),
    kind: 'status' as const, hash: pending.hash,
  } : vm.ui.recovery;
  if (result) {
    const p = notice(result)!;
    p.append(' ', txLink(vm.config, result.hash));
    sheet.append(p);
  }
  if (vm.ui.networkTrouble) {
    const p = para(`${copy.recordedRun} `, 'status', 'notice recorded-run');
    p.append(link(copy.recordedRunLink, vm.config.served === 'hosted' ? RECORDED_PAGE : `${SITE_URL}/${RECORDED_PAGE}`));
    sheet.append(p);
  }
  const side = el('div', undefined, 'panel-side');
  side.append(drawGuide(vm, h));
  body.append(side, sheet);
  if (setupComplete(vm.state)) {
    const foot = el('div', undefined, 'panel-foot');
    foot.append(drawSetup(vm, h), para(copy.sharedNote, undefined, 'shared-note'));
    sheet.append(drawViews(vm, h));
    body.append(foot);
  } else {
    sheet.append(drawSetup(vm, h));
  }
  root.replaceChildren(header, body);

  if (focusId) {
    const again = document.getElementById(focusId) as HTMLInputElement | null;
    if (again && again !== document.activeElement) {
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
}

function drawSetup(vm: ViewModel, h: Handlers): HTMLElement {
  const { state, ui, config } = vm;
  const complete = setupComplete(state);
  const section = el('section', undefined, complete ? 'setup setup-complete' : 'setup');
  section.setAttribute('aria-labelledby', 'setup-title');
  const heading = el('h2', complete ? copy.contract : copy.setupTitle);
  heading.id = 'setup-title';
  heading.tabIndex = -1;
  section.append(heading);

  if (!complete) section.append(para(copy.setupIntro, undefined, 'setup-intro'));
  else if (state?.setup.contractId) {
    const c = state.setup.contractId;
    const p = el('p', undefined, 'contract-id');
    p.append(el('code', c), ' ', link(copy.contractLink, explorerContractUrl(config, c)));
    section.append(para(copy.setupDone, 'status', 'setup-done'), p);
  }

  const done = state?.setup.done ?? [];
  const started = !!state;
  if (started && !complete) {
    const list = el('ol', undefined, 'steps');
    let finished = 0;
    for (const step of SETUP_STEPS) {
      const status: StepStatus = ui.stepStatus[step] ?? (done.includes(step) ? 'done' : state?.setup.error?.step === step ? 'failed' : 'pending');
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
    section.append(bar, list);
    const live = para(ui.setupRunning ? fill(copy.setupRunning, { seconds: remainingSetupSeconds(done) }) : '', 'status', ui.setupRunning ? 'loading' : undefined);
    section.append(live);
  }
  if (state) {
    const txs = Object.entries(state.setup.txs);
    if (txs.length) {
      const list = el('ul', undefined, 'tx-list');
      for (const [id, hash] of txs) {
        const li = el('li', `${setupTransactionLabel(id)}: `);
        li.append(txLink(config, hash));
        list.append(li);
      }
      const details = el('details');
      details.open = !complete;
      details.append(el('summary', setupTransactionsSummary(txs.length)), list);
      section.append(details);
    }
  }
  if (state?.setup.error && !ui.setupRunning) {
    section.append(
      para(fill(copy.setupFailed, { step: copy.steps[state.setup.error.step], message: state.setup.error.message }), 'alert', 'notice error'),
      btn(copy.setupRetry, h.startSetup, { primary: true, id: 'setup-retry' }),
      para(copy.setupRetryNote, undefined, 'hint'),
    );
  } else if (!started) {
    section.append(btn(copy.setupStart, h.startSetup, { primary: true, id: 'setup-start', disabled: ui.setupRunning }));
  }

  if (state && !ui.setupRunning) {
    const disabled = writeBusy(ui, state);
    if (ui.resetPending) {
      const box = el('div', undefined, 'confirm');
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', copy.reset);
      box.append(para(copy.resetWarning), btn(copy.resetConfirm, h.confirmReset, { danger: true, id: 'reset-confirm', disabled }), btn(copy.cancel, h.cancelReset, { id: 'reset-cancel' }));
      section.append(box);
    } else {
      section.append(btn(copy.reset, h.requestReset, { id: 'reset', disabled }));
    }
  }
  return section;
}

function drawGuide(vm: ViewModel, h: Handlers): HTMLElement {
  const section = el('section', undefined, vm.ui.guideHidden ? undefined : 'setup demo-guide');
  section.setAttribute('aria-label', copy.guideTitle);
  const toggle = btn(vm.ui.guideHidden ? copy.guideShow : copy.guideHide, h.toggleGuide, { id: 'guide-toggle' });
  toggle.setAttribute('aria-expanded', String(!vm.ui.guideHidden));
  if (vm.ui.guideHidden) {
    section.append(toggle);
    return section;
  }

  const { state, ui, config } = vm;
  const recipientLink = () => {
    const a = link(copy.openRecipient, config.served === 'hosted' ? config.recipientUrl ?? 'recipient.html' : '/');
    a.id = 'guide-recipient';
    return a;
  };
  const go = (target: GuideTarget) => btn({ attest: copy.goOfficer, compare: copy.goCompare, pay: copy.goManager }[target],
    () => h.guide(target), { id: 'guide-go' });
  const attested = state ? byStatus(state, 'attested') : [];
  const comparable = attested.some((r) => canCompare(r, ui.accountStatus[r.recipient]));
  const steps = guideSteps(state, ui.setupRunning);
  if (state && steps.every((step) => step.status === 'done')) {
    const received = byStatus(state, 'received').length > 0;
    const compared = state.registrations.some((r) => confirmedMissing(r.comparison) && r.payments.length > 0);
    section.classList.add('guide-complete');
    section.append(para(compared ? copy.guideCompared
      : comparable || received ? copy.guidePaid : `${copy.guidePaid} ${copy.guideAnother[config.served]}`));
    if (comparable || received) section.append(go(comparable ? 'compare' : 'attest'));
    section.append(toggle);
    return section;
  }

  const list = el('ol', undefined, 'guide-steps');
  for (const { id, status } of steps) {
    const step = id === 'pay' && (comparable || !attested.length) ? copy.guideCompare : copy.guide[id];
    const waiting = id === 'register' && ui.setupRunning && state?.registrations.at(-1);
    const item = el('li', undefined, `guide-step guide-${status}`);
    item.append(el('strong', step.title, 'guide-title'), el('span', copy.guideStatus[status], 'guide-status'), para(waiting ? fill(copy.guideWaiting, { code: waiting.addressCode })
      : id === 'register' && ui.setupRunning ? copy.guideWhileRunning : step.description));
    if (status === 'current') {
      item.setAttribute('aria-current', 'step');
      if (id === 'setup') {
        if (!ui.setupRunning) item.append(btn(copy.goSetup, () => document.getElementById('setup-title')?.focus(), { id: 'guide-go' }));
      } else if (id === 'register') {
        item.append(config.served === 'kiosk' && !ui.setupRunning
          ? btn(copy.goOfficer, () => h.showView('officer'), { id: 'guide-go' }) : recipientLink());
      } else item.append(go(id === 'attest' ? 'attest' : comparable ? 'compare' : 'pay'));
    }
    list.append(item);
  }
  section.append(list, toggle);
  return section;
}

function drawViews(vm: ViewModel, h: Handlers): HTMLElement {
  const wrap = el('div', undefined, 'views');
  const nav = el('nav');
  nav.setAttribute('aria-label', copy.viewsLabel);
  const officer = btn(copy.officerTab, () => h.showView('officer'), { id: 'tab-officer' });
  const manager = btn(copy.managerTab, () => h.showView('manager'), { id: 'tab-manager' });
  officer.setAttribute('aria-pressed', String(vm.ui.view === 'officer'));
  manager.setAttribute('aria-pressed', String(vm.ui.view === 'manager'));
  nav.append(officer, manager);
  wrap.append(nav, vm.ui.view === 'officer' ? drawOfficer(vm, h) : drawManager(vm, h));
  return wrap;
}

// ---------------------------------------------------------------- officer

function phoneQr(url: string): HTMLElement {
  const qr = qrcode(0, 'M');
  qr.addData(url, 'Byte');
  qr.make();
  const cell = 6;
  const image = el('img');
  image.src = qr.createDataURL(cell, 4 * cell);
  image.alt = fill(copy.phoneQr, { url });
  image.className = 'phone-qr';
  const figure = el('figure');
  figure.append(image, el('figcaption', url));
  return figure;
}

function drawPhone(config: PanelConfig): HTMLElement {
  const box = el('div', undefined, 'phone-registration');
  if (config.served === 'hosted') {
    box.append(link(copy.phoneHosted, config.recipientUrl ?? 'recipient.html'));
    return box;
  }

  const [first, ...other] = config.recipientUrls;
  box.append(el('h3', copy.phoneTitle));
  if (first) {
    box.append(para(copy.phoneIntro), phoneQr(first));
    if (other.length) {
      const details = el('details');
      details.id = 'phone-other-addresses';
      details.open = (document.getElementById(details.id) as HTMLDetailsElement | null)?.open ?? false;
      details.append(el('summary', copy.phoneOther), ...other.map(phoneQr));
      box.append(details);
    }
  } else {
    box.append(para(copy.phoneNoAddress));
  }
  box.append(link(copy.phoneSameDevice, '/'));
  return box;
}

function drawOfficer(vm: ViewModel, h: Handlers): HTMLElement {
  const { state, ui, config } = vm;
  const s = state!;
  const section = el('section', undefined, 'officer');
  section.setAttribute('aria-labelledby', 'officer-title');
  const heading = el('h2', copy.officerTitle);
  heading.id = 'officer-title';
  heading.tabIndex = -1;
  section.append(heading);

  // new registrations
  const received = byStatus(s, 'received');
  section.append(el('h3', `${copy.newTitle} (${received.length})`));
  if (!received.length) section.append(para(copy.noNew, undefined, 'empty'));
  const list = el('ul', undefined, 'cards');
  const numbers = programmeNumbers(s, ui.refDrafts, vm.config.served === 'hosted');
  for (const r of received) list.append(drawReceived(r, numbers[r.recipient]!, vm, h));
  if (received.length) section.append(list);

  // intake
  const arrivals = el('div', undefined, 'arrivals');
  arrivals.append(drawPhone(config), para(config.served === 'kiosk' ? copy.inboxKiosk : copy.inboxHosted, undefined, 'hint'));
  if (ui.inboxError) arrivals.append(para(copy.inboxKioskError, 'status', 'notice'));
  const intake = el('div', undefined, 'intake');
  const form = el('form');
  const area = el('textarea');
  area.rows = 3;
  area.spellcheck = false;
  area.autocomplete = 'off';
  area.setAttribute('autocapitalize', 'none');
  const submit = el('button', copy.pasteAdd);
  submit.type = 'submit';
  form.append(field('paste-token', copy.pasteLabel, area), submit);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    h.paste(area.value);
  });
  intake.append(form);
  const cam = el('div', undefined, ui.camera.state === 'off' && !ui.camera.error ? 'camera' : 'camera camera-open');
  if (ui.camera.state === 'off') cam.append(btn(copy.scan, h.startCamera, { id: 'scan-start' }));
  else {
    if (ui.camera.video) cam.append(ui.camera.video);
    cam.append(para(ui.camera.state === 'starting' ? copy.scanStarting : copy.scanHint, 'status', ui.camera.state === 'starting' ? 'loading' : 'hint'), btn(copy.scanStop, h.stopCamera, { id: 'scan-stop' }));
  }
  if (ui.camera.error) cam.append(para(ui.camera.error, 'alert', 'notice error'));
  intake.append(cam);
  arrivals.append(intake);
  const live = notice(ui.officerNotice);
  if (live) arrivals.append(live);
  section.append(arrivals);

  const attested = byStatus(s, 'attested');
  section.append(el('h3', `${copy.attestedTitle} (${attested.length})`));
  if (!attested.length) section.append(para(copy.noAttested, undefined, 'empty'));
  else {
    const ul = el('ul', undefined, 'plain');
    for (const r of attested) {
      const li = el('li', fill(copy.attestedLine, { code: r.addressCode, ref: r.ref ?? '' }));
      li.append(' ', btn(copy.removeApproval, () => h.remove(r.recipient), { id: idFor('remove', r.recipient), disabled: writeBusy(ui, s) }));
      ul.append(li);
    }
    section.append(ul);
  }
  return section;
}

function drawReceived(r: Registration, number: string, vm: ViewModel, h: Handlers): HTMLLIElement {
  const { ui } = vm;
  const li = el('li', undefined, 'card');
  li.id = idFor('card', r.recipient);
  const ask = el('p', undefined, 'ask-code');
  const text = fill(copy.askCode, { code: r.addressCode });
  const at = text.indexOf(r.addressCode);
  // The question mark stays with the digits, on their line and in their size.
  const asked = el('span', undefined, 'asked');
  asked.append(el('strong', r.addressCode, 'code'), text.slice(at + r.addressCode.length));
  ask.append(text.slice(0, at), asked);
  const person = el('div', undefined, 'person');
  person.append(ask);
  const meta = el('p', undefined, 'meta');
  meta.append(fill(copy.address, { address: shortAddress(r.recipient) }), ' · ', copy.source[r.source]);
  meta.title = r.recipient;
  person.append(meta, para(validUntilLine(r.validUntilLedger, estimateDate(r.validUntilLedger, ui.ledgerRef)), undefined, 'meta'));
  li.append(person);

  const inspector = el('div', undefined, 'inspector');
  inspector.append(el('h4', copy.inspectorTitle));
  const lines = el('ul', undefined, 'plain');
  for (const t of [copy.signedTrust, copy.signedAmount, copy.signedSender, copy.signedOrg]) {
    const line = el('li', undefined, t === copy.signedTrust ? 'signed-yes' : undefined);
    const at = t.indexOf(': ') + 2;
    line.append(t.slice(0, at), el('b', t.slice(at)));
    lines.append(line);
  }
  inspector.append(lines);
  const raw = el('details');
  const token = el('p', r.token, 'token');
  raw.append(el('summary', copy.rawToken), token);
  inspector.append(raw);
  li.append(inspector);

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
  const hashLine = el('p', undefined, 'claim-hash');
  hashLine.id = idFor('hash', r.recipient);
  hashLine.setAttribute('aria-live', 'polite');
  const submit = el('button', copy.attest);
  submit.type = 'submit';
  submit.className = 'primary';
  submit.id = idFor('attest', r.recipient);
  form.append(f, hashLine, submit);
  // One decision per press: after the first, the next person's button may sit under the same pointer or key.
  submit.addEventListener('click', (e) => { if (e.detail > 1) e.preventDefault(); });
  form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.repeat) e.preventDefault(); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    h.attest(r.recipient);
  });
  li.append(form);
  return li;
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

// ---------------------------------------------------------------- manager

function drawCounters(vm: ViewModel, h: Handlers): HTMLElement {
  const { ui } = vm;
  const section = el('section', undefined, 'counters');
  section.setAttribute('aria-labelledby', 'counters-title');
  const heading = el('h3', copy.countersTitle);
  heading.id = 'counters-title';
  section.append(heading);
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
  section.append(status, btn(copy.refresh, h.refresh, { id: 'refresh', disabled: ui.counters.state === 'loading' }));
  return section;
}

function drawManager(vm: ViewModel, h: Handlers): HTMLElement {
  const { state, ui } = vm;
  const s = state!;
  const section = el('section', undefined, 'manager');
  section.setAttribute('aria-labelledby', 'manager-title');
  const heading = el('h2', copy.managerTitle);
  heading.id = 'manager-title';
  heading.tabIndex = -1;
  section.append(heading);

  const cap = ui.counters.data?.config.firstTrancheCap;
  const defaults = el('div', undefined, 'defaults');
  const def = amountInput(ui.defaultDraft ?? s.defaultAmount, h.defaultAmount, !!ui.defaultError);
  defaults.append(field('default-amount', copy.defaultAmount, def, cap !== undefined ? fill(copy.capNote, { cap: displayUsdc(cap) }) : undefined));
  if (ui.defaultError) defaults.append(para(ui.defaultError, 'alert', 'field-error'));
  defaults.append(btn(copy.applyDefault, h.applyDefault, { id: 'apply-default', disabled: writeBusy(ui, s) }));
  section.append(defaults, drawCounters(vm, h));

  section.append(drawReady(vm, h), drawCompare(vm, h), drawPaid(vm, h));
  return section;
}

function drawReady(vm: ViewModel, h: Handlers): HTMLElement {
  const { state, ui } = vm;
  const s = state!;
  const section = el('section', undefined, 'ready');
  section.id = 'ready';
  section.setAttribute('aria-labelledby', 'ready-title');
  const ready = byStatus(s, 'attested');
  const blocked = ui.sending || !!ui.compareBusy || (!!s.pending && !ui.submitting);
  const heading = el('h3', `${copy.readyTitle} (${ready.length})`);
  heading.id = 'ready-title';
  section.append(heading);
  if (!ready.length) section.append(para(copy.noReady, undefined, 'empty'));
  else {
    section.append(para(fill(copy.batchNote, { max: MAX_OPENINGS_PER_TX }), undefined, 'hint'));
    const all = el('input');
    all.type = 'checkbox';
    all.id = 'select-all';
    all.checked = ready.every((r) => ui.selected.has(r.recipient));
    all.disabled = ui.sending;
    all.addEventListener('change', () => h.toggleAll(all.checked));
    const allLabel = el('label', undefined, 'check');
    allLabel.append(all, ` ${copy.selectAll}`);
    section.append(allLabel);

    const table = el('table', undefined, 'ready-table');
    const head = el('thead');
    const hr = el('tr');
    for (const t of ['', ...copy.columns]) {
      const th = el('th', t);
      th.scope = 'col';
      if (!t) th.append(el('span', copy.selectAll, 'visually-hidden'));
      hr.append(th);
    }
    head.append(hr);
    const body = el('tbody');
    for (const r of ready) {
      const tr = el('tr');
      const box = el('input');
      box.type = 'checkbox';
      box.id = idFor('sel', r.recipient);
      box.checked = ui.selected.has(r.recipient);
      box.disabled = ui.sending;
      box.setAttribute('aria-label', fill(copy.select, { code: r.addressCode }));
      box.addEventListener('change', () => h.toggle(r.recipient, box.checked));
      const c1 = el('td');
      const tick = el('label', undefined, 'tick');
      tick.append(box);
      c1.append(tick);
      const amount = amountInput(ui.amountDrafts[r.recipient] ?? s.defaultAmount, (v) => h.amountDraft(r.recipient, v), !!ui.amountErrors[r.recipient]);
      amount.id = idFor('amt', r.recipient);
      amount.disabled = blocked;
      amount.setAttribute('aria-label', fill(copy.amountFor, { code: r.addressCode }));
      const c5 = el('td');
      c5.append(amount);
      const e = errorFor(amount, amount.id, ui.amountErrors[r.recipient]);
      if (e) c5.append(e);
      const addr = el('td', shortAddress(r.recipient));
      addr.title = r.recipient;
      const codeCell = el('td', undefined, 'code-cell');
      codeCell.append(el('span', r.addressCode, 'code'));
      tr.append(c1, codeCell, el('td', r.ref ?? ''), addr, c5);
      body.append(tr);
    }
    table.append(head, body);
    const scroll = el('div', undefined, 'table-scroll');
    scroll.append(table);
    section.append(scroll);
    section.append(btn(copy.sendSelected, h.sendSelected, { primary: true, id: 'send-selected', disabled: blocked || ui.selected.size === 0 }));
    if (ui.selectionError) section.append(para(ui.selectionError, 'alert', 'notice error'));
    if (ui.sending) section.append(para(copy.sending, 'status', 'loading'));
  }

  if (ui.results.length) {
    const res = el('div', undefined, 'results');
    res.setAttribute('aria-live', 'polite');
    res.append(el('h4', copy.resultsTitle));
    for (const b of ui.results) {
      const block = el('div', undefined, 'result');
      const t = el('p', b.title, b.error ? 'notice error' : undefined);
      if (b.hash && !b.rows.length) t.append(' · ', txLink(vm.config, b.hash, copy.viewTransaction));
      block.append(t);
      if (b.error) block.append(para(b.error, 'alert', 'notice error'));
      if (b.checking) block.append(para(copy.effectsChecking, 'status', 'hint loading'));
      if (b.hash && b.rows.length) {
        const ul = el('ul', undefined, 'plain');
        for (const row of b.rows) {
          const li = el('li', undefined, 'warning' in row ? 'warn' : 'ok');
          li.append(el('span', row.code, 'code'));
          appendOpeningEffects(li, row, vm.config, b.hash);
          ul.append(li);
        }
        block.append(ul);
      }
      res.append(block);
    }
    section.append(res);
  }
  return section;
}

function drawCompare(vm: ViewModel, h: Handlers): HTMLElement {
  const { state, ui, config } = vm;
  const s = state!;
  const section = el('section', undefined, 'compare');
  section.id = 'compare';
  section.setAttribute('aria-labelledby', 'compare-title');
  const heading = el('h3', copy.compareTitle);
  heading.id = 'compare-title';
  heading.tabIndex = -1;
  section.append(heading, para(copy.compareIntro, undefined, 'hint'));
  const candidates = s.registrations.filter((r) => r.status === 'attested' || r.recipient === ui.compareTarget);
  if (!candidates.length) {
    section.append(para(copy.compareNone, undefined, 'empty'));
    return section;
  }
  const target = candidates.find((r) => r.recipient === ui.compareTarget) ?? candidates[0]!;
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
  section.append(wrap);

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
    section.append(para(account === 'open' ? copy.alreadyOpen : account === 'error' ? copy.accountUnknown : copy.checkingAccount, 'status', 'hint'));
    return section;
  } else {
    left.append(btn(copy.todaySend, h.compareToday, { id: 'compare-today', disabled: blocked || target.status !== 'attested' }));
  }
  if (ui.compareBusy === 'today') left.append(para(copy.working, 'status', 'loading'));
  left.append(para(copy.todayNote, undefined, 'hint'));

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
    right.append(
      btn(copy.farfieldSend, h.compareFarfield, { primary: true, id: 'compare-farfield', disabled: !confirmed || blocked }),
    );
    if (!c) right.append(para(copy.farfieldFirst, undefined, 'hint'));
  }
  if (ui.compareBusy === 'farfield') right.append(para(copy.working, 'status', 'loading'));
  cards.append(left, right);
  section.append(cards);
  if (ui.compareError) section.append(para(ui.compareError, 'alert', 'notice error'));
  return section;
}

function drawPaid(vm: ViewModel, h: Handlers): HTMLElement {
  const { state, ui, config } = vm;
  const s = state!;
  const section = el('section', undefined, 'paid');
  section.setAttribute('aria-labelledby', 'paid-title');
  const paid = byStatus(s, 'paid');
  const heading = el('h3', `${copy.paidTitle} (${paid.length})`);
  heading.id = 'paid-title';
  section.append(heading);
  if (!paid.length) section.append(para(copy.noPaid, undefined, 'empty'));
  const list = el('ul', undefined, 'cards');
  for (const r of paid) {
    const li = el('li', undefined, 'card');
    const line = el('p', undefined, 'paid-line');
    withCode(line, fill(copy.paidRow, { code: r.addressCode, ref: r.ref ?? '', address: shortAddress(r.recipient) }), r.addressCode);
    line.title = r.recipient;
    li.append(line);
    const live = ui.claims[r.recipient];
    const claim = live?.bound && live.recipient === r.recipient ? live : undefined;
    li.append(
      para(
        claim ? fill(copy.paidTotals, { tranches: trancheCount(claim.tranchesPaid), total: displayUsdc(claim.totalPaid) })
          : fill(copy.paidTotalsLocal, { tranches: trancheCount(r.payments.length) }),
        undefined,
        'meta',
      ),
    );
    const last = r.payments[r.payments.length - 1];
    if (last) {
      const lp = el('p', undefined, 'meta');
      lp.append(last.kind === 'opening' ? copy.lastOpening : fill(copy.lastTranche, { tranche: last.tranche }), txLink(config, last.hash));
      li.append(lp);
    }
    const busy = !!ui.rowBusy[r.recipient] || (!!s.pending && !ui.submitting);
    const form = el('form', undefined, 'tranche');
    const id = idFor('tranche', r.recipient);
    const input = amountInput(ui.trancheDrafts[r.recipient] ?? s.defaultAmount, (v) => h.trancheDraft(r.recipient, v));
    input.disabled = busy;
    const f = field(id, fill(copy.nextAmount, { code: r.addressCode }), input, copy.noRecipientSignature);
    const submit = el('button', copy.nextTranche);
    submit.type = 'submit';
    submit.id = idFor('pay', r.recipient);
    submit.disabled = busy;
    form.append(f, submit);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      h.payTranche(r.recipient);
    });
    li.append(form);
    const msg = ui.rowMessages[r.recipient];
    if (msg) {
      const p = para(msg.text, msg.kind, msg.kind === 'alert' ? 'notice error' : 'notice');
      if (msg.hash) p.append(' ', txLink(config, msg.hash));
      li.append(p);
    }
    if (ui.unbindPending.has(r.recipient)) {
      const box = el('div', undefined, 'confirm');
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', copy.unbind);
      box.append(
        para(copy.unbindWarning),
        btn(copy.unbindConfirm, () => h.confirmUnbind(r.recipient), { danger: true, id: idFor('unbind-confirm', r.recipient), disabled: busy }),
        btn(copy.cancel, () => h.cancelUnbind(r.recipient), { id: idFor('unbind-cancel', r.recipient), disabled: busy }),
      );
      li.append(box);
    } else {
      li.append(btn(copy.unbind, () => h.requestUnbind(r.recipient), { id: idFor('unbind', r.recipient), disabled: busy }));
    }
    list.append(li);
  }
  if (paid.length) section.append(list);

  const unbound = byStatus(s, 'unbound');
  if (unbound.length) {
    section.append(el('h4', `${copy.unboundTitle} (${unbound.length})`));
    const ul = el('ul', undefined, 'plain');
    for (const r of unbound) {
      const li = el('li', `${r.addressCode} · ${r.ref ?? ''} · ${shortAddress(r.recipient)}`);
      const hash = ui.rowMessages[r.recipient]?.hash;
      if (hash) li.append(' · ', txLink(config, hash));
      ul.append(li);
    }
    section.append(ul);
  }
  return section;
}
