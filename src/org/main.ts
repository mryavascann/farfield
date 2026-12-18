/**
 * Organisation panel: wiring between the stored state, the TESTNET calls and the view.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import type { PayoutCheck } from '../core/effects';
import { openHandoff, type HandoffEndpoint } from '../core/handoff';
import { splitBatches } from '../core/limits';
import { TESTNET, USDC, fromStroops, toStroops } from '../core/network';
import { nextSetupStep, runSetupStep } from '../core/org-setup';
import { PRODUCT_NAME } from '../core/brand';
import { readQrFrame } from '../recipient/qr-scan';
import {
  claimIdHex,
  freshKeys,
  latestLedgerReference,
  liveKeys,
  officerAttestation,
  payNextTranche,
  randomSalt,
  readClaim,
  readCounters,
  sendOpenings,
  todaysPath,
  unbindClaim,
  verifyCredit,
  verifyOpenings,
  type OpeningItem,
} from './chain';
import { readPanelConfig, type PanelConfig } from './config';
import { explainError } from './errors';
import {
  STORAGE_KEY,
  addRegistration,
  attestRegistration,
  byStatus,
  checkRef,
  checkSelection,
  checkTrancheAmount,
  displayUsdc,
  findRegistration,
  mergeInbox,
  newOrgState,
  normalizeRef,
  parseAmount,
  parseOrgState,
  recordComparison,
  recordPayment,
  recordUnbind,
  setupComplete,
  toHex,
  type AmountProblem,
  type OrgState,
  type RegistrationSource,
  type TokenProblem,
} from './model';
import { copy, fill } from './strings';
import { drawPanel, initialUi, showClaimHash, type Handlers, type OpeningEffects, type ResultBlock } from './view';

const POLL_MS = 3_000;
const GUIDE_STORAGE_KEY = 'farfield-org/guide-hidden';
const errorLine = (x: { name: string; text: string }) => fill(copy.errorLine, { name: x.name, text: x.text });

function openingEffects(check: PayoutCheck, amount: bigint): OpeningEffects {
  return check.ok ? { amount: displayUsdc(amount) }
    : { warning: fill(copy.effectsMissing, { problems: check.problems.join('; ') }) };
}

function start(root: HTMLElement, config: PanelConfig): void {
  let storageOk = true;
  let state: OrgState | null = load();
  const ui = initialUi();
  try {
    ui.guideHidden = window.localStorage.getItem(GUIDE_STORAGE_KEY) === 'true';
  } catch {
    // The guide is visible by default if storage is blocked.
  }
  let pollTimer: number | undefined;
  let handoff: HandoffEndpoint | undefined;
  let cameraStop: (() => void) | undefined;
  let polling = false;

  function load(): OrgState | null {
    try {
      return parseOrgState(window.localStorage.getItem(STORAGE_KEY));
    } catch {
      storageOk = false;
      return null;
    }
  }

  function save(): void {
    try {
      if (state) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      else window.localStorage.removeItem(STORAGE_KEY);
      storageOk = true;
    } catch {
      storageOk = false;
    }
  }

  function set(next: OrgState): void {
    state = next;
    save();
  }

  function render(): void {
    drawPanel(root, { config, state, ui, storageOk }, handlers);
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
    if (ui.setupRunning) return;
    if (!state) set(newOrgState(freshKeys(), randomSalt(), now()));
    ui.setupRunning = true;
    set({ ...state!, setup: { ...state!.setup, error: undefined } });
    render();
    for (;;) {
      const step = nextSetupStep(state!.setup.done);
      if (!step) break;
      ui.stepStatus[step] = 'running';
      render();
      try {
        const res = await runSetupStep(step, { keys: keys(), contractId: state!.setup.contractId, loadWasm });
        const s = state!.setup;
        set({ ...state!, setup: { ...s, done: [...s.done, step], txs: { ...s.txs, ...res.txs }, contractId: res.contractId ?? s.contractId } });
        ui.stepStatus[step] = res.skipped ? 'skipped' : 'done';
      } catch (e) {
        ui.stepStatus[step] = 'failed';
        set({ ...state!, setup: { ...state!.setup, error: { step, message: explainError(e).text } } });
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
    if (!handoff) handoff = openHandoff(onHandoff);
    if (config.served === 'kiosk' && pollTimer === undefined) {
      void poll();
      pollTimer = window.setInterval(() => void poll(), POLL_MS);
    }
  }

  function requestReset(): void {
    ui.resetPending = true;
    render();
  }

  function confirmReset(): void {
    stopCamera();
    window.clearInterval(pollTimer);
    pollTimer = undefined;
    handoff?.close();
    handoff = undefined;
    state = null;
    save();
    const { view, guideHidden } = ui;
    Object.assign(ui, initialUi(), { view, guideHidden });
    render();
  }

  // ---------------------------------------------------------------- intake

  function intake(text: string, source: RegistrationSource): { ok: boolean; message: string; code?: string } {
    if (!state || !setupComplete(state)) return { ok: false, message: copy.setupTitle };
    const res = addRegistration(state, text, source, now(), tokenCheck());
    if (res.changed) set(res.state);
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

  function onHandoff(m: Parameters<Parameters<typeof openHandoff>[0]>[0]): void {
    if (m.type !== 'registration') return;
    const r = intake(m.token, 'tab');
    if (r.code) handoff?.post({ type: 'received', id: m.id, addressCode: r.code });
    else handoff?.post({ type: 'rejected', id: m.id });
    ui.officerNotice = { text: r.message, kind: r.ok ? 'status' : 'alert' };
    render();
  }

  async function poll(): Promise<void> {
    if (polling || !state || !setupComplete(state)) return;
    polling = true;
    try {
      const res = await fetch('/api/registrations', { cache: 'no-store', headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const records = (await res.json()) as Array<{ token: string }>;
      if (!Array.isArray(records)) throw new Error('bad inbox');
      const merged = mergeInbox(state, records, now(), tokenCheck());
      const hadError = ui.inboxError;
      ui.inboxError = false;
      if (merged.added > 0) set(merged.state);
      if (merged.added > 0 || hadError) render();
    } catch {
      if (!ui.inboxError) {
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
    cameraStop = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (stopped) return cameraStop();
      video.srcObject = stream;
      await video.play();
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
      cameraStop?.();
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

  function updateHash(recipient: string): void {
    const ref = normalizeRef(ui.refDrafts[recipient] ?? '');
    showClaimHash(recipient, ref && state ? claimIdHex(state.programSalt, ref) : null);
  }

  function attest(recipient: string): void {
    if (!state) return;
    const reg = findRegistration(state, recipient);
    if (!reg || reg.status !== 'received') return;
    const ref = ui.refDrafts[recipient] ?? '';
    const problem = checkRef(state, ref, recipient);
    if (problem) {
      ui.refErrors[recipient] = { empty: copy.refEmpty, 'too-long': copy.refTooLong, 'in-use': copy.refInUse }[problem];
      render();
      return;
    }
    const ledger = currentLedger();
    if (ledger !== undefined && reg.validUntilLedger <= ledger) {
      ui.refErrors[recipient] = fill(copy.tokenExpired, { ledger: reg.validUntilLedger });
      render();
      return;
    }
    const n = normalizeRef(ref);
    const claim = claimIdHex(state.programSalt, n);
    const attestation = officerAttestation(keys().officer, contractId(), claim, recipient);
    set(attestRegistration(state, recipient, { ref: n, claimId: claim, attestation, now: now() }));
    delete ui.refErrors[recipient];
    delete ui.refDrafts[recipient];
    ui.officerNotice = { text: fill(copy.attestedLine, { code: reg.addressCode, ref: n }), kind: 'status' };
    render();
  }

  // ---------------------------------------------------------------- manager

  let refreshing: Promise<void> | null = null;

  function refresh(): Promise<void> {
    refreshing ??= readAll().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function readAll(): Promise<void> {
    if (!state || !setupComplete(state)) return;
    ui.counters = { ...ui.counters, state: 'loading' };
    render();
    try {
      const [data, ref] = await Promise.all([readCounters(contractId()), latestLedgerReference().catch(() => ui.ledgerRef)]);
      ui.counters = { state: 'ready', data, at: new Date() };
      if (ref) ui.ledgerRef = ref;
    } catch (e) {
      ui.counters = { ...ui.counters, state: 'error', error: explainError(e).text };
    }
    render();
    void readClaims();
  }

  async function readClaims(): Promise<void> {
    // Claims of paid registrations, a few at a time.
    const paid = state ? byStatus(state, 'paid') : [];
    for (const group of splitBatches(paid, 4)) {
      await Promise.all(group.map(async (r) => {
        try {
          ui.claims[r.recipient] = await readClaim(contractId(), r.claimId!);
        } catch {
          /* keep what we had */
        }
      }));
    }
    if (paid.length) render();
  }

  async function funds() {
    if (!ui.counters.data) await refresh();
    const d = ui.counters.data;
    if (!d) return null;
    return { usdc: d.usdc, xlm: d.xlm, firstTrancheCap: d.config.firstTrancheCap, openingXlm: d.config.openingXlm };
  }

  function amountOf(recipient: string): string {
    return ui.amountDrafts[recipient] ?? state!.defaultAmount;
  }

  async function sendSelected(): Promise<void> {
    if (ui.sending || !state) return;
    ui.sending = true; // set before any await: a second click finds the panel busy
    ui.selectionError = undefined;
    ui.amountErrors = {};
    render();
    try {
      const f = await funds();
      const chosen = byStatus(state, 'attested').filter((r) => ui.selected.has(r.recipient));
      if (!f) {
        ui.selectionError = ui.counters.error ?? copy.countersError;
        return;
      }
      const items = chosen.map((r) => ({ recipient: r.recipient, amount: amountOf(r.recipient) }));
      const check = checkSelection(items, f);
      if (!check.ok) {
        for (const [who, p] of Object.entries(check.problems)) ui.amountErrors[who] = amountText(p);
        if (check.overall === 'empty') ui.selectionError = copy.selectionEmpty;
        if (check.overall === 'usdc') ui.selectionError = fill(copy.selectionUsdc, { total: displayUsdc(check.total), have: displayUsdc(f.usdc) });
        if (check.overall === 'xlm') ui.selectionError = fill(copy.selectionXlm, { count: Number(f.xlm / f.openingXlm) });
        return;
      }
      const openings: OpeningItem[] = chosen.map((r) => ({
        recipient: r.recipient,
        token: r.token,
        claimId: r.claimId!,
        attestation: r.attestation!,
        amount: toStroops(amountOf(r.recipient)),
      }));
      await sendBatches(openings);
    } finally {
      ui.sending = false;
      render();
      void refresh();
    }
  }

  async function sendBatches(openings: OpeningItem[]): Promise<void> {
    const batches = splitBatches(openings);
    const blocks: ResultBlock[] = batches.map((b, i) => ({ title: fill(copy.batchProgress, { index: i + 1, count: batches.length, size: b.length }), rows: [] }));
    ui.results = blocks;
    render();
    const checks: Array<Promise<void>> = [];
    for (const [i, batch] of batches.entries()) {
      const block = blocks[i]!;
      const label = { index: i + 1, count: batches.length, size: batch.length };
      try {
        const hash = await sendOpenings(contractId(), keys(), batch);
        let s = state!;
        for (const it of batch) {
          s = recordPayment(s, it.recipient, { kind: 'opening', hash, amount: fromStroops(it.amount), tranche: 1, at: now() });
          ui.selected.delete(it.recipient);
          delete ui.amountDrafts[it.recipient];
        }
        set(s);
        block.title = fill(copy.batchSent, label);
        block.hash = hash;
        block.checking = true;
        render();
        checks.push(checkEffects(block, hash, batch));
      } catch (e) {
        const x = explainError(e);
        block.title = fill(copy.batchFailed, { ...label, name: x.name, text: x.text });
        if (x.hash) block.hash = x.hash;
        render();
        break;
      }
    }
    await Promise.all(checks);
  }

  async function checkEffects(block: ResultBlock, hash: string, batch: readonly OpeningItem[]): Promise<void> {
    try {
      const result = await verifyOpenings(hash, batch);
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
    if (!state || ui.rowBusy[recipient]) return;
    const reg = findRegistration(state, recipient);
    if (!reg || reg.status !== 'paid' || !reg.claimId) return;
    ui.rowBusy[recipient] = true;
    delete ui.rowMessages[recipient];
    render();
    try {
      const f = await funds();
      const text = ui.trancheDrafts[recipient] ?? state.defaultAmount;
      const problem = checkTrancheAmount(text, f?.usdc ?? 0n);
      if (problem) {
        ui.rowMessages[recipient] = { text: amountText(problem, f?.usdc), kind: 'alert' };
        return;
      }
      const amount = toStroops(text);
      const { hash, tranche } = await payNextTranche(contractId(), keys(), reg.claimId, amount);
      set(recordPayment(state!, recipient, { kind: 'tranche', hash, amount: fromStroops(amount), tranche, at: now() }));
      ui.rowMessages[recipient] = { text: fill(copy.trancheSent, { tranche, amount: displayUsdc(amount) }), kind: 'status', hash };
      render();
      const credited = await verifyCredit(hash, recipient, amount).catch(() => false);
      if (!credited) ui.rowMessages[recipient] = { text: fill(copy.effectsMissing, { problems: 'account_credited' }), kind: 'alert', hash };
    } catch (e) {
      const x = explainError(e);
      ui.rowMessages[recipient] = { text: errorLine(x), kind: 'alert', hash: x.hash };
    } finally {
      ui.rowBusy[recipient] = false;
      render();
      void refresh();
    }
  }

  async function confirmUnbind(recipient: string): Promise<void> {
    if (!state || ui.rowBusy[recipient]) return;
    const reg = findRegistration(state, recipient);
    if (!reg?.claimId) return;
    ui.rowBusy[recipient] = true;
    render();
    try {
      const hash = await unbindClaim(contractId(), keys(), reg.claimId);
      set(recordUnbind(state!, recipient));
      ui.unbindPending.delete(recipient);
      ui.officerNotice = { text: copy.unbound, kind: 'status' };
      ui.rowMessages[recipient] = { text: copy.unbound, kind: 'status', hash };
    } catch (e) {
      const x = explainError(e);
      ui.rowMessages[recipient] = { text: errorLine(x), kind: 'alert', hash: x.hash };
    } finally {
      ui.rowBusy[recipient] = false;
      render();
    }
  }

  // ---------------------------------------------------------------- comparison

  function compareRegistration() {
    if (!state) return undefined;
    const candidates = state.registrations.filter((r) => r.status === 'attested' || r.recipient === ui.compareTarget);
    return candidates.find((r) => r.recipient === ui.compareTarget) ?? candidates[0];
  }

  async function compareToday(): Promise<void> {
    const reg = compareRegistration();
    if (!reg || reg.status !== 'attested' || reg.comparison || ui.compareBusy) return;
    ui.compareTarget = reg.recipient;
    ui.compareBusy = 'today';
    ui.compareError = undefined;
    render();
    try {
      const r = await todaysPath(keys(), reg.recipient, '1');
      set(recordComparison(state!, reg.recipient, { classicHash: r.hash, resultCode: r.resultCode, ledgerFailed: r.ledgerFailed }));
    } catch (e) {
      ui.compareError = errorLine(explainError(e));
    } finally {
      ui.compareBusy = null;
      render();
    }
  }

  async function compareFarfield(): Promise<void> {
    const reg = compareRegistration();
    if (!reg || reg.status !== 'attested' || !reg.comparison || ui.compareBusy || ui.sending) return;
    ui.compareTarget = reg.recipient;
    ui.compareBusy = 'farfield';
    ui.compareError = undefined;
    render();
    try {
      const f = await funds();
      const text = amountOf(reg.recipient);
      const check = f ? checkSelection([{ recipient: reg.recipient, amount: text }], f) : null;
      if (!check?.ok) {
        const p = check?.problems[reg.recipient];
        ui.compareError = p ? amountText(p) : check?.overall === 'usdc' ? fill(copy.amountUsdc, { have: displayUsdc(f!.usdc) }) : copy.selectionXlm;
        return;
      }
      const amount = toStroops(text);
      const hash = await sendOpenings(contractId(), keys(), [{ recipient: reg.recipient, token: reg.token, claimId: reg.claimId!, attestation: reg.attestation!, amount }]);
      set(recordPayment(state!, reg.recipient, { kind: 'opening', hash, amount: fromStroops(amount), tranche: 1, at: now() }));
      ui.selected.delete(reg.recipient);
      ui.compareResult = { recipient: reg.recipient };
      render();
      try {
        const c = (await verifyOpenings(hash, [{ recipient: reg.recipient, amount }])).get(reg.recipient)!;
        ui.compareResult = { recipient: reg.recipient, effects: openingEffects(c, amount) };
      } catch (e) {
        ui.compareResult = { recipient: reg.recipient, effects: { warning: errorLine(explainError(e)) } };
      }
    } catch (e) {
      ui.compareError = errorLine(explainError(e));
    } finally {
      ui.compareBusy = null;
      render();
      void refresh();
    }
  }

  // ---------------------------------------------------------------- handlers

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
      ui.view = view;
      history.replaceState(null, '', `#${view}`);
      render();
      document.getElementById(`${view}-title`)?.focus();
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
    refresh: () => void refresh(),
    defaultAmount(value) {
      if (state && parseAmount(value).ok) set({ ...state, defaultAmount: value.trim() });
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
