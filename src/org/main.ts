/**
 * Organisation panel: wiring between the stored state, the TESTNET calls and the view.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import type { PayoutCheck } from '../core/effects';
import { openHandoff, type HandoffEndpoint } from '../core/handoff';
import { splitBatches } from '../core/limits';
import { TESTNET, USDC, toStroops } from '../core/network';
import { nextSetupStep, runSetupStep } from '../core/org-setup';
import { transactionOutcome, TxFailedError, TxUnknownError } from '../core/submit';
import { accountExists, horizonTransaction, rpcServer } from '../core/testnet';
import { PRODUCT_NAME } from '../core/brand';
import { readQrFrame } from '../recipient/qr-scan';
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
  verifyCredit,
  verifyOpenings,
  type OpeningItem,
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
  normalizeRef,
  parseAmount,
  programmeNumbers,
  recordComparison,
  removeApproval,
  settleWrite,
  setupComplete,
  toHex,
  type AmountProblem,
  type OrgState,
  type Registration,
  type RegistrationSource,
  type TokenProblem,
} from './model';
import { countPayments, paymentReport, reportFileName } from './payment-report';
import { batchTitle, copy, fill } from './strings';
import { PanelStorage } from './storage';
import { drawPanel, initialUi, showClaimHash, writeBusy, type Handlers, type OpeningEffects, type ResultBlock, type Ui } from './view';

const POLL_MS = 3_000;
const GUIDE_STORAGE_KEY = 'farfield-org/guide-hidden';
const errorLine = (x: { name: string; text: string }) => fill(copy.errorLine, { name: x.name, text: x.text });

function openingEffects(check: PayoutCheck, amount: bigint): OpeningEffects {
  return check.ok ? { amount: displayUsdc(amount) }
    : { warning: fill(copy.effectsMissing, { problems: check.problems.join('; ') }) };
}

function start(root: HTMLElement, config: PanelConfig): void {
  const storage = new PanelStorage();
  let state: OrgState | null = storage.result.status === 'ready' ? storage.result.state : null;
  let ui = initialUi();
  try {
    ui.guideHidden = window.localStorage.getItem(GUIDE_STORAGE_KEY) === 'true';
  } catch {
    // The guide is visible by default if storage is blocked.
  }
  let pollTimer: number | undefined;
  let cameraStop: (() => void) | undefined;
  let polling = false;

  function set(next: OrgState): boolean {
    if (!storage.save(next)) return false;
    state = next;
    return true;
  }

  /** Explain why a step was not completed. */
  function explain(e: unknown): Explained {
    const x = explainError(e);
    ui.networkTrouble = isNetworkTrouble(x);
    return x;
  }

  function current(org: OrgState): boolean {
    return state?.programSalt === org.programSalt && state.setup.contractId === org.setup.contractId &&
      state.keys.sender === org.keys.sender && storage.current();
  }

  function render(): void {
    const storageOk = storage.current();
    const result = storage.result;
    const storageError = result.status === 'corrupt' ? (result.backupKey
      ? fill(copy.storageDamaged, { key: result.backupKey }) : copy.backupFailed)
      : result.status === 'changed' ? copy.stalePanel : copy.storageError;
    if (storageOk && ui.view === 'manager') checkComparisonAccount();
    // A paid row leaves the list above the comparison: the two results stay where the person is watching.
    const comparisonTop = () => document.getElementById('compare')?.getBoundingClientRect().top;
    const before = ui.compareBusy ? comparisonTop() : undefined;
    drawPanel(root, { config, state, ui, storageOk, storageError }, handlers);
    const after = before === undefined ? undefined : comparisonTop();
    if (before !== undefined && after !== undefined) window.scrollBy(0, after - before);
    if (state) for (const r of byStatus(state, 'received')) updateHash(r.recipient);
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
    const res = await fetch(new URL(config.wasmUrl, location.href).href, { cache: 'no-store' });
    if (!res.ok) throw new Error(`could not load the contract file (HTTP ${res.status})`);
    const wasm = new Uint8Array(await res.arrayBuffer());
    if (toHex(sha256(wasm)) !== config.wasmSha256) throw new Error('the contract file does not match its checksum');
    return wasm;
  }

  async function startSetup(): Promise<void> {
    if (writeBusy(ui, state) || !storage.current() || setupComplete(state)) return;
    if (!state && !set(newOrgState(freshKeys(), randomSalt(), now()))) return render();
    ui.setupRunning = true;
    if (!set({ ...state!, setup: { ...state!.setup, error: undefined } })) {
      ui.setupRunning = false;
      return render();
    }
    render();
    for (;;) {
      const step = nextSetupStep(state!.setup.done);
      if (!step) break;
      ui.stepStatus[step] = 'running';
      render();
      const org = state!;
      try {
        const res = await enqueue(org, () => runSetupStep(step, { keys: keys(), contractId: org.setup.contractId, loadWasm }));
        if (!current(org)) break;
        const s = state!.setup;
        if (!set({ ...state!, setup: { ...s, done: [...s.done, step], txs: { ...s.txs, ...res.txs }, contractId: res.contractId ?? s.contractId } })) break;
        ui.stepStatus[step] = res.skipped ? 'skipped' : 'done';
        ui.networkTrouble = false;
      } catch (e) {
        if (!current(org)) break;
        ui.stepStatus[step] = 'failed';
        set({ ...state!, setup: { ...state!.setup, error: { step, message: explain(e).text } } });
        break;
      }
      render();
    }
    ui.setupRunning = false;
    render();
    if (setupComplete(state)) organisationReady();
  }

  function organisationReady(): void {
    void refresh();
    if (config.served === 'kiosk' && pollTimer === undefined) {
      void poll();
      pollTimer = window.setInterval(() => void poll(), POLL_MS);
    }
  }

  function requestReset(): void {
    if (writeBusy(ui, state) || !storage.current()) return;
    ui.resetPending = true;
    render();
  }

  function confirmReset(): void {
    if (!ui.resetPending || writeBusy(ui, state) || !storage.save(null)) return render();
    state = null;
    stopCamera();
    window.clearInterval(pollTimer);
    pollTimer = undefined;
    refreshing = null;
    const { view, guideHidden } = ui;
    ui = { ...initialUi(), view, guideHidden };
    render();
  }

  // ---------------------------------------------------------------- intake

  function intake(text: string, source: RegistrationSource): { ok: boolean; message: string; code?: string } {
    if (!state) return { ok: false, message: copy.setupTitle };
    if (!storage.current()) return { ok: false, message: copy.stalePanel };
    const res = addRegistration(state, text, source, now(), tokenCheck());
    if (res.changed) {
      // No payment can be in flight during the setup, so an early registration is simply kept.
      if (!ui.setupRunning && writeBusy(ui, state)) return { ok: false, message: copy.writeBusy };
      if (!set(res.state)) return { ok: false, message: copy.storageError };
      clearSelection(res.registration!.recipient);
    }
    if (res.problem) return { ok: false, message: problemText(res.problem), code: res.problem.kind === 'duplicate' ? res.problem.registration.addressCode : undefined };
    const code = res.registration!.addressCode;
    return { ok: true, message: fill(source === 'tab' ? copy.addedFromTab : copy.added, { code }), code };
  }

  function paste(text: string): void {
    const r = intake(text, 'paste');
    ui.officerNotice = { text: r.message, kind: r.ok ? 'status' : 'alert' };
    render();
    if (r.ok) {
      const area = document.getElementById('paste-token') as HTMLTextAreaElement | null;
      if (area) area.value = '';
    }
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
    ui.officerNotice = { text: r.message, kind: r.ok ? 'status' : 'alert' };
    render();
  });

  async function poll(): Promise<void> {
    if (polling || !state || !setupComplete(state) || writeBusy(ui, state) || !storage.current()) return;
    const org = state;
    polling = true;
    try {
      const res = await fetch('/api/registrations', { cache: 'no-store', headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const records = (await res.json()) as Array<{ token: string }>;
      if (!current(org) || writeBusy(ui, state)) return;
      if (!Array.isArray(records)) throw new Error('bad inbox');
      const merged = mergeInbox(state, records, now(), tokenCheck());
      const hadError = ui.inboxError;
      ui.inboxError = false;
      if (merged.added > 0 && set(merged.state)) {
        for (const r of byStatus(merged.state, 'received')) clearSelection(r.recipient);
      }
      if (merged.added > 0 || hadError) render();
    } catch {
      if (current(org) && !ui.inboxError) {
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
              const r = intake(text, 'scan');
              ui.officerNotice = { text: r.message, kind: r.ok ? 'status' : 'alert' };
              render();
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
    const ref = normalizeRef(raw);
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
    if (!reg || reg.status !== 'received') return;
    // Sign what the card says. The next unused example may have changed since the card was drawn.
    const field = document.getElementById(`ref-${recipient}`) as HTMLInputElement | null;
    if (field) ui.refDrafts[recipient] ??= field.value;
    const result = checkedClaim(state, recipient);
    if (result.error !== undefined) {
      ui.refErrors[recipient] = result.error;
      render();
      return;
    }
    const ledger = currentLedger();
    if (ledger !== undefined && reg.validUntilLedger <= ledger) {
      ui.refErrors[recipient] = fill(copy.tokenExpired, { ledger: reg.validUntilLedger });
      render();
      return;
    }
    const { ref: n, claim } = result;
    const attestation = officerAttestation(keys().officer, contractId(), claim, recipient);
    if (!set(attestRegistration(state, recipient, { ref: n, claimId: claim, attestation, now: now() }))) return render();
    delete ui.refErrors[recipient];
    delete ui.refDrafts[recipient];
    ui.officerNotice = { text: fill(copy.attestedLine, { code: reg.addressCode, ref: n }), kind: 'status' };
    render();
    // Nobody left to attest: the guide's button is what comes next.
    if (!ui.guideHidden && !byStatus(state, 'received').length) document.getElementById('guide-go')?.focus();
  }

  // ---------------------------------------------------------------- manager

  function clearSelection(recipient: string, resetComparison = true): void {
    ui.selected.delete(recipient);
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

  function write(request: WriteRequest): Promise<string> {
    const org = state!;
    return enqueue(org, async () => {
      ui.recovery = undefined;
      const { prepared, pending } = await prepareWrite(contractId(), keys(), request);
      if (!current(org) || !set({ ...state!, pending })) throw new Error(copy.storageError);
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
      for (const item of pending.items) {
        delete ui.claims[item.recipient];
        delete ui.rowMessages[item.recipient];
        ui.unbindPending.delete(item.recipient);
        clearSelection(item.recipient);
      }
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
      ui.counters = { ...ui.counters, state: 'error', error: explainError(e).text };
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

  async function funds() {
    if (!ui.counters.data) await refresh();
    const d = ui.counters.data;
    if (!d) return null;
    return { usdc: d.usdc, xlm: d.xlm, firstTrancheCap: d.config.firstTrancheCap, openingXlm: d.config.openingXlm };
  }

  function displayedAmount(recipient: string, kind: 'amt' | 'tranche'): string {
    const input = document.getElementById(`${kind}-${recipient}`) as HTMLInputElement | null;
    const drafts = kind === 'amt' ? ui.amountDrafts : ui.trancheDrafts;
    // Freeze the exact input across the redraw and any wait for another write.
    const amount = input?.value ?? '';
    if (amount !== (drafts[recipient] ?? state!.defaultAmount)) drafts[recipient] = amount;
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
    if (ui.sending || ui.compareBusy || !state || unresolved() || !storage.current()) return;
    const chosen = byStatus(state, 'attested').filter((r) => ui.selected.has(r.recipient));
    const items = chosen.map((r) => ({ recipient: r.recipient, amount: displayedAmount(r.recipient, 'amt') }));
    ui.sending = true; // set before any await: a second click finds the panel busy
    ui.selectionError = undefined;
    ui.amountErrors = {};
    render();
    try {
      const f = await funds();
      if (!f) {
        ui.selectionError = ui.counters.error ?? copy.countersError;
        return;
      }
      const check = checkSelection(items, f);
      if (!check.ok) {
        for (const [who, p] of Object.entries(check.problems)) ui.amountErrors[who] = amountText(p);
        if (check.overall === 'empty') ui.selectionError = copy.selectionEmpty;
        if (check.overall === 'usdc') ui.selectionError = fill(copy.selectionUsdc, { total: displayUsdc(check.total), have: displayUsdc(f.usdc) });
        if (check.overall === 'xlm') ui.selectionError = fill(copy.selectionXlm, { count: Number(f.xlm / f.openingXlm) });
        return;
      }
      const openings = chosen.map((r, i) => openingItem(r, items[i]!.amount));
      await sendBatches(openings);
    } finally {
      ui.sending = false;
      void checkEarlier();
      render();
      void refresh();
    }
  }

  async function sendBatches(openings: OpeningItem[]): Promise<void> {
    const batches = splitBatches(openings);
    const blocks: ResultBlock[] = batches.map((b, i) => ({ title: batchTitle('progress', { index: i + 1, count: batches.length, size: b.length }), rows: [] }));
    ui.results = blocks;
    render();
    const checks: Array<Promise<void>> = [];
    for (const [i, batch] of batches.entries()) {
      const block = blocks[i]!;
      const label = { index: i + 1, count: batches.length, size: batch.length };
      try {
        const hash = await write({ kind: 'opening', items: batch });
        block.title = batchTitle('sent', label);
        block.hash = hash;
        block.checking = true;
        render();
        checks.push(checkEffects(block, hash, batch));
      } catch (e) {
        const x = explain(e);
        block.title = e instanceof TxUnknownError ? copy.checkingEarlier :
          fill(copy.batchFailed, { ...label, name: x.name, text: x.text });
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

  async function payTranche(recipient: string): Promise<void> {
    if (!state || unresolved() || ui.rowBusy[recipient] || !storage.current()) return;
    const reg = findRegistration(state, recipient);
    if (!reg || reg.status !== 'paid' || !reg.claimId) return;
    const text = displayedAmount(recipient, 'tranche');
    const org = state;
    ui.rowBusy[recipient] = true;
    delete ui.rowMessages[recipient];
    render();
    try {
      const f = await funds();
      const problem = checkTrancheAmount(text, f?.usdc ?? 0n);
      if (problem) {
        ui.rowMessages[recipient] = { text: amountText(problem, f?.usdc), kind: 'alert' };
        return;
      }
      const amount = toStroops(text);
      const target = { recipient, claimId: reg.claimId, tranche: reg.payments.at(-1)!.tranche };
      const hash = await write({ kind: 'tranche', target, amount });
      const tranche = target.tranche + 1;
      ui.rowMessages[recipient] = { text: fill(copy.trancheSent, { tranche, amount: displayUsdc(amount) }), kind: 'status', hash };
      render();
      const credited = await verifyCredit(hash, recipient, amount).catch(() => false);
      if (!current(org)) return;
      if (!credited) ui.rowMessages[recipient] = { text: fill(copy.effectsMissing, { problems: 'account_credited' }), kind: 'alert', hash };
    } catch (e) {
      const x = explain(e);
      ui.rowMessages[recipient] = { text: errorLine(x), kind: 'alert', hash: x.hash };
    } finally {
      ui.rowBusy[recipient] = false;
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
      ui.officerNotice = { text: copy.unbound, kind: 'status' };
      ui.rowMessages[recipient] = { text: copy.unbound, kind: 'status', hash };
    } catch (e) {
      const x = explain(e);
      ui.rowMessages[recipient] = { text: errorLine(x), kind: 'alert', hash: x.hash };
    } finally {
      ui.rowBusy[recipient] = false;
      void checkEarlier();
      render();
    }
  }

  async function exportPayments(): Promise<void> {
    if (!state || ui.report === 'reading') return;
    const org = state;
    ui.report = 'reading';
    render();
    let report: Ui['report'];
    try {
      const url = URL.createObjectURL(new Blob([await paymentReport(org, horizonTransaction)], { type: 'text/csv' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = reportFileName(new Date());
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const count = countPayments(org);
      report = { text: fill(count === 1 ? copy.exportDone.one : copy.exportDone.other, { count }), kind: 'status' };
    } catch {
      report = { text: copy.exportFailed, kind: 'alert' };
    }
    if (!current(org)) return;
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
      // The two cards appear only now; someone the guide just brought here should see them whole.
      if (document.activeElement?.id === 'compare-title') reveal('compare', 'compare-title');
    });
  }

  async function compareToday(): Promise<void> {
    const reg = compareRegistration();
    if (!state || !reg || reg.status !== 'attested' || reg.comparison || ui.compareBusy || ui.sending ||
        unresolved() || ui.accountStatus[reg.recipient] !== 'missing') return;
    const org = state;
    ui.compareTarget = reg.recipient;
    ui.compareBusy = 'today';
    ui.compareError = undefined;
    render();
    try {
      const r = await enqueue(org, () => todaysPath(keys(), reg.recipient, '1'));
      if (current(org)) set(recordComparison(state!, reg.recipient, {
        classicHash: r.hash, resultCode: r.resultCode, ledgerFailed: r.ledgerFailed, verified: r.verified,
      }));
    } catch (e) {
      if (e instanceof Error && e.message === copy.alreadyOpen) ui.accountStatus[reg.recipient] = 'open';
      ui.compareError = errorLine(explain(e));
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
    render();
    try {
      const f = await funds();
      const check = f ? checkSelection([{ recipient: reg.recipient, amount: text }], f) : null;
      if (!check?.ok) {
        const p = check?.problems[reg.recipient];
        ui.compareError = p ? amountText(p) : check?.overall === 'usdc' ? fill(copy.amountUsdc, { have: displayUsdc(f!.usdc) }) : copy.selectionXlm;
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
        ui.compareResult = { recipient: reg.recipient, effects: { warning: errorLine(explainError(e)) } };
      }
    } catch (e) {
      ui.compareError = errorLine(explain(e));
    } finally {
      ui.compareBusy = null;
      void checkEarlier();
      render();
      void refresh();
    }
  }

  // ---------------------------------------------------------------- handlers

  /** Bring one card to the top of the window and put the focus on the control to use there. */
  function reveal(card: string, control: string): void {
    document.getElementById(card)?.scrollIntoView();
    document.getElementById(control)?.focus({ preventScroll: true });
  }

  const handlers: Handlers = {
    startSetup: () => void startSetup(),
    requestReset,
    cancelReset: () => {
      ui.resetPending = false;
      render();
    },
    confirmReset,
    toggleGuide() {
      ui.guideHidden = !ui.guideHidden;
      try {
        window.localStorage.setItem(GUIDE_STORAGE_KEY, String(ui.guideHidden));
      } catch {
        // Keep the choice for this page when storage is blocked.
      }
      render();
    },
    showView(view) {
      if (view !== ui.view) stopCamera();
      ui.view = view;
      history.replaceState(null, '', `#${view}`);
      render();
      document.getElementById(`${view}-title`)?.focus();
    },
    guide(target) {
      if (!state) return;
      const next = byStatus(state, target === 'attest' ? 'received' : 'attested')[0]?.recipient;
      if (target === 'compare') {
        const comparable = (r?: Registration) => !!r && canCompare(r, ui.accountStatus[r.recipient]);
        if (!comparable(compareRegistration())) ui.compareTarget = state.registrations.find(comparable)?.recipient;
      }
      handlers.showView(target === 'attest' ? 'officer' : 'manager');
      if (target === 'attest') reveal(`card-${next}`, `ref-${next}`);
      else if (target === 'compare') reveal('compare', 'compare-title');
      else reveal('ready', `sel-${next}`);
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
    },
    attest,
    remove(recipient) {
      if (!state || writeBusy(ui, state)) return;
      const next = removeApproval(state, recipient);
      if (next !== state && set(next)) {
        clearSelection(recipient);
        ui.officerNotice = undefined;
      }
      render();
    },
    refresh() {
      ui.accountStatus = {};
      void refresh();
    },
    defaultAmount(value) {
      ui.defaultDraft = value;
    },
    applyDefault() {
      if (!state || writeBusy(ui, state)) return;
      const value = (ui.defaultDraft ?? state.defaultAmount).trim();
      const parsed = parseAmount(value);
      ui.defaultError = parsed.ok ? undefined : amountText(parsed.problem);
      if (parsed.ok && set({ ...state, defaultAmount: value })) {
        ui.defaultDraft = undefined;
        ui.amountErrors = {};
        ui.selectionError = undefined;
      }
      render();
    },
    amountDraft(recipient, value) {
      ui.amountDrafts[recipient] = value;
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
    },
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
  render();
  if (setupComplete(state)) organisationReady();
  else if (state && !state.setup.error) {
    // The page was closed in the middle of the setup: show where it stopped.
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
