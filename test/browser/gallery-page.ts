/**
 * Every screen of the organisation panel and of the recipient page, drawn by the pages' own view code
 * from made-up states. `gallery.ts` bundles it with each page's real template and stylesheet.
 * The people are BIP-39 test vectors: public phrases that hold nothing.
 */
import { addressCode } from '../../src/core/address-code';
import { keypairFromMnemonic } from '../../src/core/mnemonic';
import { TESTNET, USDC } from '../../src/core/network';
import { SETUP_STEPS } from '../../src/core/org-setup';
import { encodeRegistrationToken } from '../../src/core/token';
import { signTrustAuthorization } from '../../src/core/trust-auth';
import { testnetPanelConfig, type PanelConfig } from '../../src/org/config';
import { newOrgState, type OrgState, type PaymentRecord, type Registration } from '../../src/org/model';
import { practicePhone } from '../../src/org/practice';
import { copy as panelCopy, fill } from '../../src/org/strings';
import { drawPanel, initialUi, phonesTurn, showClaimHash, type Handlers, type Ui, type ViewModel } from '../../src/org/view';
import type { CashOutState } from '../../src/recipient/cash-out';
import { readOnlineConfig } from '../../src/recipient/config';
import { direction } from '../../src/recipient/language';
import { drawOnline, type AccountView, type RegistrationPanel, type Screen } from '../../src/recipient/online-view';
import { initialState, type RecipientRecord, type RecipientState } from '../../src/recipient/state';
import type { Language } from '../../src/recipient/strings';
import { keepFitting } from '../../src/recipient/fit';
import { drawPage, type Delivery } from '../../src/recipient/view';
import { showWhereToPress } from '../../src/recipient/where-to-press';
import { pointAt, stopPointing } from '../../src/shared/pointer';

const PHRASES = [
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  'legal winner thank year wave sausage worth useful legal winner thank yellow',
  'letter advice cage absurd amount doctor acoustic avoid letter advice cage above',
  'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong',
];
const HASHES = [
  '94c6446a1dfc748b4ceca2aa5ba336e1609f044eeca6f3112f60b3f77c344237',
  '09bfa983596b8206b4245c637a7a878634ae391b4a33e0d9bb2358f83c594656',
  '1cfe2535e72daee6241e48e4497f0ef1b3beaa0fb321832a35cd4bc968e2c127',
];
const EXPIRY = 7_938_524;
const NOW = '2026-12-22T12:52:02Z';

interface Person { mnemonic: string; recipient: string; token: string; code: string }

async function person(mnemonic: string): Promise<Person> {
  const key = keypairFromMnemonic(mnemonic);
  const entry = await signTrustAuthorization({
    recipient: key, usdcSac: USDC.sac, nonce: 1n, validUntilLedger: EXPIRY, networkPassphrase: TESTNET.networkPassphrase,
  });
  return { mnemonic, recipient: key.publicKey(), token: encodeRegistrationToken(entry, TESTNET.networkPassphrase), code: addressCode(key.publicKey()) };
}

// ---------------------------------------------------------------- organisation panel

const payment = (index: number, tranche: number): PaymentRecord => ({
  kind: tranche === 1 ? 'opening' : 'tranche', hash: HASHES[index]!, amount: '37.4200000', tranche, at: NOW,
});

function row(p: Person, status: Registration['status'], more: Partial<Registration> = {}): Registration {
  return {
    token: p.token, recipient: p.recipient, addressCode: p.code, validUntilLedger: EXPIRY, receivedAt: NOW, source: 'tab', status, payments: [],
    ...(status === 'received' ? {} : { ref: 'HH-0001', claimId: HASHES[0]!, attestation: HASHES[0]! + HASHES[1]! }), ...more,
  };
}

/** Nothing here draws the keys, so there are none. */
function organisation(registrations: Registration[] = [], done: number = SETUP_STEPS.length, more: Partial<OrgState> = {}): OrgState {
  const state = newOrgState({ admin: '', sender: '', officer: '' }, 'salt', NOW);
  state.setup = {
    done: SETUP_STEPS.slice(0, done), txs: done > 2 ? { buyUsdc: HASHES[0]!, ...(done > 3 && { uploadWasm: HASHES[1]!, deploy: HASHES[2]! }) } : {},
    ...(done > 3 && { contractId: USDC.sac }),
  };
  return { ...state, registrations, ...more };
}

const counters: Ui['counters'] = {
  state: 'ready', at: new Date(NOW),
  data: {
    stats: { accountsOpened: 1, totalPaid: 374_200_000n }, xlm: 5_984_000_000n, usdc: 1_125_800_000n,
    config: { admin: '', xlm: '', usdc: '', openingXlm: 16_000_000n, firstTrancheCap: 2_500_000_000n },
  },
};

const idle = new Proxy({}, { get: () => () => {} }) as Handlers;
const hosted = testnetPanelConfig('hosted', '0'.repeat(64), 'recipient.html');
const kiosk: PanelConfig = { ...testnetPanelConfig('kiosk', '0'.repeat(64)), recipientUrls: ['http://192.168.1.24:8787/', 'http://10.0.0.7:8787/'] };

/** Draws the panel as `main.ts` does: the redrawn part, the phone beside it and the pointer. */
function panel(state: OrgState | null, ui: Partial<Ui> = {}, more: Partial<ViewModel> = {}): void {
  const root = document.getElementById('org')!;
  const place = document.createElement('div');
  place.className = 'panel';
  root.className = 'app';
  root.replaceChildren(place);
  const phone = practicePhone(root, hosted, () => {});
  phone.hide();
  const view = { ...initialUi(state), ...ui };
  const vm: ViewModel = { config: hosted, state, ui: view, storageOk: true, ...more };
  if (more.practice?.open) {
    phone.show();
    phone.leads(phonesTurn(vm));
    root.querySelector('iframe')!.addEventListener('load', ({ target }) => {
      const shown = more.practice!.registered ? 'practice-received' : 'practice-welcome';
      void (target as HTMLIFrameElement).contentWindow!.gallery?.then((gallery) => gallery.show(shown));
    });
  }
  const main = drawPanel(place, vm, idle);
  for (const r of state?.registrations ?? []) {
    if (r.status === 'received') showClaimHash(r.recipient, HASHES[0]!, ui.refErrors?.[r.recipient]);
  }
  if (main) pointAt(main, { step: `${view.view}/${main.id}`, within: main.closest('.panel-sheet, .setup')! });
  else stopPointing();
}

function panelScreens([a, b, c, d]: readonly Person[]): Record<string, () => void> {
  const refused = { classicHash: HASHES[0]!, resultCode: 'op_no_destination', ledgerFailed: true, verified: true };
  const missing: Ui['accountStatus'] = { [a!.recipient]: 'missing', [b!.recipient]: 'missing', [c!.recipient]: 'missing' };
  const known = { counters, accountStatus: missing };
  const pay = { view: 'pay' as const, ...known };
  const compare = { view: 'compare' as const, compareTarget: a!.recipient, ...known };
  const waiting = row(a!, 'received');
  const approved = [row(a!, 'attested'), row(b!, 'attested', { ref: 'HH-0002' }), row(c!, 'attested', { ref: 'KAMP-4/HH-01984' })];
  const paid = row(a!, 'paid', { payments: [payment(1, 1)], comparison: refused });
  const running: Partial<Ui> = { setupRunning: true, stepStatus: { 'fund-admin': 'done', 'fund-sender': 'skipped', 'buy-usdc': 'running' } };
  const stuck = (): OrgState => {
    const state = organisation([], 3);
    state.setup.error = { step: 'deploy', message: 'the network answered too late.' };
    return state;
  };
  const early = (registrations: Registration[]): OrgState => {
    const state = organisation(registrations, 2);
    return { ...state, setup: { ...state.setup, contractId: undefined } };
  };
  return {
    start: () => panel(null),
    'storage-error': () => panel(null, {}, { storageOk: false }),
    'storage-changed': () => panel(organisation([paid]), {}, { storageOk: false, storageError: panelCopy.stalePanel, reloadHelps: true }),
    register: () => panel(organisation(), { view: 'register' }),
    'register-setup': () => panel(early([]), { view: 'register', ...running }),
    'register-again': () => panel(organisation([paid]), { view: 'register' }),
    'register-stopped': () => panel(stuck(), { view: 'register', stepStatus: { deploy: 'failed' }, networkTrouble: true }),
    'register-kiosk': () => panel(organisation(), { view: 'register' }, { config: kiosk }),
    'register-kiosk-error': () => panel(organisation(), {
      view: 'register', inboxError: true, notice: { text: panelCopy.tokenWrongContract, kind: 'alert' },
    }, { config: kiosk }),
    'register-kiosk-offline': () => panel(organisation(), { view: 'register' }, { config: { ...kiosk, recipientUrls: [] } }),
    'register-camera': () => panel(organisation(), { view: 'register', camera: { state: 'on', video: document.createElement('video') } }),
    'register-camera-refused': () => panel(organisation(), { view: 'register', camera: { state: 'off', error: panelCopy.cameraDenied } }),
    'register-reset': () => panel(organisation([waiting]), { view: 'register', resetPending: true }),
    practice: () => panel(organisation(), { view: 'register' }, { practice: { open: true } }),
    'practice-setup': () => panel(early([]), { view: 'register', ...running }, { practice: { open: true } }),
    'practice-stopped': () => panel(stuck(), { view: 'register', stepStatus: { deploy: 'failed' } }, { practice: { open: true } }),
    'practice-registered': () => panel(organisation([paid]), { view: 'register' }, { practice: { open: true, registered: a!.code } }),
    'practice-owed': () => panel(organisation([row(a!, 'attested')]), { view: 'register' }, { practice: { open: true, registered: a!.code, owed: 'pay' } }),
    'approve-one': () => panel(organisation([waiting])),
    'approve-practice': () => panel(organisation([waiting]), {}, { practice: { open: true, registered: a!.code } }),
    'approve-setup': () => panel(early([waiting]), running),
    'approve-many': () => panel(organisation([waiting, row(b!, 'received', { source: 'scan' }), row(c!, 'attested')]), {
      front: b!.recipient, notice: { text: fill(panelCopy.addedFromTab, { code: b!.code }), kind: 'status' },
      refErrors: { [b!.recipient]: panelCopy.refInUse }, refDrafts: { [b!.recipient]: 'HH-0001' },
      ledgerRef: { ledger: 7_000_000, unixSeconds: 1_800_000_000 },
    }),
    'approve-none': () => panel(organisation(approved), { view: 'approve' }),
    'pay-none': () => panel(organisation(), { ...pay, counters: { state: 'loading' } }),
    'pay-one': () => panel(organisation([row(a!, 'attested')]), pay),
    'pay-practice': () => panel(organisation([row(a!, 'attested')]), pay, { practice: { open: true, registered: a!.code } }),
    'pay-three': () => panel(organisation(approved), { ...pay, selected: new Set(approved.map((r) => r.recipient)) }),
    'pay-own': () => panel(organisation(approved), { ...pay, selected: new Set(approved.map((r) => r.recipient)), amountDrafts: { [b!.recipient]: '200' } }),
    'pay-many': () => panel(organisation(approved), {
      ...pay, selected: new Set([a!.recipient, b!.recipient]), amountDrafts: { [b!.recipient]: '4000' },
      amountErrors: { [a!.recipient]: panelCopy.amountFormat, [b!.recipient]: fill(panelCopy.amountCap, { cap: '250' }) }, amountDraft: '1,5',
    }),
    'pay-unselected': () => panel(organisation(approved), { ...pay, selected: new Set() }),
    'pay-sending': () => panel(organisation(approved), { ...pay, sending: true, counters: { state: 'error', error: 'HTTP 503' } }),
    'pay-results': () => panel(organisation([paid, row(b!, 'attested', { ref: 'HH-0002' })]), {
      ...pay,
      results: [
        { title: 'Transaction 1 of 2: 2 accounts opened', hash: HASHES[1]!, rows: [{ code: a!.code, amount: '37.42' }, { code: b!.code, warning: 'Horizon does not show all three effects yet: trustline' }] },
        { title: 'Transaction 2 of 2: 1 account', rows: [], error: 'Transaction 2 of 2 failed: CapExceeded. The first payment is above the limit.' },
        { title: 'Transaction 1 of 1: 1 account', hash: HASHES[2]!, rows: [], checking: true },
      ],
    }),
    'pay-pending': () => panel(organisation([row(a!, 'attested')], SETUP_STEPS.length, {
      pending: { kind: 'opening', hash: HASHES[0]!, beforeLedger: 1, maxTime: 1, items: [{ recipient: a!.recipient, claimId: HASHES[0]!, tranche: 1, amount: '37.42' }] },
    }), { ...pay, networkTrouble: true }),
    'paid-pending': () => panel(organisation([paid], SETUP_STEPS.length, {
      pending: { kind: 'tranche', hash: HASHES[0]!, beforeLedger: 1, maxTime: 1, items: [{ recipient: a!.recipient, claimId: HASHES[0]!, tranche: 2, amount: '37.42' }] },
    }), { ...pay, networkTrouble: true, rowMessages: { [a!.recipient]: { text: panelCopy.checkingEarlier, kind: 'alert', hash: HASHES[0]! } } }),
    'paid-failed': () => panel(organisation([paid]), { ...pay, networkTrouble: true, notPaid: true, rowMessages: { [a!.recipient]: { text: 'The transaction did not succeed and moved no money.', kind: 'alert', hash: HASHES[2]! } } }),
    gone: () => panel(organisation([paid]), { ...pay, gone: true }),
    'gone-reset': () => panel(organisation([paid]), { ...pay, gone: true, resetPending: true }),
    'register-no-usdc': () => {
      const state = organisation([], 2);
      state.setup.error = { step: 'buy-usdc', message: panelCopy.noTestUsdc };
      panel(state, { view: 'register', stepStatus: { 'buy-usdc': 'failed' }, networkTrouble: true });
    },
    paid: () => panel(organisation([paid]), {
      ...pay, results: [{ title: 'Transaction 1 of 1: 1 account opened', hash: HASHES[1]!, rows: [{ code: a!.code, amount: '37.42' }] }],
    }),
    'paid-export-failed': () => panel(organisation([paid]), { ...pay, report: { text: panelCopy.exportFailed, kind: 'alert' } }),
    'paid-practice': () => panel(organisation([paid]), pay, { practice: { open: true, registered: a!.code } }),
    'paid-waiting': () => panel(organisation([paid, row(b!, 'received')]), pay),
    'paid-waiting-practice': () => panel(organisation([paid, row(b!, 'received')]), pay, { practice: { open: true, registered: a!.code } }),
    'pay-spent': () => panel(organisation([row(a!, 'attested')]), { ...pay, spentAt: 'pay', selectionError: fill(panelCopy.selectionUsdc, { total: '37.42', have: '13.54' }) }),
    'paid-spent': () => panel(organisation([paid]), { ...pay, spentAt: a!.recipient, notPaid: true, rowMessages: { [a!.recipient]: { text: fill(panelCopy.amountUsdc, { have: '13.54' }), kind: 'alert' } } }),
    'paid-many': () => panel(organisation([
      { ...paid, payments: [payment(1, 1), payment(2, 2)] }, row(b!, 'paid', { ref: 'HH-0002', payments: [payment(1, 1)] }),
      row(d!, 'unbound', { ref: 'HH-0009', payments: [payment(1, 1)] }),
    ]), {
      ...pay, rowMessages: { [a!.recipient]: { text: fill(panelCopy.trancheSent, { tranche: 2, amount: '37.42' }), kind: 'status', hash: HASHES[2]! }, [d!.recipient]: { text: panelCopy.unbound, kind: 'status', hash: HASHES[0]! } },
      claims: { [a!.recipient]: { recipient: a!.recipient, officer: new Uint8Array(), tranchesPaid: 2, totalPaid: 748_400_000n, bound: true } },
      unbindPending: new Set([b!.recipient]),
    }),
    'paid-chosen': () => panel(organisation([
      paid, row(b!, 'paid', { ref: 'HH-0002', payments: [payment(1, 1)] }), row(c!, 'paid', { ref: 'HH-0003', payments: [payment(1, 1)] }),
    ]), {
      ...pay, again: new Set([a!.recipient, b!.recipient]), trancheDrafts: { [b!.recipient]: '118.75' },
      results: [{ title: 'Transaction 1 of 1: 3 people paid again', hash: HASHES[2]!, rows: [] }],
    }),
    'compare-none': () => panel(organisation(), { ...compare, compareTarget: undefined }),
    'compare-ready': () => panel(organisation(approved), compare),
    'compare-refused': () => panel(organisation([row(a!, 'attested', { comparison: refused })]), compare),
    'compare-spent': () => panel(organisation([row(a!, 'attested', { comparison: refused })]), { ...compare, spentAt: 'compare', compareError: fill(panelCopy.amountUsdc, { have: '13.54' }) }),
    'compare-working': () => panel(organisation([row(a!, 'attested', { comparison: refused })]), { ...compare, compareBusy: 'farfield' }),
    'compare-paid': () => panel(organisation([paid]), { ...compare, compareResult: { recipient: a!.recipient, effects: { amount: '37.42' } } }),
    'compare-unknown': () => panel(organisation([row(a!, 'attested', { comparison: { ...refused, verified: false } })]), { ...compare, compareError: panelCopy.classicUnknown }),
    'compare-open': () => panel(organisation([row(a!, 'attested')]), { ...compare, accountStatus: { [a!.recipient]: 'open' } }),
  };
}

// ---------------------------------------------------------------- recipient page

type Draw = (language: Language) => void;

function phoneScreens([a, b]: readonly Person[]): Record<string, Draw> {
  const root = document.getElementById('recipient')!;
  const config = readOnlineConfig({ served: 'hosted', programName: 'Farfield', horizonUrl: TESTNET.horizonUrl, usdcIssuer: USDC.issuer, explorerTxUrl: TESTNET.explorerTxBase });
  const record: RecipientRecord = { mnemonic: a!.mnemonic, recipient: a!.recipient, backedUp: true, token: a!.token };
  const preference = (language: Language) => ({ language, select() {} });

  const online = (screen: Screen, more: Partial<Parameters<typeof drawOnline>[1]> = {}): Draw => (language) => {
    drawOnline(root, {
      screen, account: { step: 'unavailable' }, record: null, code: a!.code, persistent: true, cashEnabled: true, config, language: preference(language), ...more,
    }, () => {}, false);
  };
  const account = (view: AccountView, more: Partial<Parameters<typeof drawOnline>[1]> = {}) => online({ step: 'account' }, { account: view, record, ...more });
  const registration = (panel: Partial<Extract<RegistrationPanel, { step: 'ready' }>> = {}, more: Partial<Parameters<typeof drawOnline>[1]> = {}) =>
    account({ step: 'unopened' }, { registration: { step: 'ready', token: a!.token, code: a!.code, handoff: 'idle', ...panel }, readyOffline: true, ...more });
  const balance = (usdc: bigint) => ({ sequence: '1', usdcBalance: usdc, availableUsdc: usdc, spendableXlm: 1_000_000n, canReceive: true, receiveCapacity: 1n });
  const ready: AccountView = {
    step: 'ready', balance: balance(374_200_000n), payments: [
      { id: '2', direction: 'sent', amount: '0.5000000', date: NOW, hash: HASHES[2]! },
      { id: '1', direction: 'received', amount: '37.4200000', date: NOW, hash: HASHES[1]! },
    ],
  };
  const move = { destination: b!.recipient, amount: '2.125', memo: 'aid-123' };
  const session = { id: '1', interactiveUrl: 'https://anchor.example/', deadline: 1, requested: 1n, maximum: 1n };
  const cash = (state: CashOutState) => online({ step: 'cash', cash: state }, { account: ready, record });

  const kioskConfig = {
    networkPassphrase: TESTNET.networkPassphrase, usdcSac: USDC.sac, programName: 'Farfield', referenceLedger: 1, referenceUnixSeconds: 1,
    served: 'kiosk' as const, onlineUrl: 'https://www.farfield.cash/recipient.html',
  };
  const offline = (state: RecipientState, more: Partial<Parameters<typeof drawPage>[1]> & { delivery?: Delivery } = {}): Draw => (language) => {
    drawPage(root, { config: kioskConfig, state, delivery: 'idle', persistent: true, retryPreparation: false, language: preference(language), ...more },
      { dispatch() {}, create() {}, retryPreparation() {}, retrySend() {} }, false);
  };
  const saved = { ...record, token: undefined };
  const signed = { registration: { token: a!.token, code: a!.code, description: { signs: 'trust', amount: null, sender: null } } };
  const showing = initialState(record);

  return {
    welcome: online({ step: 'welcome' }, { readyOffline: true }),
    'welcome-error': online({ step: 'welcome', error: 'keyError' }, { offlineFailed: true, persistent: false }),
    'welcome-second': online({ step: 'welcome' }, { person: 'first-person', readyOffline: true }),
    'storage-error': online({ step: 'storage-error' }),
    backup: online({ step: 'backup', record, code: a!.code }, { readyOffline: true }),
    'backup-saved': online({ step: 'backup', record, code: a!.code }, { draft: { backupAcknowledged: true } }),
    registration: registration(),
    'registration-sending': registration({ handoff: 'sending' }),
    'registration-received': registration({ handoff: 'received' }, { person: 'another-person' }),
    'registration-silent': registration({ handoff: 'silent' }),
    'practice-welcome': online({ step: 'welcome' }, { practice: true }),
    'practice-backup': online({ step: 'backup', record, code: a!.code }, { practice: true }),
    'practice-registration': registration({}, { practice: true }),
    'practice-received': registration({ handoff: 'received' }, { practice: true }),
    'registration-preparing': account({ step: 'loading' }, { registration: { step: 'preparing' } }),
    'registration-needs-internet': account({ step: 'error' }, { registration: { step: 'needs-reference' }, needsReference: true }),
    account: account(ready, { readyOffline: true }),
    'account-long': account({ step: 'ready', balance: balance(12_345_678_901_234n), payments: [] }, { cashEnabled: false, person: 'second-person' }),
    'account-loading': account({ step: 'loading' }),
    'account-error': account({ step: 'error' }),
    'secret-warning': online({ step: 'account', secret: 'warning' }, { account: ready, record }),
    'secret-shown': online({ step: 'account', secret: { key: keypairFromMnemonic(a!.mnemonic).secret(), mnemonic: a!.mnemonic } }, { account: ready, record }),
    restore: online({ step: 'restore', restore: { step: 'entry' } }, { readyOffline: true }),
    'restore-invalid': online({ step: 'restore', restore: { step: 'entry', invalid: true }, notice: 'imageError' }, { draft: { restoreWords: 'abandon abandon' } }),
    'restore-camera': (language) => online({ step: 'restore', restore: { step: 'entry' }, notice: 'cameraScanning', video: document.createElement('video') })(language),
    'restore-replace': online({ step: 'restore', restore: { step: 'replace-warning', record, code: a!.code } }),
    'restore-confirm': online({ step: 'restore', restore: { step: 'replace-confirm', record, code: a!.code, replacesExisting: true } }),
    restored: online({ step: 'restore', restore: { step: 'restored', record, code: a!.code } }),
    move: online({ step: 'move', move: { step: 'entry', fields: { destination: '', amount: '', memo: '' } } }, { account: ready, record }),
    'move-error': online({ step: 'move', move: { step: 'entry', fields: move, error: 'moveBadAddress' } }, { account: ready, record }),
    'move-checking': online({ step: 'move', move: { step: 'checking', fields: move } }, { account: ready, record }),
    'move-confirm': online({ step: 'move', move: { step: 'confirm', fields: move, shareFees: true } }, { account: ready, record }),
    'move-sending': online({ step: 'move', move: { step: 'sending', fields: move, shareFees: false } }, { account: ready, record }),
    'move-sent': online({ step: 'move', move: { step: 'sent', hash: HASHES[2]!, shareFees: true } }, { account: ready, record }),
    'move-failed': online({ step: 'move', move: { step: 'failed', error: 'paymentUncertain' } }, { account: ready, record }),
    cash: cash({ step: 'entry', invalid: true }),
    'cash-waiting': cash({ step: 'waiting', nextPoll: 1, retrying: true, ...session }),
    'cash-confirm': cash({ step: 'confirm', payment: { destination: b!.recipient, amount: '5.0000000', memo: '123', memoType: 'id' }, ...session }),
    'cash-done': cash({ step: 'completed', amountOut: '4.9', amountOutAsset: 'iso4217:USD', hash: HASHES[2]! }),
    'cash-failed': cash({ step: 'failed', error: 'timeout', hash: HASHES[2]! }),
    'kiosk-welcome': offline(initialState(null)),
    // A programme can carry a long name, in letters that the embedded font lacks.
    'kiosk-named': offline(initialState(null), { config: { ...kioskConfig, programName: 'Дорога додому: допомога громадам' } }),
    'kiosk-backup': offline(initialState({ ...saved, backedUp: false })),
    'kiosk-preparing': offline(initialState(saved)),
    'kiosk-error': offline(initialState(saved), { error: 'preparationError', retryPreparation: true, persistent: false }),
    'kiosk-registration': offline(showing, { ...signed, delivery: 'sending' }),
    'kiosk-sent': offline(showing, { ...signed, delivery: 'sent' }),
    'kiosk-mismatch': offline(showing, { ...signed, delivery: 'mismatch' }),
    'kiosk-done': offline(initialState({ ...record, registeredAt: NOW })),
    'kiosk-reset': offline({ ...showing, resetPending: true }),
  };
}

// ---------------------------------------------------------------- entry

async function open() {
  const people = await Promise.all(PHRASES.map(person));
  const isPanel = document.getElementById('org') !== null;
  const phone = document.getElementById('recipient');
  if (phone) keepFitting(phone);
  const screens: Record<string, Draw> = isPanel ? panelScreens(people) : phoneScreens(people);
  return {
    names: Object.keys(screens),
    show(name: string, language: Language = 'en'): void {
      const draw = screens[name];
      if (!draw) throw new Error(`No screen is called ${name}`);
      document.documentElement.lang = language;
      document.documentElement.dir = direction(language);
      if (!isPanel) document.documentElement.classList.toggle('practice', name.startsWith('practice'));
      draw(language);
      if (isPanel) return;
      const step = { 'practice-welcome': 'welcome', 'practice-backup': 'backup', 'practice-registration': 'hand-over' } as const;
      showWhereToPress(document.getElementById('recipient')!, step[name as keyof typeof step], language);
    },
  };
}

export type Gallery = Awaited<ReturnType<typeof open>>;
declare global {
  interface Window { gallery: Promise<Gallery>; blocked: string[] }
}

window.blocked = [];
document.addEventListener('securitypolicyviolation', (event) => { window.blocked.push(`${event.violatedDirective} ${event.blockedURI}`); });
window.gallery = open();
