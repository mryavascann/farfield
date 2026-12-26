/**
 * Organisation panel: wiring between the stored state, the TESTNET calls and the view.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { answer } from '../core/again';
import type { PayoutCheck } from '../core/effects';
import { openHandoff, type HandoffEndpoint } from '../core/handoff';
import { splitBatches } from '../core/limits';
import { TESTNET, USDC, toStroops } from '../core/network';
import { nextSetupStep, runSetupStep } from '../core/org-setup';
import { transactionOutcome, TxFailedError, TxUnknownError } from '../core/submit';
import { accountExists, horizonTransaction, rpcServer } from '../core/testnet';
import { PRODUCT_NAME } from '../core/brand';
import { readQrFrame } from '../recipient/qr-scan';
import { afterPress } from '../shared/held-press';
import { pointAt, stopPointing } from '../shared/pointer';
import {
  claimIdHex,
  freshKeys,
  latestLedgerReference,
  liveKeys,
  officerAttestation,
  prepareWrite,
  randomSalt,
  readClaim,
  readCounters,
  submitWrite,
  todaysPath,
  verifyCredits,
  verifyOpenings,
  type OpeningItem,
  type TrancheItem,
  type WriteRequest,
} from './chain';
import { readPanelConfig, type PanelConfig } from './config';
import { explainError, isNetworkTrouble, type Explained } from './errors';
import {
  STORAGE_KEY,
  addRegistration,
  attestRegistration,
  byStatus,
  canCompare,
  checkRef,
  checkSelection,
  checkTrancheAmount,
  confirmedMissing,
  displayUsdc,
  findRegistration,
  mergeInbox,
  newOrgState,
  programmeRef,
  parseAmount,
  programmeNumbers,
  recordComparison,
  removeApproval,
  settleWrite,
  setupComplete,
  spent,
  toHex,
  type AmountProblem,
  type OrgState,
  type Registration,
  type RegistrationSource,
  type TokenProblem,
  validityProblem,
} from './model';
import { countPayments, paymentReport, reportFileName } from './payment-report';
import { againTitle, batchTitle, copy, fill } from './strings';
import { practicePhone } from './practice';
import { PanelStorage } from './storage';
import { drawPanel, initialUi, onlyOne, phonesTurn, resetBusy, screenOf, sharedAmount, showAmounts, showChosen, showClaimHash, writeBusy, type Handlers, type OpeningEffects, type ResultBlock, type Ui, type View } from './view';

const POLL_MS = 3_000;
/** The second tap of a double tap comes within half a second. */
const SETTLE_MS = 700;
/** Kept for this tab while a payment is prepared. Once it could have been sent, the saved state says so itself. */
const UNSENT_KEY = 'farfield-org/unsent';
function preparing(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(UNSENT_KEY, 'yes');
    else sessionStorage.removeItem(UNSENT_KEY);
  } catch {
    // Without it the page only says less after a reload.
  }
}
function leftUnsent(): boolean {
  try {
    return sessionStorage.getItem(UNSENT_KEY) === 'yes';
  } catch {
    return false;
  }
}

function openingEffects(check: PayoutCheck, amount: bigint): OpeningEffects {
  return check.ok ? { amount: displayUsdc(amount) }
    : { warning: fill(copy.effectsMissing, { problems: check.problems.join('; ') }) };
}

function start(root: HTMLElement, config: PanelConfig): void {
  const storage = new PanelStorage();
  let state: OrgState | null = storage.result.status === 'ready' ? storage.result.state : null;
  let ui = initialUi(state);
  const panel = document.createElement('div');
  panel.className = 'panel';
  root.className = 'app';
  root.replaceChildren(panel);
  const practice = practicePhone(root, config, () => {
    practice.hide();
    render();
  });
  if (!state) practice.hide();
  let pollTimer: number | undefined;
  let cameraStop: (() => void) | undefined;
  let polling = false;
  let firstLook = true;

  function set(next: OrgState): boolean {
    if (!storage.save(next)) return false;
    // A transaction that starts or ends makes what was said about the last export out of date.
    if (next.pending !== state?.pending && ui.report !== 'reading') ui.report = undefined;
    state = next;
    return true;
  }

  /** Explain why a step was not completed. */
  function explain(e: unknown): Explained {
    const x = explainError(e);
    ui.networkTrouble = isNetworkTrouble(x);
    if (x.name === 'OrganisationGone') void lookForOrganisation();
    return x;
  }

  /** One node can be behind, so the organisation counts as gone only when the network has neither of its accounts either. No payment of theirs can arrive then. */
  async function lookForOrganisation(): Promise<void> {
    const org = state;
    if (!org) return;
    const { admin, sender } = liveKeys(org.keys);
    const there = await Promise.all([admin, sender].map((key) => accountExists(key.publicKey()).catch(() => true)));
    if (there.includes(true) || !current(org)) return;
    ui.gone = true;
    render();
  }

  const sameOrganisation = (org: OrgState) =>
    state?.programSalt === org.programSalt && state.keys.sender === org.keys.sender && storage.current();

  function current(org: OrgState): boolean {
    return sameOrganisation(org) && state?.setup.contractId === org.setup.contractId;
  }

  /** How often the browser put the page away, as for a press on Back, and when it is shown again. What was on its way then is cut off. */
  let left = 0;
  let shownAgain = Promise.resolve();
  let show = () => {};
  window.addEventListener('pagehide', () => {
    left++;
    shownAgain = new Promise((resolve) => { show = resolve; });
  });
  window.addEventListener('pageshow', () => show());

  const whenLifted = afterPress(panel);
  const render = () => whenLifted(draw);

  /**
   * Another screen puts other buttons where the last ones were, and some of them pay. A press that was meant
   * for the screen before, by finger, mouse or key, does nothing on this one.
   */
  let screen: string | undefined;
  let settling: ReturnType<typeof setTimeout> | undefined;
  function settled(): void {
    clearTimeout(settling);
    settling = undefined;
    panel.classList.remove('settling');
  }
  function settle(): void {
    clearTimeout(settling);
    settling = setTimeout(settled, SETTLE_MS);
    panel.classList.add('settling');
  }
  for (const press of ['click', 'submit']) {
    panel.addEventListener(press, (e) => {
      if (settling === undefined || !(e.target as Element).closest('.panel-sheet')) return;
      e.preventDefault();
      e.stopPropagation();
    }, true);
  }

  /** What there is to press on the page as it stands. */
  let main: HTMLElement | null = null;

  function draw(): void {
    const storageOk = storage.current();
    const result = storage.result;
    const storageError = result.status === 'corrupt' ? (result.backupKey
      ? fill(copy.storageDamaged, { key: result.backupKey }) : copy.backupFailed)
      : result.status === 'changed' ? copy.stalePanel : copy.storageError;
    if (storageOk && ui.view === 'compare') checkComparisonAccount();
    const person = practicePerson();
    const vm = { config, state, ui, storageOk, storageError, reloadHelps: result.status !== 'corrupt', practice: { open: practice.open, registered: person?.addressCode, owed: owed(person) } };
    main = drawPanel(panel, vm, handlers);
    const before = screen;
    screen = screenOf(vm);
    if (before !== undefined && before !== screen) settle();
    if (state) for (const r of byStatus(state, 'received')) updateHash(r.recipient);
    practice.leads(phonesTurn(vm));
    showNext();
  }

  function showNext(): void {
    // The open menu lies over the page; what is under it is not the next thing to press.
    if (!main || (document.getElementById('menu') as HTMLDetailsElement | null)?.open) return stopPointing();
    const recipient = main.id.startsWith('attest-') ? main.id.slice('attest-'.length) : undefined;
    // Without a programme number the button only complains.
    const next = recipient && state && !programmeNumber(state, recipient).trim() ? document.getElementById(`ref-${recipient}`) ?? main : main;
    pointAt(next, { step: `${state ? ui.view : 'start'}/${next.id}`, within: next.closest('.panel-sheet, .setup') ?? undefined });
  }

  /** The person in the practice phone, once the panel has their registration. */
  function practicePerson(): Registration | undefined {
    const recipient = state && practice.open ? practice.recipient() : undefined;
    return recipient && state ? findRegistration(state, recipient) : undefined;
  }

  /** What is left to do until this person has money. Until then their key is kept. */
  const owed = (person?: Registration): 'approve' | 'pay' | undefined => (person?.status === 'received' ? 'approve' : person?.status === 'attested' ? 'pay' : undefined);

  /** The next person takes the practice phone once the one in it is paid. */
  function handOver(): void {
    const person = practicePerson();
    if (person && !owed(person)) practice.restart();
  }

  function closeMenu(): void {
    const menu = document.getElementById('menu') as HTMLDetailsElement | null;
    if (menu) menu.open = false;
  }

  function goTo(view: View): void {
    closeMenu();
    if (view !== ui.view) {
      stopCamera();
      ui.notice = undefined;
    }
    if (view === 'compare') {
      const comparable = (r?: Registration) => !!r && canCompare(r, ui.accountStatus[r.recipient]);
      if (!comparable(compareRegistration())) ui.compareTarget = state?.registrations.find(comparable)?.recipient ?? ui.compareTarget;
    }
    ui.view = view;
    history.replaceState(null, '', `#${view}`);
    render();
    window.scrollTo(0, 0);
    document.getElementById(`${view}-title`)?.focus({ preventScroll: true });
  }

  /** Someone registered while the panel was waiting for exactly that: show their code. An officer about to scan keeps the camera. */
  function meet(recipient?: string): void {
    if (ui.view !== 'register' || ui.pasteDraft || ui.camera.state !== 'off') return render();
    ui.front = recipient;
    goTo('approve');
  }

  const now = () => new Date().toISOString();
  const keys = () => liveKeys(state!.keys);
  const contractId = () => state!.setup.contractId!;

  function currentLedger(): number | undefined {
    const ref = ui.ledgerRef;
    if (!ref) return undefined;
    return ref.ledger + Math.floor((Date.now() / 1000 - ref.unixSeconds) / 5);
  }

  const tokenCheck = () => ({ networkPassphrase: TESTNET.networkPassphrase, usdcSac: USDC.sac, currentLedger: currentLedger() });

  function problemText(p: TokenProblem): string {
    switch (p.kind) {
      case 'invalid': return fill(copy.tokenInvalid, { product: PRODUCT_NAME, code: p.code });
      case 'wrong-contract': return copy.tokenWrongContract;
      case 'expired': return fill(copy.tokenExpired, { ledger: p.validUntilLedger });
      case 'too-long': return copy.tokenTooLong;
      case 'locked': return copy.tokenLocked;
      case 'retired': return copy.tokenRetired;
      case 'duplicate': return fill(copy.tokenDuplicate, { code: p.registration.addressCode });
    }
  }

  function amountText(p: AmountProblem | 'usdc', have?: bigint): string {
    const cap = ui.counters.data?.config.firstTrancheCap;
    switch (p) {
      case 'format': return copy.amountFormat;
      case 'zero': return copy.amountZero;
      case 'cap': return fill(copy.amountCap, { cap: cap !== undefined ? displayUsdc(cap) : '?' });
      case 'usdc': return fill(copy.amountUsdc, { have: have !== undefined ? displayUsdc(have) : '?' });
    }
  }

  // ---------------------------------------------------------------- setup

  async function loadWasm(): Promise<Uint8Array> {
    const res = await answer(fetch(new URL(config.wasmUrl, location.href).href, { cache: 'no-store' }));
    if (!res.ok) throw new Error(`could not load the contract file (HTTP ${res.status})`);
    const wasm = new Uint8Array(await answer(res.arrayBuffer()));
    if (toHex(sha256(wasm)) !== config.wasmSha256) throw new Error('the contract file does not match its checksum');
    return wasm;
  }

  async function startSetup(): Promise<void> {
    if (writeBusy(ui, state) || !storage.current() || setupComplete(state)) return;
    const first = !state;
    if (!state && !set(newOrgState(freshKeys(), randomSalt(), now()))) return render();
    ui.setupRunning = true;
    if (!set({ ...state!, setup: { ...state!.setup, error: undefined } })) {
      ui.setupRunning = false;
      return render();
    }
    // Nobody waits for the setup: the first person can register while it runs.
    if (first) goTo('register');
    else render();
    readInbox();
    for (;;) {
      const step = nextSetupStep(state!.setup.done);
      if (!step) break;
      ui.stepStatus[step] = 'running';
      render();
      const org = state!;
      const leaves = left;
      try {
        const res = await enqueue(org, () => runSetupStep(step, { keys: keys(), contractId: org.setup.contractId, loadWasm }));
        if (!current(org)) break;
        const s = state!.setup;
        if (!set({ ...state!, setup: { ...s, done: [...s.done, step], txs: { ...s.txs, ...res.txs }, contractId: res.contractId ?? s.contractId } })) break;
        ui.stepStatus[step] = res.skipped ? 'skipped' : 'done';
        ui.networkTrouble = false;
      } catch (e) {
        if (left !== leaves) {
          // Not the network: the page was put away. The step is taken up again once somebody is back.
          await shownAgain;
          if (current(org)) continue;
        }
        if (!current(org)) break;
        ui.stepStatus[step] = 'failed';
        set({ ...state!, setup: { ...state!.setup, error: { step, message: e instanceof TxUnknownError ? (explain(e), copy.setupNoAnswer) : explain(e).text } } });
        break;
      }
      render();
    }
    ui.setupRunning = false;
    render();
    if (setupComplete(state)) organisationReady();
  }

  const organisationReady = () => void refresh();

  /** The kiosk keeps what phones on its network sent, also while the setup runs. */
  function readInbox(): void {
    if (config.served !== 'kiosk' || pollTimer !== undefined) return;
    firstLook = true;
    void poll();
    pollTimer = window.setInterval(() => void poll(), POLL_MS);
  }

  function requestReset(): void {
    if (resetBusy(ui, state) || !storage.current()) return;
    ui.resetPending = true;
    closeMenu();
    render();
    document.getElementById('reset-cancel')?.focus();
  }

  function confirmReset(): void {
    if (!ui.resetPending || resetBusy(ui, state) || !storage.save(null)) return render();
    state = null;
    stopCamera();
    window.clearInterval(pollTimer);
    pollTimer = undefined;
    refreshing = null;
    practice.hide();
    practice.restart();
    ui = { ...initialUi(null), view: 'register' };
    history.replaceState(null, '', location.pathname);
    render();
  }

  // ---------------------------------------------------------------- intake

  /** `recipient`: someone to approve now, just added or already waiting. */
  function intake(text: string, source: RegistrationSource): { ok: boolean; message: string; code?: string; recipient?: string } {
    if (!state) return { ok: false, message: copy.noOrganisation };
    if (!storage.current()) return { ok: false, message: copy.stalePanel };
    const res = addRegistration(state, text, source, now(), tokenCheck());
    if (res.changed) {
      // No payment can be in flight during the setup, so an early registration is simply kept.
      if (!ui.setupRunning && writeBusy(ui, state)) return { ok: false, message: copy.writeBusy };
      if (!set(res.state)) return { ok: false, message: copy.storageError };
      clearSelection(res.registration!.recipient);
    }
    if (res.problem) {
      const known = res.problem.kind === 'duplicate' ? res.problem.registration : undefined;
      return { ok: false, message: problemText(res.problem), code: known?.addressCode, recipient: known?.status === 'received' ? known.recipient : undefined };
    }
    const { addressCode: code, recipient } = res.registration!;
    return { ok: true, message: fill(source === 'tab' ? copy.addedFromTab : copy.added, { code }), code, recipient };
  }

  function tell(r: ReturnType<typeof intake>): void {
    ui.notice = { text: r.message, kind: r.ok ? 'status' : 'alert' };
    if (r.recipient) meet(r.recipient);
    else render();
  }

  function paste(text: string): void {
    const r = intake(text, 'paste');
    if (r.ok) ui.pasteDraft = undefined;
    tell(r);
  }

  /** Open from the first moment: a recipient may register while the setup is still running. */
  const handoff: HandoffEndpoint = openHandoff((m) => {
    // Before there is an organisation nothing can be kept, so the recipient tab hears no answer.
    if (!state) return;
    if (m.type === 'ping' && storage.current()) handoff.post({ type: 'pong', id: m.id });
    if (m.type !== 'registration') return;
    const r = intake(m.token, 'tab');
    if (r.code) handoff.post({ type: 'received', id: m.id, addressCode: r.code });
    else handoff.post({ type: 'rejected', id: m.id, reason: r.message });
    tell(r);
  });

  async function poll(): Promise<void> {
    // No payment can be in flight during the setup.
    const busy = () => !ui.setupRunning && writeBusy(ui, state);
    if (polling || !state || busy() || !storage.current()) return;
    const org = state;
    polling = true;
    try {
      const res = await fetch('/api/registrations', { cache: 'no-store', headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const records = (await res.json()) as Array<{ token: string }>;
      if (!sameOrganisation(org) || busy()) return;
      if (!Array.isArray(records)) throw new Error('bad inbox');
      const known = new Set(state.registrations.map((r) => r.recipient));
      const merged = mergeInbox(state, records, now(), tokenCheck());
      // Whoever registered before the panel looked is counted at the step; only somebody new turns the page.
      const earlier = firstLook;
      firstLook = false;
      const hadError = ui.inboxError;
      ui.inboxError = false;
      if (merged.added > 0 && set(merged.state)) {
        const received = byStatus(merged.state, 'received');
        for (const r of received) clearSelection(r.recipient);
        if (received.length && !earlier) return meet(received.find((r) => !known.has(r.recipient))?.recipient);
      }
      if (merged.added > 0 || hadError) render();
    } catch {
      if (sameOrganisation(org) && !ui.inboxError) {
        ui.inboxError = true;
        render();
      }
    } finally {
      polling = false;
    }
  }

  // ---------------------------------------------------------------- camera

  function cameraError(e: unknown): string {
    const name = (e as { name?: string })?.name;
    if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return copy.cameraDenied;
    if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return copy.cameraMissing;
    return copy.cameraFailed;
  }

  async function startCamera(): Promise<void> {
    if (ui.camera.state !== 'off') return;
    if (!navigator.mediaDevices?.getUserMedia) {
      ui.camera = { state: 'off', error: copy.cameraMissing };
      render();
      return;
    }
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('aria-label', copy.scanHint);
    ui.camera = { state: 'starting', video };
    render();
    let stopped = false;
    let stream: MediaStream | undefined;
    let frame = 0;
    const canvas = document.createElement('canvas');
    const stop = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    };
    cameraStop = stop;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (stopped) return stop();
      video.srcObject = stream;
      await video.play();
      if (stopped) return;
      ui.camera = { state: 'on', video };
      render();
      let last = 0;
      const scan = (t: number) => {
        if (stopped) return;
        if (video.videoWidth && t - last > 150) {
          last = t;
          const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.round(video.videoWidth * scale);
          canvas.height = Math.round(video.videoHeight * scale);
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const text = readQrFrame(ctx.getImageData(0, 0, canvas.width, canvas.height));
            if (text !== null) {
              stopCamera();
              tell(intake(text, 'scan'));
              return;
            }
          }
        }
        frame = requestAnimationFrame(scan);
      };
      frame = requestAnimationFrame(scan);
    } catch (e) {
      if (stopped) return;
      stop();
      cameraStop = undefined;
      ui.camera = { state: 'off', error: cameraError(e) };
      render();
    }
  }

  function stopCamera(): void {
    cameraStop?.();
    cameraStop = undefined;
    if (ui.camera.state !== 'off') {
      ui.camera = { state: 'off' };
      render();
    }
  }

  // ---------------------------------------------------------------- officer

  const programmeNumber = (org: OrgState, recipient: string) =>
    programmeNumbers(org, ui.refDrafts, config.served === 'hosted')[recipient] ?? '';

  function checkedClaim(org: OrgState, recipient: string) {
    const raw = programmeNumber(org, recipient);
    const problem = checkRef(org, raw, recipient);
    if (problem) return { error: {
      empty: copy.refEmpty, 'too-long': copy.refTooLong, 'in-use': copy.refInUse, control: copy.refControl,
    }[problem] };
    const ref = programmeRef(org, raw);
    try {
      return { ref, claim: claimIdHex(org.programSalt, ref) };
    } catch {
      return { error: copy.refClaimError };
    }
  }

  function updateHash(recipient: string): void {
    const result = state && programmeNumber(state, recipient) !== '' ? checkedClaim(state, recipient) : undefined;
    showClaimHash(recipient, result?.claim ?? null, ui.refErrors[recipient] ?? result?.error);
  }

  function attest(recipient: string): void {
    if (!state || !storage.current()) return;
    const reg = findRegistration(state, recipient);
    if (!reg || reg.status !== 'received' || !state.setup.contractId) return;
    // Sign what the card says. The next unused example may have changed since the card was drawn.
    const field = document.getElementById(`ref-${recipient}`) as HTMLInputElement | null;
    if (field) ui.refDrafts[recipient] ??= field.value;
    const result = checkedClaim(state, recipient);
    if (result.error !== undefined) {
      ui.refErrors[recipient] = result.error;
      render();
      return;
    }
    const problem = validityProblem(reg.validUntilLedger, currentLedger());
    if (problem) {
      ui.refErrors[recipient] = problemText(problem);
      render();
      return;
    }
    const { ref: n, claim } = result;
    const attestation = officerAttestation(keys().officer, contractId(), claim, recipient);
    if (!set(attestRegistration(state, recipient, { ref: n, claimId: claim, attestation, now: now() }))) return render();
    delete ui.refErrors[recipient];
    delete ui.refDrafts[recipient];
    ui.front = undefined;
    ui.selected.add(recipient);
    // The next person who waits comes forward; when nobody does, it is time to pay.
    if (!byStatus(state, 'received').length) return goTo('pay');
    ui.notice = { text: fill(copy.approvedNotice, { code: reg.addressCode, ref: n }), kind: 'status' };
    render();
    document.getElementById('approve-title')?.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- manager

  function clearSelection(recipient: string, resetComparison = true): void {
    ui.selected.delete(recipient);
    ui.again.delete(recipient);
    delete ui.amountDrafts[recipient];
    delete ui.amountErrors[recipient];
    delete ui.accountStatus[recipient];
    if (resetComparison && ui.compareTarget === recipient) ui.compareTarget = undefined;
  }

  // Serialize the entire sequence-number read, simulation, submission and result.
  // Web Locks also cover other tabs on the same origin when available.
  let tail = Promise.resolve();
  function enqueue<T>(org: OrgState, job: () => Promise<T>): Promise<T> {
    const run = () => {
      if (!current(org)) throw new Error(copy.stalePanel);
      if (state?.pending) throw new Error(copy.writeBusy);
      return job();
    };
    const next = tail.then(() => navigator.locks
      ? navigator.locks.request(STORAGE_KEY + '/writes', run) : run());
    tail = next.then(() => {}, () => {});
    return next;
  }

  const unresolved = () => !!state?.pending && !ui.submitting;
  let checking = false;
  let recoveryTimer: number | undefined;

  /** From the press to the saved record of the transaction, a page that is closed has sent nothing. */
  function beginPayment(): () => void {
    const leaves = left;
    ui.notice = undefined;
    ui.spentAt = undefined;
    ui.notPaid = false;
    preparing(true);
    return () => { if (left === leaves) preparing(false); };
  }

  function write(request: WriteRequest): Promise<string> {
    const org = state!;
    return enqueue(org, async () => {
      ui.recovery = undefined;
      if (request.kind !== 'unbind') preparing(true);
      const { prepared, pending } = await prepareWrite(contractId(), keys(), request);
      if (!current(org) || !set({ ...state!, pending })) throw new Error(copy.storageError);
      preparing(false);
      ui.submitting = true;
      try {
        const result = await submitWrite(contractId(), prepared);
        if (result.hash !== pending.hash) throw new TxUnknownError(pending.hash);
      } catch (e) {
        if (e instanceof TxFailedError) {
          if (current(org)) set(settleWrite(state!, false, now()));
          throw e;
        }
        throw new TxUnknownError(pending.hash, e);
      } finally {
        ui.submitting = false;
      }
      if (!current(org) || !set(settleWrite(state!, true, now()))) throw new TxUnknownError(pending.hash);
      ui.networkTrouble = false;
      for (const it of pending.items) {
        delete ui.claims[it.recipient];
        if (request.kind === 'opening') clearSelection(it.recipient, false);
        // Whoever was just paid is not paid once more before somebody chooses them again.
        ui.again.delete(it.recipient);
      }
      return pending.hash;
    });
  }

  async function checkEarlier(): Promise<void> {
    const org = state;
    const pending = org?.pending;
    if (!org || !pending || ui.submitting || checking || !current(org)) return;
    checking = true;
    try {
      const outcome = await transactionOutcome(rpcServer, pending).catch(() => 'unknown' as const);
      if (outcome === 'unknown' || !current(org) || state?.pending !== pending) return;
      const success = outcome === 'success';
      if (!set(settleWrite(state, success, now()))) return;
      if (success) ui.networkTrouble = false;
      for (const item of pending.items) {
        delete ui.claims[item.recipient];
        delete ui.rowMessages[item.recipient];
        ui.unbindPending.delete(item.recipient);
        clearSelection(item.recipient);
      }
      if (pending.kind === 'tranche') ui.notPaid = !success;
      ui.results = ui.results.filter((r) => r.hash !== pending.hash);
      ui.compareError = undefined;
      ui.recovery = { hash: pending.hash, text: success ? copy.earlierSuccess :
        outcome === 'expired' ? copy.earlierExpired : copy.earlierFailed, kind: success ? 'status' : 'alert' };
    } finally {
      checking = false;
      if (state?.pending && storage.current()) {
        recoveryTimer ??= window.setInterval(() => void checkEarlier(), POLL_MS);
      } else {
        window.clearInterval(recoveryTimer);
        recoveryTimer = undefined;
      }
      render();
    }
  }

  let refreshing: Promise<void> | null = null;
  let countersFailure: unknown = new Error(copy.refreshing);

  function refresh(): Promise<void> {
    if (!refreshing) {
      const task = readAll().finally(() => {
        if (refreshing === task) refreshing = null;
      });
      refreshing = task;
    }
    return refreshing;
  }

  async function readAll(): Promise<void> {
    if (!state || !setupComplete(state) || !storage.current()) return;
    const org = state;
    void checkEarlier();
    ui.counters = { ...ui.counters, state: 'loading' };
    render();
    try {
      const [data, ref] = await Promise.all([readCounters(contractId()), latestLedgerReference().catch(() => ui.ledgerRef)]);
      if (!current(org)) return;
      ui.counters = { state: 'ready', data, at: new Date() };
      if (ref) ui.ledgerRef = ref;
    } catch (e) {
      if (!current(org)) return;
      countersFailure = e;
      const x = explainError(e);
      ui.counters = { ...ui.counters, state: 'error', error: x.text };
      if (x.name === 'OrganisationGone') void lookForOrganisation();
    }
    render();
    void readClaims();
  }

  async function readClaims(): Promise<void> {
    // Claims of paid registrations, a few at a time.
    const org = state;
    if (!org) return;
    const paid = byStatus(org, 'paid');
    for (const group of splitBatches(paid, 4)) {
      if (!current(org)) return;
      await Promise.all(group.map(async (r) => {
        try {
          const claim = await readClaim(org.setup.contractId!, r.claimId!);
          if (current(org) && state && findRegistration(state, r.recipient) === r) ui.claims[r.recipient] = claim;
        } catch {
          /* keep what we had */
        }
      }));
    }
    if (paid.length && current(org)) render();
  }

  /** What the contract holds. Throws the reason when it cannot be read. */
  async function funds() {
    if (!ui.counters.data) await refresh();
    const d = ui.counters.data;
    if (!d) throw countersFailure;
    return { usdc: d.usdc, xlm: d.xlm, firstTrancheCap: d.config.firstTrancheCap, openingXlm: d.config.openingXlm };
  }

  function displayedAmount(recipient: string, kind: 'amt' | 'tranche'): string {
    const input = document.getElementById(`${kind}-${recipient}`) as HTMLInputElement | null;
    const drafts = kind === 'amt' ? ui.amountDrafts : ui.trancheDrafts;
    const expected = drafts[recipient] ?? sharedAmount(ui, state!);
    // Freeze the exact input across the redraw and any wait for another write.
    const amount = input?.value ?? expected;
    if (amount !== expected) drafts[recipient] = amount;
    return amount;
  }

  function openingItem(r: Registration, text: string): OpeningItem {
    const previous = byStatus(state!, 'unbound').filter((p) => p.claimId === r.claimId)
      .sort((a, b) => b.payments.at(-1)!.tranche - a.payments.at(-1)!.tranche)[0];
    return {
      recipient: r.recipient, token: r.token, claimId: r.claimId!, attestation: r.attestation!, amount: toStroops(text),
      previous: previous && { recipient: previous.recipient, tranche: previous.payments.at(-1)!.tranche },
    };
  }

  async function sendSelected(): Promise<void> {
    if (ui.sending || ui.compareBusy || !state || !setupComplete(state) || unresolved() || !storage.current()) return;
    const chosen = byStatus(state, 'attested').filter((r) => ui.selected.has(r.recipient));
    const items = chosen.map((r) => ({ recipient: r.recipient, amount: displayedAmount(r.recipient, 'amt') }));
    ui.sending = true; // set before any await: a second click finds the panel busy
    const ended = beginPayment();
    ui.selectionError = undefined;
    ui.amountErrors = {};
    render();
    try {
      const f = await funds();
      const check = checkSelection(items, f);
      if (!check.ok) {
        for (const [who, p] of Object.entries(check.problems)) ui.amountErrors[who] = amountText(p);
        if (check.overall === 'empty') ui.selectionError = copy.selectionEmpty;
        if (check.overall === 'usdc') ui.selectionError = fill(copy.selectionUsdc, { total: displayUsdc(check.total), have: displayUsdc(f.usdc) });
        if (check.overall === 'xlm') ui.selectionError = fill(copy.selectionXlm, { count: Number(f.xlm / f.openingXlm) });
        if ((check.overall === 'usdc' || check.overall === 'xlm') && spent(f)) ui.spentAt = 'pay';
        return;
      }
      const openings = chosen.map((r, i) => openingItem(r, items[i]!.amount));
      await sendBatches(openings, { request: (items) => ({ kind: 'opening', items }), title: batchTitle, check: checkEffects });
    } catch (e) {
      ui.selectionError = explain(e).text;
    } finally {
      ui.sending = false;
      ended();
      void checkEarlier();
      render();
      void refresh();
    }
  }

  /** One transaction after the other. The first that does not go through stops those after it. */
  async function sendBatches<T>(all: T[], how: {
    request(batch: T[]): WriteRequest; title: typeof batchTitle; check(block: ResultBlock, hash: string, batch: T[]): Promise<void>;
  }): Promise<void> {
    const batches = splitBatches(all);
    const blocks: ResultBlock[] = batches.map((b, i) => ({ title: how.title('progress', { index: i + 1, count: batches.length, size: b.length }), rows: [] }));
    ui.results = blocks;
    render();
    const checks: Array<Promise<void>> = [];
    for (const [i, batch] of batches.entries()) {
      const block = blocks[i]!;
      const label = { index: i + 1, count: batches.length, size: batch.length };
      try {
        const hash = await write(how.request(batch));
        block.title = how.title('sent', label);
        block.hash = hash;
        block.checking = true;
        render();
        // "Paid" takes the place of the amount; in a small window its button stood further down.
        if (ui.view === 'pay' && !byStatus(state!, 'attested').length) window.scrollTo(0, 0);
        checks.push(how.check(block, hash, batch));
      } catch (e) {
        const x = explain(e);
        block.title = e instanceof TxUnknownError ? copy.checkingEarlier :
          fill(copy.batchFailed, { ...label, text: x.text });
        if (x.hash) block.hash = x.hash;
        render();
        break;
      }
    }
    await Promise.all(checks);
  }

  async function checkEffects(block: ResultBlock, hash: string, batch: readonly OpeningItem[]): Promise<void> {
    const org = state!;
    try {
      const result = await verifyOpenings(hash, batch);
      if (!current(org)) return;
      block.rows = batch.map((it) => {
        const c = result.get(it.recipient)!;
        const code = findRegistration(state!, it.recipient)?.addressCode ?? '';
        return { code, ...openingEffects(c, it.amount) };
      });
    } catch (e) {
      block.error = explainError(e).text;
    }
    block.checking = false;
    render();
  }

  async function checkCredits(block: ResultBlock, hash: string, batch: readonly TrancheItem[]): Promise<void> {
    const org = state!;
    const credited = await verifyCredits(hash, batch).catch(() => false);
    if (!current(org)) return;
    if (!credited) block.error = fill(copy.effectsMissing, { problems: 'account_credited' });
    block.checking = false;
    render();
  }

  const trancheItem = (r: Registration, amount: bigint): TrancheItem =>
    ({ recipient: r.recipient, claimId: r.claimId!, tranche: r.payments.at(-1)!.tranche, amount });

  /** The next payment for everyone chosen, together. */
  async function payChosen(): Promise<void> {
    if (!state || !setupComplete(state) || writeBusy(ui, state) || !storage.current()) return;
    const chosen = byStatus(state, 'paid').filter((r) => ui.again.has(r.recipient));
    if (!chosen.length) return;
    const amounts = chosen.map((r) => displayedAmount(r.recipient, 'tranche'));
    ui.sending = true; // set before any await: a second click finds the panel busy
    for (const r of chosen) {
      ui.rowBusy[r.recipient] = true;
      delete ui.rowMessages[r.recipient];
    }
    const ended = beginPayment();
    ui.againError = undefined;
    ui.results = [];
    render();
    try {
      const f = await funds();
      const problems = amounts.map((text) => checkTrancheAmount(text, f.usdc));
      for (const [i, p] of problems.entries()) if (p) ui.rowMessages[chosen[i]!.recipient] = { text: amountText(p, f.usdc), kind: 'alert' };
      if (problems.some((p) => p)) return;
      const items = chosen.map((r, i) => trancheItem(r, toStroops(amounts[i]!)));
      const total = items.reduce((sum, it) => sum + it.amount, 0n);
      if (total > f.usdc) {
        ui.againError = fill(copy.selectionUsdc, { total: displayUsdc(total), have: displayUsdc(f.usdc) });
        return;
      }
      await sendBatches(items, { request: (batch) => ({ kind: 'tranche', items: batch }), title: againTitle, check: checkCredits });
    } catch (e) {
      ui.againError = explain(e).text;
    } finally {
      // Not when some of them have their money, nor while the outcome is open.
      ui.notPaid = !state?.pending && !chosen.some((r) => !ui.again.has(r.recipient));
      ui.sending = false;
      for (const r of chosen) ui.rowBusy[r.recipient] = false;
      ended();
      void checkEarlier();
      render();
      void refresh();
    }
  }

  async function payTranche(recipient: string): Promise<void> {
    if (!state || unresolved() || ui.rowBusy[recipient] || !storage.current()) return;
    const reg = findRegistration(state, recipient);
    if (!reg || reg.status !== 'paid' || !reg.claimId) return;
    const text = displayedAmount(recipient, 'tranche');
    const org = state;
    ui.rowBusy[recipient] = true;
    delete ui.rowMessages[recipient];
    const ended = beginPayment();
    render();
    try {
      const f = await funds();
      const problem = checkTrancheAmount(text, f.usdc);
      if (problem) {
        ui.rowMessages[recipient] = { text: amountText(problem, f.usdc), kind: 'alert' };
        ui.notPaid = true;
        if (problem === 'usdc' && spent(f)) ui.spentAt = recipient;
        return;
      }
      const amount = toStroops(text);
      const item = trancheItem(reg, amount);
      const hash = await write({ kind: 'tranche', items: [item] });
      const tranche = item.tranche + 1;
      ui.rowMessages[recipient] = { text: fill(copy.trancheSent, { tranche, amount: displayUsdc(amount) }), kind: 'status', hash };
      render();
      const credited = await verifyCredits(hash, [item]).catch(() => false);
      if (!current(org)) return;
      if (!credited) ui.rowMessages[recipient] = { text: fill(copy.effectsMissing, { problems: 'account_credited' }), kind: 'alert', hash };
    } catch (e) {
      if (!(e instanceof TxUnknownError)) ui.notPaid = true;
      const x = explain(e);
      ui.rowMessages[recipient] = { text: x.text, kind: 'alert', hash: x.hash };
    } finally {
      ui.rowBusy[recipient] = false;
      ended();
      void checkEarlier();
      render();
      void refresh();
    }
  }

  async function confirmUnbind(recipient: string): Promise<void> {
    if (!state || unresolved() || ui.rowBusy[recipient] || !storage.current()) return;
    const reg = findRegistration(state, recipient);
    if (!reg?.claimId || reg.status !== 'paid') return;
    ui.rowBusy[recipient] = true;
    render();
    try {
      const target = { recipient, claimId: reg.claimId, tranche: reg.payments.at(-1)!.tranche };
      const hash = await write({ kind: 'unbind', target });
      ui.unbindPending.delete(recipient);
      ui.notice = { text: copy.unbound, kind: 'status' };
      ui.rowMessages[recipient] = { text: copy.unbound, kind: 'status', hash };
    } catch (e) {
      const x = explain(e);
      ui.rowMessages[recipient] = { text: x.text, kind: 'alert', hash: x.hash };
    } finally {
      ui.rowBusy[recipient] = false;
      void checkEarlier();
      render();
    }
  }

  async function exportPayments(): Promise<void> {
    if (!state || ui.report === 'reading') return;
    const org = state;
    const count = countPayments(org);
    // A payment whose outcome is open, or one that came in while the others were read, would be missing from the file.
    const complete = () => !state?.pending && countPayments(state!) === count;
    ui.report = complete() ? 'reading' : { text: copy.exportBusy, kind: 'alert' };
    render();
    if (ui.report !== 'reading') return;
    let report: Ui['report'];
    try {
      const csv = await paymentReport(org, horizonTransaction);
      if (!current(org)) {
        ui.report = undefined;
        render();
        return;
      }
      if (!complete()) throw new Error(copy.exportBusy);
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = reportFileName(new Date());
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      report = { text: fill(count === 1 ? copy.exportDone.one : copy.exportDone.other, { count }), kind: 'status' };
    } catch {
      report = !current(org) ? undefined : { text: complete() ? copy.exportFailed : copy.exportBusy, kind: 'alert' };
    }
    ui.report = report;
    render();
  }

  // ---------------------------------------------------------------- comparison

  function compareRegistration() {
    if (!state) return undefined;
    const candidates = state.registrations.filter((r) => r.status === 'attested' || r.recipient === ui.compareTarget);
    return candidates.find((r) => r.recipient === ui.compareTarget) ?? candidates[0];
  }

  function checkComparisonAccount(): void {
    const org = state;
    const reg = compareRegistration();
    if (!org || !reg || reg.status !== 'attested' || reg.comparison || ui.accountStatus[reg.recipient]) return;
    const recipient = reg.recipient;
    ui.accountStatus[recipient] = 'checking';
    void accountExists(recipient).then((exists) => exists ? 'open' as const : 'missing' as const,
      () => 'error' as const).then((status) => {
      if (!current(org) || !state || findRegistration(state, recipient) !== reg) return;
      ui.accountStatus[recipient] = status;
      render();
    });
  }

  async function compareToday(): Promise<void> {
    const reg = compareRegistration();
    if (!state || !setupComplete(state) || !reg || reg.status !== 'attested' || reg.comparison || ui.compareBusy || ui.sending ||
        unresolved() || ui.accountStatus[reg.recipient] !== 'missing') return;
    const org = state;
    ui.compareTarget = reg.recipient;
    ui.compareBusy = 'today';
    ui.compareError = undefined;
    render();
    try {
      const r = await enqueue(org, () => todaysPath(keys(), reg.recipient, '1'));
      ui.networkTrouble = false;
      if (current(org)) set(recordComparison(state!, reg.recipient, {
        classicHash: r.hash, resultCode: r.resultCode, ledgerFailed: r.ledgerFailed, verified: r.verified,
      }));
    } catch (e) {
      if (e instanceof Error && e.message === copy.alreadyOpen) ui.accountStatus[reg.recipient] = 'open';
      ui.compareError = explain(e).text;
    } finally {
      ui.compareBusy = null;
      render();
    }
  }

  async function compareFarfield(): Promise<void> {
    const reg = compareRegistration();
    if (!state || unresolved() || !reg || reg.status !== 'attested' || !confirmedMissing(reg.comparison) || ui.compareBusy || ui.sending) return;
    const org = state;
    const text = displayedAmount(reg.recipient, 'amt');
    ui.compareTarget = reg.recipient;
    ui.compareBusy = 'farfield';
    ui.compareError = undefined;
    const ended = beginPayment();
    render();
    try {
      const f = await funds();
      const check = checkSelection([{ recipient: reg.recipient, amount: text }], f);
      if (!check.ok) {
        const p = check.problems[reg.recipient];
        ui.compareError = p ? amountText(p) : check.overall === 'usdc' ? fill(copy.amountUsdc, { have: displayUsdc(f.usdc) }) :
          fill(copy.selectionXlm, { count: Number(f.xlm / f.openingXlm) });
        if (!p && spent(f)) ui.spentAt = 'compare';
        return;
      }
      const amount = toStroops(text);
      const hash = await write({ kind: 'opening', items: [openingItem(reg, text)] });
      ui.compareResult = { recipient: reg.recipient };
      render();
      try {
        const c = (await verifyOpenings(hash, [{ recipient: reg.recipient, amount }])).get(reg.recipient)!;
        if (!current(org)) return;
        ui.compareResult = { recipient: reg.recipient, effects: openingEffects(c, amount) };
      } catch (e) {
        ui.compareResult = { recipient: reg.recipient, effects: { warning: explainError(e).text } };
      }
    } catch (e) {
      ui.compareError = explain(e).text;
    } finally {
      ui.compareBusy = null;
      ended();
      void checkEarlier();
      render();
      void refresh();
    }
  }

  // ---------------------------------------------------------------- handlers

  function nextPerson(): void {
    handOver();
    goTo('register');
  }

  const handlers: Handlers = {
    startSetup: () => void startSetup(),
    requestReset,
    cancelReset: () => {
      ui.resetPending = false;
      render();
    },
    confirmReset,
    reload: () => location.reload(),
    showView: goTo,
    openStep(view) {
      goTo(view);
      settled();
    },
    openPractice() {
      practice.show();
      handOver();
      stopCamera();
      render();
      document.getElementById('register-title')?.focus({ preventScroll: true });
    },
    newPractice: nextPerson,
    realPhone() {
      handOver();
      practice.hide();
      goTo('register');
    },
    nextPerson,
    bringForward(recipient) {
      ui.front = recipient;
      ui.notice = undefined;
      render();
      document.getElementById('approve-title')?.focus({ preventScroll: true });
    },
    pasteDraft(text) {
      ui.pasteDraft = text;
    },
    paste,
    startCamera: () => void startCamera(),
    stopCamera,
    refDraft(recipient, value) {
      ui.refDrafts[recipient] = value;
      if (ui.refErrors[recipient]) {
        delete ui.refErrors[recipient];
      }
      updateHash(recipient);
      showNext();
    },
    attest,
    wrongCode(recipient) {
      const reg = state && findRegistration(state, recipient);
      if (!reg) return;
      // The practice phone lies here, so nobody else owns its code: it starts again, and what it signed is not
      // accepted any more. On any other phone somebody may own that code, so it goes on waiting.
      const ours = practicePerson() === reg && set(removeApproval(state!, recipient));
      if (ours) practice.restart();
      ui.front = undefined;
      goTo('register');
      ui.notice = { text: fill(ours ? copy.wrongCodePractice : copy.wrongCodeNotice, { code: reg.addressCode }), kind: 'status' };
      render();
    },
    remove(recipient) {
      if (!state || writeBusy(ui, state)) return;
      const next = removeApproval(state, recipient);
      if (next !== state && set(next)) {
        clearSelection(recipient);
        ui.notice = undefined;
        // What this phone signed is not accepted again, so it starts with a new person.
        if (practice.recipient() === recipient) practice.restart();
      }
      render();
    },
    refresh() {
      ui.accountStatus = {};
      void refresh();
    },
    sharedAmount(value) {
      if (!state) return;
      const one = onlyOne(state);
      if (one) delete ui.amountDrafts[one.recipient];
      const text = value.trim();
      // Half an amount is nobody's: it stays in the field and stops the payment until it is complete.
      const kept = parseAmount(text).ok && !(writeBusy(ui, state) && !ui.setupRunning) && set({ ...state, defaultAmount: text });
      ui.amountDraft = kept ? undefined : value;
      const corrected = !!ui.selectionError || Object.keys(ui.amountErrors).length > 0;
      ui.selectionError = undefined;
      ui.amountErrors = {};
      if (corrected) render();
      else showAmounts(ui, state);
    },
    amountDraft(recipient, value) {
      // With one person to pay there is one amount, in both of its fields.
      if (state && onlyOne(state)?.recipient === recipient) return handlers.sharedAmount(value);
      ui.amountDrafts[recipient] = value;
      if (state) showAmounts(ui, state);
    },
    toggle(recipient, on) {
      if (on) ui.selected.add(recipient);
      else ui.selected.delete(recipient);
      render();
    },
    toggleAll(on) {
      if (!state) return;
      for (const r of byStatus(state, 'attested')) {
        if (on) ui.selected.add(r.recipient);
        else ui.selected.delete(r.recipient);
      }
      render();
    },
    sendSelected: () => void sendSelected(),
    trancheDraft(recipient, value) {
      ui.trancheDrafts[recipient] = value;
      if (state) showChosen(ui, state);
    },
    toggleAgain(recipient, on) {
      if (on) ui.again.add(recipient);
      else ui.again.delete(recipient);
      render();
    },
    toggleAllAgain(on) {
      ui.again = new Set(on && state ? byStatus(state, 'paid').map((r) => r.recipient) : []);
      render();
    },
    payChosen: () => void payChosen(),
    payTranche: (r) => void payTranche(r),
    requestUnbind(r) {
      ui.unbindPending.add(r);
      render();
    },
    cancelUnbind(r) {
      ui.unbindPending.delete(r);
      render();
    },
    confirmUnbind: (r) => void confirmUnbind(r),
    exportPayments: () => void exportPayments(),
    compareTarget(r) {
      ui.compareTarget = r;
      ui.compareError = undefined;
      render();
    },
    compareToday: () => void compareToday(),
    compareFarfield: () => void compareFarfield(),
  };

  document.title = copy.pageTitle;
  window.addEventListener('pagehide', stopCamera);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopCamera();
  });
  window.addEventListener('storage', (event) => {
    if ((event.key === STORAGE_KEY || event.key === null) && !storage.current()) {
      stopCamera();
      render();
    }
  });
  document.addEventListener('toggle', ({ target }) => { if ((target as Element).id === 'menu') showNext(); }, true);
  // The menu closes like any other: a press beside it, or Escape.
  document.addEventListener('click', ({ target }) => {
    const menu = document.getElementById('menu') as HTMLDetailsElement | null;
    if (menu?.open && !menu.contains(target as Node)) menu.open = false;
  });
  document.addEventListener('keydown', ({ key }) => {
    const menu = document.getElementById('menu') as HTMLDetailsElement | null;
    if (key !== 'Escape' || !menu?.open) return;
    menu.open = false;
    menu.querySelector('summary')?.focus();
  });
  if (leftUnsent() && state && !state.pending) ui.notice = { text: copy.notSent, kind: 'status' };
  preparing(false);
  render();
  if (state) readInbox();
  if (setupComplete(state)) organisationReady();
  // Back on the page with the browser's own buttons: whoever left in the middle of the setup finds it going on.
  else if (state && (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'back_forward') void startSetup();
  else if (state && !state.setup.error) {
    // The page was closed in the middle of the setup, or another tab has it: show where it stopped.
    set({ ...state, setup: { ...state.setup, error: { step: nextSetupStep(state.setup.done) ?? 'register-officer', message: copy.setupInterrupted } } });
    render();
  }
}

const root = document.getElementById('org');
if (root) {
  try {
    start(root, readPanelConfig(document.getElementById('farfield-config')?.textContent ?? 'null'));
  } catch {
    root.textContent = copy.configError;
  }
}
