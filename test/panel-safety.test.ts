import { Keypair, scValToNative, type xdr } from '@stellar/stellar-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readHandoff, type HandoffMessage } from '../src/core/handoff';
import { TESTNET, USDC, toStroops } from '../src/core/network';
import { DEMO_FUNDING, SETUP_STEPS } from '../src/core/org-setup';
import { encodeRegistrationToken } from '../src/core/token';
import { signTrustAuthorization } from '../src/core/trust-auth';
import { testnetPanelConfig } from '../src/org/config';
import { addRegistration, attestRegistration, checkRef, DEFAULT_AMOUNT, mergeInbox, newOrgState, recordPayment, recordUnbind, STORAGE_KEY, type OrgState } from '../src/org/model';
import type { Handlers, ViewModel } from '../src/org/view';
import { copy } from '../src/org/strings';
import { PRACTICE_STORAGE_KEY } from '../src/shared/practice';

const fake = vi.hoisted(() => ({
  claim: vi.fn(), prepare: vi.fn(), submit: vi.fn(), lookup: vi.fn(), classic: vi.fn(), exists: vi.fn(),
  post: vi.fn(), receive: (_m: HandoffMessage) => {}, draw: vi.fn(), poll: vi.fn(), horizon: vi.fn(), codes: vi.fn(), setup: vi.fn(),
  counters: vi.fn(), credit: vi.fn(), focused: vi.fn(), point: vi.fn(), still: vi.fn(), scrollTo: vi.fn(),
}));
vi.mock('../src/core/handoff', async (load) => ({
  ...await load<typeof import('../src/core/handoff')>(),
  openHandoff: (receive: typeof fake.receive) => { fake.receive = receive; return { post: fake.post, close() {} }; },
}));
vi.mock('../src/core/testnet', async (load) => ({
  ...await load<typeof import('../src/core/testnet')>(),
  rpcServer: { getLatestLedger: async () => ({ sequence: 101 }), getTransaction: fake.lookup },
  accountExists: fake.exists, classicUsdcPayment: fake.classic,
  horizonTransaction: fake.horizon, operationResultCodes: fake.codes,
}));
vi.mock('../src/core/org-setup', async (load) => ({
  ...await load<typeof import('../src/core/org-setup')>(), runSetupStep: fake.setup,
  disburserAt: () => ({
    claim: fake.claim, prepareAdminCall: fake.prepare, prepareOpenAndPay: fake.prepare, submit: fake.submit,
    payTranche: fake.submit, openAndPay: fake.submit, unbind: fake.submit,
  }),
}));
vi.mock('../src/org/chain', async (load) => ({
  ...await load<typeof import('../src/org/chain')>(),
  latestLedgerReference: async () => ({ ledger: 101, unixSeconds: Date.now() / 1000 }),
  readCounters: fake.counters,
  verifyCredits: fake.credit, verifyOpenings: async () => new Map(),
}));
vi.mock('../src/org/view', async (load) => {
  const view = await load<typeof import('../src/org/view')>();
  return { ...view, drawPanel: (...args: Parameters<typeof view.drawPanel>) => { fake.draw(...args); return view.drawPanel(...args); } };
});
vi.mock('../src/shared/pointer', () => ({ pointAt: fake.point, stopPointing: fake.still }));

// Minimal DOM for the real view and event handlers. All network calls are stubbed.
class ElementStub extends EventTarget {
  id = '';
  textContent = '';
  value = '';
  disabled = false;
  className = '';
  classList = {
    add: (name: string) => { this.className += ` ${name}`; },
    remove: (name: string) => { this.className = this.className.split(' ').filter((c) => c !== name).join(' '); },
    toggle() {},
  };
  style = {};
  children: ElementStub[] = [];
  closest() { return null; }
  append(...items: Array<ElementStub | string>) {
    for (const item of items) {
      if (item instanceof ElementStub) this.children.push(item);
      else if (typeof item === 'string') this.textContent += item;
    }
  }
  replaceChildren(...items: ElementStub[]) { this.children = items; }
  getAttribute() { return null; }
  setAttribute() {}
  focus() { fake.focused(this.id); }
  remove() { this.id = ''; }
  replaceWith() {}
  click() {}
  /** The view asks for one thing only: the main button. */
  querySelector(): ElementStub | null { return this.all().find((e) => e.className.split(' ').includes('primary') && !e.disabled) ?? null; }
  async play() {}
  all(): ElementStub[] { return [this, ...this.children.flatMap((child) => child.all())]; }
}

const hash = 'a'.repeat(64);
const id = 'b'.repeat(64);
const check = { networkPassphrase: TESTNET.networkPassphrase, usdcSac: USDC.sac, currentLedger: 101 };
const now = new Date().toISOString();
const key = Keypair.random();
const who = key.publicKey();
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function token(k: Keypair, expiry: number) {
  const entry = await signTrustAuthorization({ recipient: k, ...check, nonce: BigInt(expiry), validUntilLedger: expiry });
  return encodeRegistrationToken(entry, TESTNET.networkPassphrase);
}
async function register(s: OrgState, k: Keypair, paid: boolean, claimId: string) {
  const ref = claimId.slice(0, 5);
  const received = addRegistration(s, await token(k, 200), 'paste', now, check).state;
  const attested = attestRegistration(received, k.publicKey(), { ref, claimId, attestation: 'c'.repeat(128), now });
  return paid ? recordPayment(attested, k.publicKey(), { hash: 'd'.repeat(64), kind: 'opening', amount: '1', tranche: 1, at: now }) : attested;
}
async function org(paid = false) {
  const secret = () => Keypair.random().secret();
  const state = newOrgState({ admin: secret(), officer: secret(), sender: secret() }, 'salt', now);
  state.setup = { done: [...SETUP_STEPS], contractId: USDC.sac, txs: {} };
  return register(state, key, paid, id);
}
const bound = { recipient: who, tranchesPaid: 1, bound: true, totalPaid: 1n };
async function boot(initial: OrgState | string | null, unavailable = false, served: 'hosted' | 'kiosk' = 'hosted', unreadable = false, address = '#manager', session = new Map<string, string>()) {
  vi.resetModules();
  const data = new Map<string, string>();
  if (initial !== null) data.set(STORAGE_KEY, typeof initial === 'string' ? initial : JSON.stringify(initial));
  const localStorage = {
    getItem(k: string) { if (unavailable) throw Error('blocked'); return data.get(k) ?? null; },
    setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k),
  };
  const root = new ElementStub();
  const config = { textContent: JSON.stringify(testnetPanelConfig(served, 'a'.repeat(64))) };
  const field = (name: string) => root.all().find((e) => e.id === name);
  const doc = Object.assign(new EventTarget(), {
    hidden: false, createElement: () => new ElementStub(),
    getElementById: (name: string) => name === 'org' ? root : name === 'farfield-config' ? config : field(name),
  });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage, setInterval: fake.poll, clearInterval() {}, scrollTo: fake.scrollTo }));
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => session.set(k, v), removeItem: (k: string) => session.delete(k),
  });
  // A link from before, when Pay was called the manager.
  vi.stubGlobal('location', { hash: address, href: `https://demo.example/org.html${address}`, pathname: '/org.html' });
  vi.stubGlobal('history', { replaceState() {} });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('offline')));
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  fake.claim.mockResolvedValue(typeof initial === 'object' && initial?.registrations[0]?.status === 'paid' ? bound : null);
  fake.prepare.mockResolvedValue({ tx: { hash: () => Buffer.from(hash, 'hex') }, maxTime: 400 });
  fake.submit.mockResolvedValue({ hash });
  fake.credit.mockResolvedValue(true);
  fake.lookup.mockResolvedValue({ status: 'NOT_FOUND', txHash: hash, latestLedgerCloseTime: 300, oldestLedger: 1, latestLedger: 102 });
  if (unreadable) fake.counters.mockRejectedValue(new Error('Request failed with status code 503'));
  else fake.counters.mockResolvedValue({ stats: { accountsOpened: 1, totalPaid: 1n }, xlm: 100n, usdc: toStroops('500'),
    config: { firstTrancheCap: toStroops('250'), openingXlm: 1n } });
  fake.exists.mockResolvedValue(false);
  fake.classic.mockResolvedValue({ hash, submitStatus: 'success' });
  await import('../src/org/main');
  await tick();
  const vm = () => fake.draw.mock.lastCall![1] as ViewModel;
  const h = fake.draw.mock.lastCall![2] as Handlers;
  return { data, session, localStorage, vm, h, doc, field, main: () => root.querySelector()?.id, classed: (name: string) => root.all().find((e) => e.className === name), text: () => root.all().map((e) => e.textContent).join(' '),
    saved: () => JSON.parse(data.get(STORAGE_KEY)!) as OrgState };
}
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

it('links the code from the menu, before and after the setup, but not on the laptop that may have no internet', async () => {
  const links = (p: Awaited<ReturnType<typeof boot>>) => (p.classed('menu-list')!.children as unknown as HTMLAnchorElement[])
    .filter(({ textContent }) => textContent === 'Code on GitHub').map(({ href, target, rel }) => ({ href, target, rel }));
  for (const state of [null, await org()]) {
    expect(links(await boot(state))).toEqual([{ href: 'https://github.com/mryavascann/farfield', target: '_blank', rel: 'noopener noreferrer' }]);
    expect(links(await boot(state, false, 'kiosk'))).toEqual([]);
  }
});

it('rejects claim control characters before normalizing the programme number', async () => {
  const state = await org();
  for (const code of [...Array.from({ length: 32 }, (_, index) => index), 127]) {
    expect(checkRef(state, 'A' + String.fromCharCode(code) + 'B', who)).toBe('control');
  }
});

it('clears the previous claim preview and warns at the programme number until corrected', async () => {
  const p = await boot({ ...await org(), registrations: [] });
  p.h.showView('approve');
  p.h.paste(await token(key, 200));
  p.h.refDraft(who, 'HH-1');
  expect(p.field('hash-' + who)?.children.length).toBeGreaterThan(0);
  for (const ref of ['A\x1fB', 'A\x7fB', 'A\tB']) {
    expect(() => p.h.refDraft(who, ref)).not.toThrow();
    expect(p.field('hash-' + who)?.children).toHaveLength(0);
    expect(p.field('ref-' + who + '-error')?.textContent).toMatch(/control characters/i);
    p.h.attest(who);
    expect(p.saved().registrations[0]?.status).toBe('received');
  }
  p.h.refDraft(who, 'HH-2');
  expect(p.field('ref-' + who + '-error')?.textContent || '').toBe('');
  p.h.attest(who);
  expect(p.saved().registrations[0]?.status).toBe('attested');
});

async function waiting(...keys: Keypair[]): Promise<OrgState> {
  let state: OrgState = { ...await org(), registrations: [] };
  for (const k of keys) state = addRegistration(state, await token(k, 200), 'paste', now, check).state;
  return state;
}

it('signs the number written on the card, also after another card was typed in', async () => {
  const [a, b] = [Keypair.random(), Keypair.random()];
  const p = await boot(await waiting(a, b));
  p.h.showView('approve');
  const shown = (k: Keypair) => p.field(`ref-${k.publicKey()}`)?.value;
  expect([shown(a), shown(b)]).toEqual(['HH-0001', undefined]);
  p.h.bringForward(b.publicKey());
  expect([shown(a), shown(b)]).toEqual([undefined, 'HH-0002']);
  p.h.refDraft(a.publicKey(), 'HH-0042'); // frees HH-0001; the card in front still shows HH-0002
  const read = shown(b);
  p.h.attest(b.publicKey());
  expect(p.saved().registrations[1]).toMatchObject({ status: 'attested', ref: read });
});

it('leaves the programme number to the officer on the field panel', async () => {
  const p = await boot(await waiting(key), false, 'kiosk');
  p.h.showView('approve');
  expect(p.field('ref-' + who)?.value).toBe('');
  expect(p.field('ref-' + who + '-error')?.textContent).toBe('');
  p.h.attest(who);
  expect(p.saved().registrations[0]?.status).toBe('received');
  expect(p.field('ref-' + who + '-error')?.textContent).toMatch(/programme number/i);
  p.h.refDraft(who, 'KZ-7781');
  p.h.attest(who);
  expect(p.saved().registrations[0]).toMatchObject({ status: 'attested', ref: 'KZ-7781' });
});

it('points at an empty programme number first, and at Approve once it is filled in', async () => {
  const at = () => (fake.point.mock.lastCall?.[0] as { id: string } | undefined)?.id;
  const p = await boot(await waiting(key), false, 'kiosk');
  p.h.showView('approve');
  expect(at()).toBe(`ref-${who}`);
  p.h.refDraft(who, 'KZ-7781');
  expect(at()).toBe(`attest-${who}`);
  p.h.refDraft(who, ' ');
  expect(at()).toBe(`ref-${who}`);
  // The site suggests an example, so there the button is next at once.
  const site = await boot(await waiting(key));
  site.h.showView('approve');
  expect(at()).toBe(`attest-${who}`);
});

it('reports a failed claim derivation at the field on preview and attestation', async () => {
  const p = await boot({ ...await org(), registrations: [], programSalt: 'bad\x1fsalt' });
  p.h.showView('approve');
  p.h.paste(await token(key, 200));
  expect(() => p.h.refDraft(who, 'HH-1')).not.toThrow();
  expect(p.field('ref-' + who + '-error')?.textContent).toMatch(/claim/i);
  expect(() => p.h.attest(who)).not.toThrow();
  expect(p.field('ref-' + who + '-error')?.textContent).toMatch(/claim/i);
  expect(p.saved().registrations[0]?.status).toBe('received');
});

it.each([true, false])('journals before send and resolves a lost response after reload (paid=%s)', async (paid) => {
  const panel = await boot(await org(paid));
  let atSend: unknown;
  fake.submit.mockImplementationOnce(() => {
    atSend = panel.saved();
    throw Error('timeout');
  });
  if (paid) panel.h.payTranche(who);
  else { panel.h.toggleAll(true); panel.h.sendSelected(); }
  await tick();
  expect(atSend).toMatchObject({ pending: { hash, items: [{ recipient: who, claimId: id, tranche: paid ? 2 : 1 }] } });
  expect(panel.text()).toContain('Checking the earlier transaction');
  expect(panel.text()).not.toContain('failed');
  const reloaded = await boot(panel.saved());
  expect(fake.lookup).toHaveBeenCalledWith(hash);
  reloaded.h.payTranche(who);
  reloaded.h.toggleAll(true);
  reloaded.h.sendSelected();
  await tick();
  expect(fake.submit).toHaveBeenCalledOnce();
  fake.lookup.mockResolvedValue({ status: 'SUCCESS', txHash: hash, ledger: 111 });
  reloaded.h.refresh();
  await tick();
  expect(reloaded.saved().registrations[0]!.payments.at(-1)).toMatchObject({ hash, tranche: paid ? 2 : 1 });
  expect(fake.submit).toHaveBeenCalledOnce();
});

it('never submits when the intent cannot be persisted', async () => {
  const p = await boot(await org(true));
  p.localStorage.setItem = () => { throw Error('quota'); };
  p.h.payTranche(who);
  await tick();
  expect(fake.submit).not.toHaveBeenCalled();
  expect(p.vm().storageOk).toBe(false);
});

it.each(['FAILED', 'NOT_FOUND'])('requires a separate decision after a definitive outcome (%s)', async (status) => {
  const p = await boot(await org(true));
  fake.submit.mockRejectedValueOnce(Error('lost response'));
  p.h.payTranche(who);
  await tick();
  expect(p.saved().pending?.hash).toBe(hash);
  fake.lookup.mockResolvedValue({ status, txHash: hash, ledger: 120, oldestLedger: 1, latestLedger: 121, latestLedgerCloseTime: 401 });
  p.h.refresh();
  await tick();
  expect(p.saved().pending).toBeUndefined();
  expect(p.saved().registrations[0]!.payments).toHaveLength(1);
  expect(fake.submit).toHaveBeenCalledOnce();
  p.h.payTranche(who);
  await tick();
  expect(fake.submit).toHaveBeenCalledTimes(2);
  expect(p.saved().registrations[0]!.payments.at(-1)?.tranche).toBe(2);
});

it('refuses a stale tab before it can prepare another transaction', async () => {
  const p = await boot(await org(true));
  const newer = recordPayment(p.saved(), who, { hash, kind: 'tranche', amount: '5', tranche: 2, at: now });
  p.data.set(STORAGE_KEY, JSON.stringify(newer));
  p.h.payTranche(who);
  await tick();
  expect(fake.prepare).not.toHaveBeenCalled();
  expect(p.saved().registrations[0]!.payments).toHaveLength(2);
});

it.each(['recipient', 'tranche', 'unbound', 'unbind', 'opening'])('blocks a stale claim before a write (%s)', async (which) => {
  const p = await boot(await org(which !== 'opening'));
  fake.claim.mockResolvedValue({ ...bound, recipient: ['recipient', 'unbind', 'opening'].includes(which) ? 'other' : who,
    bound: which !== 'unbound', tranchesPaid: which === 'tranche' ? 2 : 1 });
  if (which === 'unbind') p.h.confirmUnbind(who);
  else if (which === 'opening') { p.h.toggleAll(true); p.h.sendSelected(); }
  else p.h.payTranche(who);
  await tick();
  expect(fake.submit).not.toHaveBeenCalled();
  expect(p.text()).toMatch(/Refresh before paying/);
});

it('records the chain tranche on rebind and labels the opening counter', async () => {
  const p = await boot(await org());
  fake.claim.mockResolvedValue({ ...bound, bound: false, tranchesPaid: 2, recipient: Keypair.random().publicKey() });
  p.h.toggleAll(true);
  p.h.sendSelected();
  await tick();
  expect(p.saved().registrations[0]!.payments[0]?.tranche).toBe(3);
  expect(p.text()).toContain('Openings (including rebinds)');
});

it.each(['tranche', 'unbind', 'opening'])('rechecks the binding after simulation (%s)', async (kind) => {
  const p = await boot(await org(kind !== 'opening'));
  fake.prepare.mockImplementationOnce(async () => {
    fake.claim.mockResolvedValue({ ...bound, recipient: Keypair.random().publicKey() });
    return { tx: { hash: () => Buffer.from(hash, 'hex') }, maxTime: 400 };
  });
  if (kind === 'opening') { p.h.toggleAll(true); p.h.sendSelected(); }
  else if (kind === 'unbind') p.h.confirmUnbind(who);
  else p.h.payTranche(who);
  await tick();
  expect(fake.prepare).toHaveBeenCalledOnce();
  expect(fake.submit).not.toHaveBeenCalled();
  expect(p.text()).toContain('This claim is now bound to another address. Refresh before paying.');
});

it('blocks an inconsistent pending batch instead of dropping the journal', async () => {
  const s = await org(true);
  const pending = { hash, kind: ['tranche'], beforeLedger: 100, maxTime: 400,
    items: [{ claimId: id, tranche: 2, recipient: who, amount: '2' }] };
  const p = await boot(JSON.stringify({ ...s, pending }));
  expect(p.text()).toContain('damaged');
  expect(fake.lookup).not.toHaveBeenCalled();
});

it('keeps an amount only when it is complete and submits the one on the screen', async () => {
  const p = await boot(await org(true));
  p.h.sharedAmount('1,5');
  expect(p.saved().defaultAmount).toBe('37.42');
  // What is on the screen counts: half an amount is refused and not replaced by the last one.
  expect(p.field('tranche-' + who)?.value).toBe('1,5');
  p.h.payTranche(who);
  await tick();
  expect(fake.prepare).not.toHaveBeenCalled();
  expect(p.text()).toMatch(/Enter an amount like 4.5/);
  p.h.sharedAmount('2.5');
  expect(p.saved().defaultAmount).toBe('2.5');
  p.h.showView('pay');
  p.h.trancheDraft(who, '2.75');
  expect(p.saved().defaultAmount).toBe('2.5');
  p.field('tranche-' + who)!.value = '3.11';
  p.h.payTranche(who);
  await tick();
  const args = fake.prepare.mock.calls[0]![1] as xdr.ScVal[];
  expect(scValToNative(args[0]!)).toMatchObject([{ amount: toStroops('3.11') }]);
});

const toComparison = async (p: Awaited<ReturnType<typeof boot>>) => {
  p.h.showView('compare');
  await tick();
};

it('skips an existing Horizon account before the comparison payment', async () => {
  const p = await boot(await org());
  fake.exists.mockResolvedValue(true);
  await toComparison(p);
  p.h.compareToday();
  await tick();
  expect(fake.classic).not.toHaveBeenCalled();
  expect(p.text()).toMatch(/already open/);
  // Nothing to compare: the way back is the one thing left to press.
  expect(p.main()).toBe('compare-back');
});

it.each(['op_no_destination', 'op_no_trust', 'missing XDR'])('gates the second step on Horizon XDR (%s)', async (code) => {
  const p = await boot(await org());
  fake.classic.mockResolvedValue({ hash, submitStatus: 'failed', resultCodes: { operations: ['op_no_destination'] } });
  fake.horizon.mockResolvedValue({ hash, successful: false, result_xdr: 'result' });
  fake.codes.mockReturnValue(code === 'missing XDR' ? [] : [code]);
  await toComparison(p);
  expect(p.main()).toBe('compare-today');
  p.h.compareToday();
  await tick();
  const verified = code === 'op_no_destination';
  expect(p.text().includes('FAILED')).toBe(verified);
  expect(p.field('compare-farfield')?.disabled).toBe(!verified);
  p.h.compareFarfield();
  await tick();
  expect(fake.submit).toHaveBeenCalledTimes(verified ? 1 : 0);
});

it('shows Paid from its top, and stays put while someone is still to be paid', async () => {
  const other = Keypair.random();
  const p = await boot(await register(await org(), other, false, 'e'.repeat(64)));
  p.h.showView('pay');
  p.h.toggleAll(false);
  p.h.toggle(who, true);
  fake.scrollTo.mockClear();
  p.h.sendSelected();
  await tick();
  expect(p.saved().registrations.map((r) => r.status).sort()).toEqual(['attested', 'paid']);
  expect(fake.scrollTo).not.toHaveBeenCalled();
  p.h.toggleAll(true);
  p.h.sendSelected();
  await tick();
  expect(p.saved().registrations.map((r) => r.status)).toEqual(['paid', 'paid']);
  expect(fake.scrollTo).toHaveBeenCalledWith(0, 0);
});

it('stays at the comparison, with the same person, when that person has been paid', async () => {
  const other = Keypair.random();
  const p = await boot(await register(await org(), other, false, 'e'.repeat(64)));
  fake.classic.mockResolvedValue({ hash, submitStatus: 'failed', resultCodes: { operations: ['op_no_destination'] } });
  fake.horizon.mockResolvedValue({ hash, successful: false, result_xdr: 'result' });
  fake.codes.mockReturnValue(['op_no_destination']);
  await toComparison(p);
  p.h.compareToday();
  await tick();
  expect(p.main()).toBe('compare-farfield');
  fake.scrollTo.mockClear();
  p.h.compareFarfield();
  await tick();
  expect(p.saved().registrations[0]?.status).toBe('paid');
  expect(p.vm().ui).toMatchObject({ view: 'compare', compareTarget: who });
  expect(fake.scrollTo, 'nothing moves under the reader').not.toHaveBeenCalled();
  expect(p.main()).toBe('compare-back');
});

it('exports the payments only when every one can be read from the ledger', async () => {
  const p = await boot(await org(true));
  const files: Blob[] = [];
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: (file: Blob) => { files.push(file); return 'blob:report'; }, revokeObjectURL() {},
  }));
  fake.horizon.mockRejectedValueOnce(Error('Horizon 503'));
  p.h.exportPayments();
  expect(p.text()).toContain(copy.exportReading);
  // Pressed again while it reads: nothing starts anew.
  p.h.exportPayments();
  expect(fake.horizon).toHaveBeenCalledOnce();
  await tick();
  expect(files).toHaveLength(0);
  expect(p.text()).toContain(copy.exportFailed);
  fake.horizon.mockResolvedValue({ hash: 'd'.repeat(64), successful: true, created_at: '2026-12-22T09:01:00Z' });
  p.h.exportPayments();
  await tick();
  expect(files).toHaveLength(1);
  expect(await files[0]!.text()).toContain(`${id.slice(0, 5)},${who},1.0000000,USDC`);
  expect(p.text()).toMatch(/1 payment exported/i);
  expect(p.text()).not.toContain(copy.exportFailed);
  // The next payment makes that sentence old.
  p.h.payTranche(who);
  await tick();
  expect(p.saved().registrations[0]!.payments).toHaveLength(2);
  expect(p.text()).not.toMatch(/1 payment exported/i);
});

it.each(['a lost answer', 'a new payment', 'another tab'])('makes no file that would leave a payment out (%s)', async (what) => {
  const p = await boot(await org(true));
  const made = vi.fn(() => 'blob:report');
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: made, revokeObjectURL() {} }));
  const record = { hash: 'd'.repeat(64), successful: true, created_at: '2026-12-22T09:01:00Z' };
  if (what === 'a lost answer') {
    fake.submit.mockRejectedValueOnce(Error('lost response'));
    p.h.payTranche(who);
    await tick();
    expect(p.saved().pending).toBeDefined();
    p.h.exportPayments();
    await tick();
    expect(fake.horizon).not.toHaveBeenCalled();
    expect(p.text()).toContain(copy.exportBusy);
    fake.lookup.mockResolvedValue({ status: 'SUCCESS', txHash: hash, ledger: 111 });
    p.h.refresh();
    await tick();
    expect(p.saved().pending).toBeUndefined();
    expect(p.text()).not.toContain(copy.exportBusy);
  } else {
    let answer!: (value: typeof record) => void;
    fake.horizon.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    p.h.exportPayments();
    if (what === 'a new payment') p.h.payTranche(who);
    else p.data.set(STORAGE_KEY, JSON.stringify(recordPayment(p.saved(), who, { hash, kind: 'tranche', amount: '5', tranche: 2, at: now })));
    await tick();
    expect(p.saved().registrations[0]!.payments).toHaveLength(2);
    answer(record);
    await tick();
    if (what === 'a new payment') expect(p.text()).toContain(copy.exportBusy);
  }
  expect(made).not.toHaveBeenCalled();
  expect(p.text()).not.toMatch(/payments? exported/i);
});

it('offers the export once somebody is paid, and never as the thing to press', async () => {
  expect((await boot(await org())).field('export-payments')).toBeUndefined();
  const paid = await boot(await org(true));
  expect(paid.field('export-payments')).toBeDefined();
  expect(paid.main()).toBe('next-person');
  // Also while somebody else still waits for the first payment.
  const other = await boot(await register(await org(true), Keypair.random(), false, 'e'.repeat(64)));
  expect(other.field('export-payments')).toBeDefined();
  expect(other.main()).toBe('send-selected');
});

it('rechecks the unopened address when the manager starts the comparison', async () => {
  const p = await boot(await org());
  await toComparison(p);
  expect(p.field('compare-today')?.disabled).toBe(false);
  fake.exists.mockResolvedValue(true);
  p.h.compareToday();
  await tick();
  expect(fake.classic).not.toHaveBeenCalled();
  expect(p.text()).toMatch(/already open/);
});

it('reports classic success honestly and keeps the second step closed', async () => {
  const p = await boot(await org());
  await toComparison(p);
  p.h.compareToday();
  await tick();
  expect(fake.classic).toHaveBeenCalledOnce();
  expect(p.text()).not.toContain('FAILED');
  expect(p.text()).toMatch(/succeeded/);
  expect(p.field('compare-farfield')?.disabled).toBe(true);
  p.h.compareFarfield();
  await tick();
  expect(fake.submit).not.toHaveBeenCalled();
});

it('keeps an unverified no-destination report closed', async () => {
  const s = await org();
  s.registrations[0]!.comparison = { classicHash: hash, resultCode: 'op_no_destination', ledgerFailed: true };
  const p = await boot(s);
  await toComparison(p);
  expect(p.text()).not.toContain('FAILED');
  expect(p.field('compare-farfield')?.disabled).toBe(true);
});

it('distinguishes corrupt, missing and inaccessible storage without overwriting raw data', async () => {
  const raw = JSON.stringify({ ...await org(), registrations: [{}] });
  for (const value of [raw, '{']) {
    const p = await boot(value);
    expect(p.text()).toMatch(/damaged/);
    expect(p.data.get(STORAGE_KEY)).toBe(value);
    expect([...p.data.entries()].some(([k, v]) => k !== STORAGE_KEY && v === value)).toBe(true);
    expect(p.field('setup-start')?.disabled ?? true).toBe(true);
  }
  expect((await boot(null)).field('setup-start')?.disabled).toBe(false);
  expect((await boot(null, true)).field('setup-start')?.disabled ?? true).toBe(true);
});

it('locks reset during a write and discards a response for a replaced organisation', async () => {
  const p = await boot(await org(true));
  let release!: () => void;
  fake.submit.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ hash }); }));
  p.h.requestReset();
  p.h.payTranche(who);
  await tick();
  expect(p.field('reset-confirm')?.disabled ?? true).toBe(true);
  p.h.confirmReset();
  expect(p.data.has(STORAGE_KEY)).toBe(true);
  const other = JSON.stringify(await org());
  p.data.set(STORAGE_KEY, other);
  release();
  await tick();
  expect(p.data.get(STORAGE_KEY)).toBe(other);
});

it.each([false, true])('serializes preparation across two rows from the same sender (during submit=%s)', async (delayed) => {
  const second = Keypair.random();
  const p = await boot(await register(await org(true), second, true, 'e'.repeat(64)));
  fake.claim.mockImplementation(async (bytes: Uint8Array) => ({ ...bound, recipient: bytes[0] === 0xee ? second.publicKey() : who }));
  let release!: () => void;
  fake.submit.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ hash }); }));
  p.h.payTranche(who);
  if (delayed) await tick();
  p.h.payTranche(second.publicKey());
  await tick();
  expect(fake.submit).toHaveBeenCalledOnce();
  expect(fake.prepare).toHaveBeenCalledOnce();
  release();
  await tick();
  expect(fake.submit).toHaveBeenCalledTimes(2);
});

it('keeps unedited defaults linked while preserving explicit row overrides', async () => {
  const other = Keypair.random();
  const p = await boot(await register(await org(), other, false, 'e'.repeat(64)));
  p.h.amountDraft(other.publicKey(), '4');
  p.h.toggleAll(true);
  fake.prepare.mockRejectedValueOnce(Error('before submission'));
  p.h.sendSelected();
  await tick();
  p.h.sharedAmount('12.50');
  expect(p.field('amt-' + who)?.value).toBe('12.50');
  expect(p.field('amt-' + other.publicKey())?.value).toBe('4');
  p.h.sendSelected();
  await tick();
  expect(fake.prepare.mock.lastCall![0]).toMatchObject([{ amount: toStroops('12.50') }, { amount: toStroops('4') }]);
});

it('stops late camera grants independently and stops on navigation and hiding', async () => {
  const { h, doc } = await boot(await org());
  h.showView('register');
  const camera = vi.mocked(navigator.mediaDevices.getUserMedia);
  let grant!: (s: MediaStream) => void;
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
  camera.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; })).mockResolvedValue(stream);
  h.startCamera();
  h.stopCamera();
  h.startCamera();
  await tick();
  grant(stream);
  await tick();
  expect(stop).toHaveBeenCalledTimes(1);
  h.showView('pay');
  expect(stop).toHaveBeenCalledTimes(2);
  h.showView('register');
  h.startCamera();
  await tick();
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  expect(stop).toHaveBeenCalledTimes(3);
});

it('rejects a different token for a paid recipient with a handoff reason', async () => {
  const s = await org(true);
  await boot(s);
  fake.receive({ type: 'registration', id: 'one', token: s.registrations[0]!.token });
  expect(fake.post.mock.lastCall![0].type).toBe('received');
  fake.receive({ type: 'registration', id: 'two', token: await token(key, 300) });
  expect(readHandoff(fake.post.mock.lastCall![0])).toMatchObject({ type: 'rejected', id: 'two', reason: expect.any(String) });
});

it('renews an unpaid token, requires fresh attestation and ignores kiosk replay', async () => {
  const s = await org();
  const old = s.registrations[0]!;
  const fresh = await token(key, 300);
  const next = addRegistration(s, fresh, 'tab', now, { ...check, currentLedger: 210 });
  expect(next.registration).toMatchObject({ token: fresh, status: 'received' });
  expect(next.registration?.attestation).toBeUndefined();
  expect(mergeInbox(next.state, [old], now, check).added).toBe(0);
});

it('removes an unpaid approval and releases its reference', async () => {
  const p = await boot(await org());
  p.h.showView('approve');
  p.field('remove-' + who)?.dispatchEvent(new Event('click'));
  expect(checkRef(p.saved(), 'bbbbb', 'other')).toBeNull();
});

it('registers the first person while the setup runs, and approves them as soon as the contract is there', async () => {
  const p = await boot(null);
  const registration = { type: 'registration', id: 'early', token: await token(key, 200) } as const;
  fake.receive(registration);
  fake.receive({ type: 'ping', id: 'nobody' });
  expect(fake.post).not.toHaveBeenCalled();
  expect(p.main()).toBe('setup-start');
  expect(fake.point.mock.lastCall).toMatchObject([{ id: 'setup-start' }, { step: 'start/setup-start' }]);

  const finish: Partial<Record<string, () => void>> = {};
  fake.setup.mockImplementation((step: string) => new Promise((resolve) => {
    finish[step] = () => resolve({ txs: {}, skipped: false, ...(step === 'deploy' && { contractId: USDC.sac }) });
  }));
  p.h.startSetup();
  await tick();
  // The QR code is there at once, with the setup still at its first step.
  expect(p.vm().ui).toMatchObject({ view: 'register', setupRunning: true });
  expect(p.saved().setup.done).toEqual([]);
  expect(p.text()).toContain('Let them scan this with their phone.');
  expect(p.text()).toMatch(/Setting up… about \d+ s left/);
  // Whoever tries it has no second phone at hand; the camera comes first once somebody has registered.
  expect(p.main()).toBe('practice-open');
  expect(p.field('practice-open')?.textContent).toBe(copy.practiceOpen);

  fake.receive(registration);
  const code = p.saved().registrations[0]!.addressCode;
  expect(fake.post).toHaveBeenLastCalledWith({ type: 'received', id: 'early', addressCode: code });
  expect(p.saved().registrations).toMatchObject([{ recipient: who, status: 'received', source: 'tab' }]);
  expect(p.vm().ui.view).toBe('approve');
  p.h.showView('register');
  expect(p.main()).toBe('scan-start');
  expect(p.field('practice-open')?.textContent, 'one name for one button').toBe(copy.practiceOpen);
  p.h.showView('approve');
  expect(p.field(`card-${who}`)).toBeDefined();
  expect(p.field(`ref-${who}`)?.value).toBe('HH-0001');
  // The approval names the contract, so it waits for it; pressing earlier does nothing.
  expect(p.field(`attest-${who}`)?.disabled).toBe(true);
  expect(p.text()).toContain('This button opens by itself');
  p.h.attest(who);
  expect(p.saved().registrations[0]?.status).toBe('received');

  for (const step of ['fund-admin', 'fund-sender', 'buy-usdc', 'deploy']) {
    await vi.waitFor(() => expect(finish[step]).toBeDefined());
    finish[step]!();
    await tick();
  }
  expect(p.main()).toBe(`attest-${who}`);
  p.h.attest(who);
  expect(p.saved().registrations[0]).toMatchObject({ status: 'attested', ref: 'HH-0001' });
  // The contract has no money yet.
  expect(p.vm().ui.view).toBe('pay');
  expect(p.field('send-selected')?.disabled).toBe(true);
  p.h.sendSelected();
  await tick();
  expect(fake.prepare).not.toHaveBeenCalled();

  for (const step of ['fund-xlm', 'fund-usdc', 'register-officer']) {
    await vi.waitFor(() => expect(finish[step]).toBeDefined());
    finish[step]!();
    await tick();
  }
  await vi.waitFor(() => expect(p.saved().setup.done).toEqual([...SETUP_STEPS]));
  await tick();
  expect(p.saved().registrations).toHaveLength(1);
  expect(p.main()).toBe('send-selected');
});

it('opens Approve for a registration only from Register, and never takes a pasted text away', async () => {
  const p = await boot(await org(true));
  expect(p.vm().ui.view).toBe('pay');
  fake.receive({ type: 'registration', id: 'one', token: await token(Keypair.random(), 200) });
  expect(p.vm().ui.view).toBe('pay');
  expect(p.text()).toMatch(/Registration received from a recipient tab/);
  p.h.showView('register');
  p.h.pasteDraft('FF1.HALF');
  fake.receive({ type: 'registration', id: 'two', token: await token(Keypair.random(), 200) });
  expect(p.vm().ui.view).toBe('register');
  expect(p.field('paste-token')?.value).toBe('FF1.HALF');
  p.h.pasteDraft('');
  const third = Keypair.random();
  fake.receive({ type: 'registration', id: 'three', token: await token(third, 200) });
  expect(p.vm().ui.view).toBe('approve');
  // Whoever just registered is in front, with the others within reach.
  expect(p.field(`card-${third.publicKey()}`)).toBeDefined();
  expect(p.text()).toContain('Also waiting');
});

it('opens a saved organisation of an earlier version at the step it has reached', async () => {
  const saved = await org();
  const at = async (state: OrgState, address = '') => (await boot(state, false, 'hosted', false, address)).vm().ui.view;
  expect(await at(saved)).toBe('pay');
  expect(await at(await waiting(key))).toBe('approve');
  expect(await at({ ...saved, registrations: [] })).toBe('register');
  expect(await at(saved, '#register')).toBe('register');
  expect(await at(saved, '#compare')).toBe('compare');
  expect(await at(await waiting(key), '#manager')).toBe('pay');
});

it('does not lose an early registration when the setup stops or the panel is reloaded', async () => {
  const p = await boot(null);
  let fail!: () => void;
  fake.setup.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = () => reject(Error('busy')); }));
  p.h.startSetup();
  await tick();
  fake.receive({ type: 'registration', id: 'early', token: await token(key, 200) });
  const during = p.data.get(STORAGE_KEY)!;
  fail();
  await tick();
  expect(p.saved()).toMatchObject({ setup: { error: { step: 'fund-admin' } }, registrations: [{ recipient: who }] });
  const reloaded = await boot(during);
  expect(reloaded.saved()).toMatchObject({ setup: { error: { step: 'fund-admin' } }, registrations: [{ recipient: who }] });
});

it('tells a recipient tab that the panel is open', async () => {
  await boot(await org());
  fake.receive({ type: 'ping', id: 'one' });
  expect(fake.post).toHaveBeenLastCalledWith({ type: 'pong', id: 'one' });
  expect(readHandoff({ type: 'ping', id: 'one' })).toEqual({ type: 'ping', id: 'one' });
  expect(readHandoff({ type: 'pong', id: 'one', extra: 1 })).toEqual({ type: 'pong', id: 'one' });
  expect(readHandoff({ type: 'ping' })).toBeNull();
});

it('goes from a registration to the payment by itself, with one thing to press on each step', async () => {
  const p = await boot({ ...await org(), registrations: [] }, false, 'hosted', false, '');
  expect(p.vm().ui.view).toBe('register');
  p.h.paste(await token(key, 200));
  expect(p.vm().ui.view).toBe('approve');
  expect(fake.focused).toHaveBeenLastCalledWith('approve-title');
  expect(p.field(`ref-${who}`)?.value).toBe('HH-0001');
  expect(p.field(`hash-${who}`)?.children.length).toBeGreaterThan(0);
  expect(p.main()).toBe(`attest-${who}`);
  p.h.attest(who);
  expect(p.saved().registrations[0]).toMatchObject({ ref: 'HH-0001', status: 'attested' });
  await tick();
  // They come selected, and the button names what leaves the contract.
  expect(p.vm().ui.view).toBe('pay');
  expect(fake.focused).toHaveBeenLastCalledWith('pay-title');
  expect(p.field(`sel-${who}`)).toMatchObject({ checked: true });
  expect(p.main()).toBe('send-selected');
  expect(p.field('send-selected')?.textContent).toBe('Pay 37.42 USDC');
  expect(fake.point.mock.lastCall).toMatchObject([{ id: 'send-selected' }, { step: 'pay/send-selected' }]);
  p.h.sendSelected();
  await tick();
  expect(p.saved().registrations[0]).toMatchObject({ status: 'paid', payments: [{ hash, amount: '37.4200000' }] });
  expect(p.text()).toContain('37.42 USDC');
  expect(p.main()).toBe('next-person');
  expect(p.field(`pay-${who}`)?.disabled).toBe(false);
  p.h.nextPerson();
  expect(p.vm().ui.view).toBe('register');
});

it('selects who is approved and adds up what the button pays', async () => {
  const other = Keypair.random();
  const p = await boot(await register(await org(), other, false, 'e'.repeat(64)));
  const button = () => p.field('send-selected');
  expect(button()?.textContent).toBe('Pay 74.84 USDC');
  p.h.amountDraft(other.publicKey(), '4');
  expect(button()?.textContent).toBe('Pay 41.42 USDC');
  p.h.sharedAmount('10');
  expect(button()?.textContent).toBe('Pay 14 USDC');
  p.h.sharedAmount('10,');
  expect(button()?.textContent).toBe('Pay');
  p.h.sharedAmount('10.5');
  p.h.toggle(who, false);
  expect(button()?.textContent).toBe('Pay 4 USDC');
  p.h.toggle(other.publicKey(), false);
  expect(button()?.disabled).toBe(true);
  expect(p.main()).toBeUndefined();
  expect(fake.still).toHaveBeenCalled();
});

it('leaves the comparison when it is no longer possible', async () => {
  fake.exists.mockResolvedValueOnce(true);
  const p = await boot(await org());
  fake.exists.mockResolvedValue(true);
  await toComparison(p);
  expect(p.text()).toMatch(/already open/);
  expect(p.field('compare-today')).toBeUndefined();
  p.field('compare-back')!.dispatchEvent(new Event('click'));
  expect(p.vm().ui.view).toBe('pay');
  expect(p.main()).toBe('send-selected');
});

it('compares with someone who was not paid yet, and asks for one when there is none', async () => {
  const alone = await boot(await org(true));
  await toComparison(alone);
  expect(alone.text()).toMatch(/one approved person who has not been paid/);
  expect(alone.field('compare-today')).toBeUndefined();
  expect(alone.main()).toBe('go-register');
  const second = Keypair.random();
  const p = await boot(await register(await org(true), second, false, 'e'.repeat(64)));
  p.h.compareTarget(who);
  await toComparison(p);
  expect(p.vm().ui.compareTarget).toBe(second.publicKey());
  expect(p.field('compare-today')?.disabled).toBe(false);
});

it('takes one decision from one press', async () => {
  const p = await boot(await waiting(key, Keypair.random()), false, 'hosted', false, '#approve');
  const press = (id: string, detail: number) => p.field(id)!.dispatchEvent(Object.assign(new Event('click'), { detail }));
  // The second click of a double click lands on whatever the first one brought there.
  press('step-pay', 2);
  expect(p.vm().ui.view).toBe('approve');
  press('step-pay', 1);
  expect(p.vm().ui.view).toBe('pay');
});

const RECORDED_NOTICE = 'did not complete this step';

it('points to the recorded run only until the step is completed after all', async () => {
  const later = await boot(await org(true));
  fake.submit.mockRejectedValueOnce(Error('lost response'));
  later.h.payTranche(who);
  await tick();
  expect(later.text()).toContain(RECORDED_NOTICE);
  fake.lookup.mockResolvedValue({ status: 'SUCCESS', txHash: hash, ledger: 111 });
  later.h.refresh();
  await tick(); await tick();
  expect(later.saved().registrations[0]!.payments).toHaveLength(2);
  expect(later.text()).not.toContain(RECORDED_NOTICE);

  const again = await boot(await org());
  await toComparison(again);
  fake.classic.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  again.h.compareToday();
  await tick(); await tick();
  expect(again.text()).toContain(RECORDED_NOTICE);
  fake.classic.mockResolvedValue({ hash, submitStatus: 'failed', resultCodes: { operations: ['op_no_destination'] } });
  fake.horizon.mockResolvedValue({ hash, successful: false, result_xdr: '' });
  fake.codes.mockReturnValue(['op_no_destination']);
  again.h.compareToday();
  await tick(); await tick(); await tick();
  expect(again.saved().registrations[0]!.comparison).toMatchObject({ resultCode: 'op_no_destination', ledgerFailed: true });
  expect(again.text()).not.toContain(RECORDED_NOTICE);
});

it('does not blame the network for a closed page or a wrong contract file', async () => {
  const unfinished = { ...await org(), registrations: [] };
  unfinished.setup = { done: ['fund-admin'], txs: {} };
  const p = await boot(unfinished);
  expect(p.text()).not.toContain(RECORDED_NOTICE);
  fake.setup.mockRejectedValue(new Error('the contract file does not match its checksum'));
  p.h.startSetup();
  await tick(); await tick();
  expect(p.text()).toContain('does not match its checksum');
  expect(p.text()).not.toContain(RECORDED_NOTICE);
  fake.setup.mockRejectedValue(new Error('friendbot failed for G: 503'));
  p.h.startSetup();
  await tick(); await tick();
  expect(p.text()).toContain(RECORDED_NOTICE);
});

it('says that the network did not answer when the contract balance cannot be read', async () => {
  for (const [paid, act] of [
    [false, (h: Handlers) => { h.toggle(who, true); h.sendSelected(); }],
    [true, (h: Handlers) => h.payTranche(who)],
  ] as const) {
    const p = await boot(await org(paid), false, 'hosted', true);
    act(p.h);
    await tick(); await tick(); await tick();
    expect(p.text()).toMatch(/Could not reach the Stellar test network/);
    expect(p.text()).toContain(RECORDED_NOTICE);
    expect(fake.submit).not.toHaveBeenCalled();
  }
});

/** Puts this person into the practice phone, as the page in its frame does once their key is made. */
function inPractice(p: Awaited<ReturnType<typeof boot>>, recipient = who): void {
  p.h.openPractice();
  p.data.set(PRACTICE_STORAGE_KEY, JSON.stringify({ recipient }));
}

it('says that a phone shows its money once it is online, and at once only of the practice phone beside it', async () => {
  const p = await boot(await org(true));
  p.h.showView('pay');
  expect(p.text()).toContain('Their phone shows it once it is online.');
  expect(p.text()).not.toMatch(/shows? it now/);
  inPractice(p);
  p.h.showView('pay');
  expect(p.text()).toContain('Their phone shows it now.');

  // Paid together with somebody whose phone is elsewhere.
  const both = await boot(await register(await org(true), Keypair.random(), true, 'e'.repeat(64)));
  inPractice(both);
  both.h.showView('pay');
  expect(both.text()).toContain('2 people. Their phones show it once they are online.');
  expect(both.text()).not.toMatch(/shows? it now/);
});

it('says after a payment to the practice phone that this was the app, and goes on with a real phone', async () => {
  const p = await boot(await org(true));
  p.h.showView('pay');
  expect(p.text()).not.toContain(copy.appItself);
  expect(p.field('real-phone')).toBeUndefined();

  inPractice(p);
  p.h.showView('pay');
  expect(p.text()).toContain(copy.appItself);
  expect(p.field('real-phone')?.textContent).toBe(copy.realPhone);
  expect(p.main(), 'one main button').toBe('next-person');
  p.h.showView('register');
  expect(p.field('real-phone')?.textContent).toBe(copy.realPhone);

  p.field('real-phone')!.dispatchEvent(new Event('click'));
  expect(p.vm().ui.view).toBe('register');
  expect(p.vm().practice?.open).toBe(false);
  expect(p.data.has(PRACTICE_STORAGE_KEY), 'the paid person has left the practice phone').toBe(false);
  expect(p.text()).toContain(copy.registerTitle);
  expect(p.main()).toBe('scan-start');
});

it('offers no real phone while the person in the practice phone waits for money or somebody else waits', async () => {
  const p = await boot(await waiting(key));
  inPractice(p);
  p.h.showView('register');
  expect(p.field('real-phone')).toBeUndefined();
  const both = await boot(addRegistration(await org(true), await token(Keypair.random(), 200), 'tab', now, check).state);
  inPractice(both);
  both.h.showView('pay');
  expect(both.main()).toBe('next-person');
  expect(both.field('next-person')?.textContent).toBe(copy.goApprove);
  expect(both.field('real-phone')).toBeUndefined();
});

it('hands the practice phone on only after its person is paid', async () => {
  const p = await boot(await waiting(key));
  const inPhone = () => p.data.has(PRACTICE_STORAGE_KEY);
  inPractice(p);
  const refuses = (main: string) => {
    p.h.nextPerson();
    p.h.openPractice();
    p.h.newPractice();
    expect(inPhone(), 'the key the money is to go to').toBe(true);
    expect(p.vm().ui.view).toBe('register');
    expect(p.text()).toContain(' first, then hand the phone on.');
    expect(p.field('practice-new')).toBeUndefined();
    expect(p.main()).toBe(main);
  };
  refuses('go-approve');
  p.h.showView('approve');
  p.h.attest(who);
  refuses('go-pay');

  p.h.showView('pay');
  p.h.sendSelected();
  await vi.waitFor(() => expect(p.saved().registrations[0]!.status).toBe('paid'));
  p.h.showView('register');
  expect(p.main()).toBe('practice-new');
  p.h.newPractice();
  expect(inPhone()).toBe(false);
});

it('empties the practice phone when its approval is taken back, as nobody can pay that registration any more', async () => {
  const p = await boot(await org());
  inPractice(p);
  p.h.remove(who);
  expect(p.saved().registrations).toEqual([]);
  expect(p.data.has(PRACTICE_STORAGE_KEY)).toBe(false);
});

it('gives one person one amount, wherever it is typed', async () => {
  const p = await boot(await org());
  p.h.toggle(who, true);
  p.h.showView('pay');
  const shown = () => [p.field('default-amount')?.value, p.field(`amt-${who}`)?.value, p.field('send-selected')?.textContent];
  p.h.amountDraft(who, '200');
  expect(shown()).toEqual(['200', '200', 'Pay 200 USDC']);
  p.h.sharedAmount('10');
  expect(shown()).toEqual(['10', '10', 'Pay 10 USDC']);
  p.h.showView('pay');
  expect(shown()).toEqual(['10', '10', 'Pay 10 USDC']);
});

it('shows whose amount differs beside their code, and keeps it when they are the last one to pay', async () => {
  const p = await boot(await register(await org(), Keypair.random(), false, 'e'.repeat(64)));
  const [, second] = p.saved().registrations;
  for (const r of p.saved().registrations) p.h.toggle(r.recipient, true);
  p.h.showView('pay');
  p.h.sharedAmount('10');
  const own = (recipient: string) => { const e = p.field(`own-${recipient}`) as unknown as { textContent: string; hidden: boolean }; return e.hidden ? '' : e.textContent; };
  const seen = () => [own(who), own(second!.recipient), p.field('send-selected')?.textContent];
  expect(seen()).toEqual(['', '', 'Pay 20 USDC']);
  p.h.amountDraft(who, '200');
  expect(seen()).toEqual(['200 USDC', '', 'Pay 210 USDC']);
  p.h.showView('pay');
  expect(seen()).toEqual(['200 USDC', '', 'Pay 210 USDC']);
  p.h.sharedAmount('200');
  expect(seen()).toEqual(['', '', 'Pay 400 USDC']);
  p.h.sharedAmount('10');

  p.h.remove(second!.recipient);
  expect([p.field('default-amount')?.value, p.field('send-selected')?.textContent]).toEqual(['200', 'Pay 200 USDC']);
});

it('counts who registered at the kiosk before Start, and goes on by itself only for somebody new', async () => {
  const p = await boot(null, false, 'kiosk');
  const inbox = [{ token: await token(key, 200) }];
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(inbox)));
  fake.setup.mockImplementation(() => new Promise(() => {}));
  p.h.startSetup();
  await vi.waitFor(() => expect(p.saved().registrations).toHaveLength(1));
  await tick();
  expect(p.vm().ui.view).toBe('register');
  expect(p.text()).toContain(copy.registerTitle);
  expect(p.text()).toContain(', 1 waiting');

  const next = Keypair.random();
  inbox.push({ token: await token(next, 200) });
  (fake.poll.mock.calls.at(-1)![0] as () => void)();
  await vi.waitFor(() => expect(p.vm().ui.view).toBe('approve'));
  expect(p.field(`card-${next.publicKey()}`), 'whoever just registered comes first').toBeDefined();
});

it('keeps the open camera when somebody on the network registers meanwhile', async () => {
  const p = await boot({ ...await org(), registrations: [] }, false, 'kiosk');
  p.h.showView('register');
  const inbox: { token: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(inbox)));
  const look = async () => { (fake.poll.mock.calls.find(([, ms]) => ms === 3_000)![0] as () => void)(); await tick(); await tick(); };
  await look();
  p.vm().ui.camera = { state: 'on' };
  inbox.push({ token: await token(key, 200) });
  await look();
  expect(p.saved().registrations).toHaveLength(1);
  expect([p.vm().ui.view, p.vm().ui.camera.state]).toEqual(['register', 'on']);
  expect(p.text()).toContain('1 waiting');
});

it('refuses to approve a registration that is valid for longer than the network takes', async () => {
  // It came in before the panel knew the network's ledger.
  const state = addRegistration({ ...await org(), registrations: [] }, await token(key, 9_000_000), 'paste', now, { ...check, currentLedger: undefined }).state;
  const p = await boot(state);
  p.h.showView('approve');
  p.h.refresh();
  await tick(); await tick();
  p.h.attest(who);
  expect(p.saved().registrations[0]?.status).toBe('received');
  expect(p.text()).toContain(copy.tokenTooLong);
});

const press = (p: Awaited<ReturnType<typeof boot>>, name: string) => p.field(name)!.dispatchEvent(new Event('click'));
const holding = (usdc: string) => ({ stats: { accountsOpened: 1, totalPaid: 1n }, xlm: 100n, usdc: toStroops(usdc), config: { firstTrancheCap: toStroops('250'), openingXlm: 1n } });

it('starts a demo organisation with enough for ten people at the amount it suggests, and the comparison', () => {
  expect(toStroops(DEMO_FUNDING.contractUsdc)).toBeGreaterThanOrEqual(11n * toStroops(DEFAULT_AMOUNT));
});

it.each(['pay', 'again', 'compare'])('shows the way on when the test money is spent (%s)', async (where) => {
  const p = await boot(await org(where === 'again'));
  fake.counters.mockResolvedValue(holding('0.32'));
  p.h.refresh();
  await tick();
  expect(p.field('new-organisation'), 'only once a payment was refused').toBeUndefined();
  if (where === 'pay') p.h.sendSelected();
  else if (where === 'again') p.h.payTranche(who);
  else {
    fake.classic.mockResolvedValue({ hash, submitStatus: 'failed', resultCodes: { operations: ['op_no_destination'] } });
    fake.horizon.mockResolvedValue({ hash, successful: false, result_xdr: 'result' });
    fake.codes.mockReturnValue(['op_no_destination']);
    await toComparison(p);
    p.h.compareToday();
    await tick();
    p.h.compareFarfield();
  }
  await tick();
  expect(p.text()).toMatch(/holds (only )?0\.32 USDC/);
  expect(fake.prepare).not.toHaveBeenCalled();
  expect(p.main()).toBe('new-organisation');
  expect(p.field('new-organisation')?.textContent).toBe('Start a new test organisation');
  // It asks before anything is deleted.
  press(p, 'new-organisation');
  expect(p.field('reset-confirm')).toBeDefined();
  expect(p.saved().registrations).toHaveLength(1);
});

it('asks for a smaller amount, not for a new organisation, while there is money left', async () => {
  const p = await boot(await org());
  fake.counters.mockResolvedValue(holding('60'));
  p.h.refresh();
  await tick();
  p.h.sharedAmount('61');
  p.h.sendSelected();
  await tick();
  expect(p.text()).toMatch(/holds 60 USDC/);
  expect(p.field('new-organisation')).toBeUndefined();
  expect(p.main()).toBe('send-selected');
});

it('has a no for a code that is not on their phone, and sends the officer to scan it again', async () => {
  const other = Keypair.random();
  const p = await boot(await waiting(key));
  p.h.showView('approve');
  const code = p.saved().registrations[0]!.addressCode;
  expect(p.field(`wrong-${who}`)?.textContent).toBe('Not this code');
  expect(p.main(), 'the yes stays the main button').toBe(`attest-${who}`);
  press(p, `wrong-${who}`);
  expect(p.saved().registrations).toMatchObject([{ recipient: who, status: 'received' }]);
  expect(p.vm().ui.view).toBe('register');
  expect(p.text()).toContain(`Code ${code} is not approved. Scan the code on their phone.`);
  expect(p.main()).toBe('scan-start');
  // The code of the phone in front of them comes forward, ahead of the one that waits.
  p.h.paste(await token(other, 200));
  expect(p.field(`card-${other.publicKey()}`)).toBeDefined();
  expect(p.field(`card-${who}`)).toBeUndefined();
});

it('goes on with the same instalments when a freed number is typed in small letters', async () => {
  const other = Keypair.random();
  const state = await waiting(key);
  const p = await boot(state);
  p.h.showView('approve');
  p.h.refDraft(who, 'HH-0042');
  p.h.attest(who);
  const first = p.saved().registrations[0]!;
  const paid = recordPayment(p.saved(), who, { hash, kind: 'opening', amount: '1', tranche: 1, at: now });
  const next = addRegistration(paid, await token(other, 200), 'paste', now, check).state;

  const held = await boot(next);
  held.h.showView('approve');
  held.h.refDraft(other.publicKey(), 'hh-0042');
  held.h.attest(other.publicKey());
  expect(held.saved().registrations[1]!.status).toBe('received');
  expect(held.text()).toContain(copy.refInUse);

  const freed = await boot(recordUnbind(next, who));
  freed.h.showView('approve');
  freed.h.refDraft(other.publicKey(), 'hh-0042');
  freed.h.attest(other.publicKey());
  expect(freed.saved().registrations[1]).toMatchObject({ status: 'attested', ref: 'HH-0042', claimId: first.claimId });
});

it('says one thing after the code of the practice phone is refused, and starts that phone again', async () => {
  const p = await boot(await waiting(key));
  p.data.set(PRACTICE_STORAGE_KEY, JSON.stringify({ recipient: who }));
  p.h.openPractice();
  p.h.showView('approve');
  const code = p.saved().registrations[0]!.addressCode;
  press(p, `wrong-${who}`);
  expect(p.vm().ui.view).toBe('register');
  expect(p.text()).toContain(`Code ${code} is not approved. The practice phone starts again.`);
  expect(p.text()).toContain(copy.practiceTitle);
  for (const gone of [copy.practiceDone, `Pay ${code} first`, 'Scan the code on their phone']) expect(p.text(), gone).not.toContain(gone);
  // The phone shows where to press; the page beside it has no button of its own that competes.
  expect(p.main()).toBeUndefined();
  expect(p.data.has(PRACTICE_STORAGE_KEY), 'the refused person has left the practice phone').toBe(false);
  // Its key is gone, so that registration must not come back and be paid.
  expect(p.saved().registrations).toEqual([]);
  p.h.paste(await token(key, 200));
  expect(p.saved().registrations).toEqual([]);
});

it('lets a real person wait after a no, also while the practice phone is open', async () => {
  const p = await boot(await waiting(key));
  p.data.set(PRACTICE_STORAGE_KEY, JSON.stringify({ recipient: Keypair.random().publicKey() }));
  p.h.openPractice();
  p.h.showView('approve');
  press(p, `wrong-${who}`);
  expect(p.saved().registrations).toMatchObject([{ recipient: who, status: 'received' }]);
  expect(p.data.has(PRACTICE_STORAGE_KEY)).toBe(true);
  expect(p.text()).toContain('is not approved. Scan the code on their phone.');
});

it('gives the tab that was overtaken a button to load the page again', async () => {
  const p = await boot(await org(true));
  const reload = vi.fn();
  Object.assign(location, { reload });
  p.data.set(STORAGE_KEY, JSON.stringify(recordPayment(p.saved(), who, { hash, kind: 'tranche', amount: '5', tranche: 2, at: now })));
  p.h.payTranche(who);
  window.dispatchEvent(Object.assign(new Event('storage'), { key: STORAGE_KEY }));
  expect(p.text()).toMatch(/changed in another tab/);
  expect(p.main()).toBe('storage-reload');
  expect((fake.point.mock.lastCall?.[0] as { id: string }).id).toBe('storage-reload');
  press(p, 'storage-reload');
  expect(reload).toHaveBeenCalledOnce();
});

const midway = async (): Promise<OrgState> => {
  const state = { ...await org(), registrations: [] };
  return { ...state, setup: { done: ['fund-admin', 'fund-sender'], txs: {} } };
};

it('names both ways a setup is left when the page is opened in the middle of one', async () => {
  const p = await boot(await midway());
  expect(p.text()).toContain('this page was closed or opened in another tab during this step.');
  expect(p.main()).toBe('setup-retry');
  expect(fake.setup).not.toHaveBeenCalled();
});

it('goes on with the setup after the back button, and blames no network', async () => {
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'back_forward' }] as unknown as PerformanceEntryList);
  fake.setup.mockImplementation(() => new Promise(() => {}));
  const loaded = await boot(await midway());
  expect(loaded.vm().ui.setupRunning).toBe(true);
  expect(fake.setup).toHaveBeenCalledOnce();
  expect(loaded.text()).not.toContain('Stopped at');
  vi.restoreAllMocks();
});

it('waits for a page that the browser put away, and takes up the step that was cut off', async () => {
  const p = await boot(null);
  let cut!: () => void;
  fake.setup.mockImplementationOnce(() => new Promise((_resolve, reject) => { cut = () => reject(new TypeError('Failed to fetch')); }));
  fake.setup.mockImplementation(() => new Promise(() => {}));
  p.h.startSetup();
  await tick();
  window.dispatchEvent(new Event('pagehide'));
  cut();
  await tick();
  expect(p.saved().setup.error).toBeUndefined();
  expect(fake.setup).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event('pageshow'));
  await tick();
  expect(fake.setup).toHaveBeenCalledTimes(2);
  expect(p.text()).not.toMatch(/Could not reach|Stopped at/);
  expect(p.vm().ui.networkTrouble).toBeFalsy();
});

it.each([false, true])('says after a reload that a payment had not been sent yet (paid=%s)', async (paid) => {
  const p = await boot(await org(paid));
  fake.prepare.mockImplementation(() => new Promise(() => {}));
  if (paid) p.h.payTranche(who);
  else p.h.sendSelected();
  await tick();
  expect(p.saved().pending).toBeUndefined();
  const again = await boot(p.saved(), false, 'hosted', false, '#pay', p.session);
  expect(again.text()).toContain('The payment was not sent. You can press the button again.');
  if (paid) again.h.payTranche(who);
  else again.h.sendSelected();
  await tick();
  expect(again.saved().registrations[0]!.payments).toHaveLength(paid ? 2 : 1);
  expect(again.text()).not.toContain('The payment was not sent');
  // Once it went out, or ended with an answer, a reload has nothing to add.
  expect((await boot(again.saved(), false, 'hosted', false, '#pay', again.session)).text()).not.toContain('The payment was not sent');
});

it('shows one duration while the setup runs', async () => {
  const p = await boot(await waiting(key));
  const { registrations } = p.saved();
  const running = await boot(null);
  fake.setup.mockImplementation(() => new Promise(() => {}));
  running.h.startSetup();
  await tick();
  running.h.paste(registrations[0]!.token);
  expect(running.vm().ui.view).toBe('approve');
  expect(running.field(`attest-${who}`)?.disabled).toBe(true);
  // Only what is on the page, without the closed list of the steps.
  const shown = running.text().replace(/· about \d+ s/g, '');
  expect(shown.match(/\d+ s\b/g)).toEqual(['36 s']);
  expect(shown).toContain('This button opens by itself within the time shown above.');
  expect(shown, 'the button itself says what it waits for').toContain('Approve opens after the setup');
});

it('says that a setup step was not confirmed, not that something is being checked', async () => {
  const unfinished = { ...await org(), registrations: [] };
  unfinished.setup = { done: ['fund-admin'], txs: {} };
  const p = await boot(unfinished);
  const { TxUnknownError: Unknown } = await import('../src/core/submit');
  fake.setup.mockRejectedValue(new Unknown(hash));
  p.h.startSetup();
  await tick(); await tick();
  expect(p.text()).toContain(copy.setupNoAnswer);
  expect(p.text()).not.toContain(copy.checkingEarlier);
  expect(p.main()).toBe('setup-retry');
  expect(p.text()).toContain(RECORDED_NOTICE);
});

it('has one way on when the test network was reset: a new organisation', async () => {
  const missing = new Error('HostError: Error(Storage, MissingValue)');
  // As soon as the saved organisation is opened, and also when it is found out by a payment.
  for (const act of [undefined, (h: Handlers) => h.payTranche(who)]) {
    const p = await boot(await org(true));
    if (act) fake.claim.mockRejectedValue(missing);
    else fake.counters.mockRejectedValue(missing);
    (act ?? ((h: Handlers) => h.refresh()))(p.h);
    await tick(); await tick(); await tick();
    expect(p.text()).toContain(copy.organisationGone);
    expect(p.text()).not.toMatch(/HostError|Paid/);
    expect(p.main()).toBe('new-organisation');
    press(p, 'new-organisation');
    expect(p.text()).not.toContain(copy.contractStays);
    press(p, 'reset-confirm');
    expect(p.data.has(STORAGE_KEY)).toBe(false);
    expect(p.text()).not.toContain(copy.organisationGone);
  }
  // One node that is behind does not make an organisation disappear.
  const p = await boot(await org(true));
  fake.exists.mockResolvedValue(true);
  fake.counters.mockRejectedValue(missing);
  p.h.refresh();
  await tick(); await tick();
  expect(p.field('new-organisation')).toBeUndefined();
});

/** Of the modules this page was started with: every page has its own. */
const failure = async () => new (await import('../src/core/submit')).TxFailedError('transaction FAILED', hash);
const sum = (p: Awaited<ReturnType<typeof boot>>) => p.classed('paid-sum');

it('does not leave the last sum under Paid when the next payment failed or is still looked for', async () => {
  const p = await boot(await org(true));
  expect(p.field('pay-title')?.textContent).toBe(copy.paidTitle);
  fake.submit.mockRejectedValueOnce(Error('lost response'));
  p.h.payTranche(who);
  await tick(); await tick();
  expect(p.field('pay-title')?.textContent).toBe(copy.pendingTitle);
  expect(sum(p)).toBeUndefined();
  expect(p.text()).toMatch(/up to two minutes/);
  expect(p.text()).not.toMatch(/Unknown:/);

  const failed = await boot(await org(true));
  const { TxFailedError: Failed } = await import('../src/core/submit');
  fake.submit.mockRejectedValueOnce(new Failed('transaction FAILED', hash));
  failed.h.payTranche(who);
  await tick(); await tick();
  expect(failed.field('pay-title')?.textContent).toBe(copy.notPaidTitle);
  expect(sum(failed)).toBeUndefined();
  expect(failed.text()).not.toMatch(/TransactionFailed/);

  // Refused before it was sent, because the test money is spent.
  fake.submit.mockClear();
  const spent = await boot(await org(true));
  fake.counters.mockResolvedValue({ stats: { accountsOpened: 1, totalPaid: 1n }, xlm: 100n, usdc: 1n, config: { firstTrancheCap: toStroops('250'), openingXlm: 1n } });
  spent.h.refresh();
  await tick();
  spent.h.payTranche(who);
  await tick(); await tick();
  expect(fake.submit).not.toHaveBeenCalled();
  expect(spent.field('pay-title')?.textContent).toBe(copy.notPaidTitle);
});

it('says Paid for a payment that went through, whatever else is still said in a row', async () => {
  // The ledger took it, and only its effect does not show yet.
  const p = await boot(await org(true));
  fake.credit.mockResolvedValue(false);
  p.h.payTranche(who);
  await tick(); await tick();
  expect(p.saved().registrations[0]!.payments).toHaveLength(2);
  expect(p.text()).toContain('account_credited');
  expect(p.field('pay-title')?.textContent).toBe(copy.paidTitle);
  expect(sum(p)).toBeDefined();

  // One person's payment failed before, another's went through now.
  const other = Keypair.random();
  const two = await boot(await register(await org(true), other, true, 'e'.repeat(64)));
  fake.claim.mockImplementation(async (claimId: Uint8Array) => ({ ...bound, recipient: claimId[0] === 0xee ? other.publicKey() : who }));
  fake.submit.mockRejectedValueOnce(await failure());
  two.h.payTranche(who);
  await tick(); await tick();
  expect(two.field('pay-title')?.textContent).toBe(copy.notPaidTitle);
  two.h.payTranche(other.publicKey());
  await tick(); await tick();
  expect(two.saved().registrations[1]!.payments).toHaveLength(2);
  expect(two.field('pay-title')?.textContent).toBe(copy.paidTitle);

  // Taking a number back is no payment.
  const unbind = await boot(await org(true));
  fake.submit.mockRejectedValueOnce(await failure());
  unbind.h.confirmUnbind(who);
  await tick(); await tick();
  expect(unbind.text()).toContain('moved no money');
  expect(unbind.field('pay-title')?.textContent).toBe(copy.paidTitle);
});

it('does not go back to Paid when the payment it looked for never reached the ledger', async () => {
  for (const status of ['NOT_FOUND', 'FAILED', 'SUCCESS']) {
    const p = await boot(await org(true));
    fake.submit.mockRejectedValueOnce(Error('lost response'));
    p.h.payTranche(who);
    await tick(); await tick();
    expect(p.field('pay-title')?.textContent).toBe(copy.pendingTitle);
    fake.lookup.mockResolvedValue({ status, txHash: hash, latestLedgerCloseTime: 401, oldestLedger: 1, latestLedger: 102 });
    (fake.poll.mock.lastCall![0] as () => void)();
    await tick(); await tick();
    expect(p.saved().pending).toBeUndefined();
    expect(p.field('pay-title')?.textContent, status).toBe(status === 'SUCCESS' ? copy.paidTitle : copy.notPaidTitle);
    expect(!!sum(p)).toBe(status === 'SUCCESS');
  }
});

it('lets go of a payment under way when the network that would have taken it is gone', async () => {
  const missing = new Error('HostError: Error(Storage, MissingValue)');
  const start = async () => {
    const p = await boot(await org(true));
    fake.submit.mockRejectedValueOnce(Error('lost response'));
    p.h.payTranche(who);
    await tick(); await tick();
    fake.counters.mockRejectedValue(missing);
    return p;
  };
  const p = await start();
  p.h.refresh();
  await tick(); await tick(); await tick();
  expect(p.main()).toBe('new-organisation');
  press(p, 'new-organisation');
  press(p, 'reset-confirm');
  expect(p.data.has(STORAGE_KEY)).toBe(false);

  // While the account that sends it is there, or nobody can say, it can still arrive.
  for (const answer of [async () => true, async () => { throw Error('503'); }]) {
    const kept = await start();
    const sender = Keypair.fromSecret(kept.saved().keys.sender).publicKey();
    fake.exists.mockImplementation(async (account: string) => account === sender && answer());
    kept.h.refresh();
    await tick(); await tick(); await tick();
    expect(kept.field('new-organisation')).toBeUndefined();
    kept.h.requestReset();
    kept.h.confirmReset();
    expect(kept.saved().pending).toBeDefined();
  }
});

it('sends nobody to a new organisation before the network was asked for its accounts', async () => {
  const p = await boot(await org(true));
  fake.exists.mockResolvedValue(true);
  fake.claim.mockRejectedValue(new Error('HostError: Error(Storage, MissingValue)'));
  p.h.payTranche(who);
  await tick(); await tick(); await tick();
  expect(p.text()).toContain(copy.contractNotFound);
  expect(p.text()).not.toContain(copy.organisationGone);
});

/** Paid people, each with a claim of their own that the contract knows. */
async function household(size: number) {
  const people = Array.from({ length: size }, (_, i) => ({ key: Keypair.random(), claimId: (i + 1).toString(16).padStart(2, '0').repeat(32) }));
  let state: OrgState = { ...await org(), registrations: [] };
  for (const { key: k, claimId } of people) state = await register(state, k, true, claimId);
  return { state, who: people.map(({ key: k }) => k.publicKey()) };
}
async function bootHousehold(size: number, saved?: OrgState) {
  const { state, who: all } = saved ? { state: saved, who: saved.registrations.map((r) => r.recipient) } : await household(size);
  const p = await boot(state);
  // As the ledger has it: what the panel has recorded.
  fake.claim.mockImplementation(async (bytes: Uint8Array) => ({ ...bound, recipient: all[bytes[0]! - 1], tranchesPaid: p.saved().registrations[bytes[0]! - 1]!.payments.length }));
  const button = () => p.field('pay-chosen');
  const sent = () => fake.prepare.mock.calls.map(([fn, args]) => [fn, scValToNative((args as xdr.ScVal[])[0]!)]);
  // As a browser does it: the field holds the text before the page hears of it.
  const type = (recipient: string, text: string) => { p.field('tranche-' + recipient)!.value = text; p.h.trancheDraft(recipient, text); };
  return { ...p, who: all, button, sent, type, tranches: () => p.saved().registrations.map((r) => r.payments.map((x) => x.tranche)) };
}

describe('paying several people again', () => {
  it('pays everyone chosen in one transaction, and asks again who gets the one after', async () => {
    const p = await bootHousehold(3);
    expect(p.button()).toMatchObject({ disabled: true });
    p.h.payChosen();
    await tick();
    expect(fake.prepare, 'nobody is chosen to begin with').not.toHaveBeenCalled();
    p.h.toggleAllAgain(true);
    expect(p.button()).toMatchObject({ disabled: false, textContent: 'Pay 3 people again: 112.26 USDC' });
    p.h.toggleAgain(p.who[1]!, false);
    p.type(p.who[2]!, '5');
    expect(p.button()?.textContent).toBe('Pay 2 people again: 42.42 USDC');
    let atSend: OrgState | undefined;
    fake.submit.mockImplementationOnce(async () => { atSend = p.saved(); return { hash }; });
    p.h.payChosen();
    p.h.payChosen();
    p.h.payTranche(p.who[0]!);
    await tick(); await tick();
    expect(p.sent()).toMatchObject([['pay_tranche', [{ tranche: 2, amount: toStroops('37.42') }, { tranche: 2, amount: toStroops('5') }]]]);
    expect(atSend?.pending).toMatchObject({ kind: 'tranche', hash, items: [{ recipient: p.who[0], tranche: 2 }, { recipient: p.who[2], tranche: 2 }] });
    expect(fake.submit).toHaveBeenCalledOnce();
    expect(p.saved().pending).toBeUndefined();
    expect(p.tranches()).toEqual([[1, 2], [1], [1, 2]]);
    expect(p.classed('paid-sum')?.textContent).toBe('42.42 USDC');
    expect(p.text()).toContain('Transaction 1 of 1: 2 people paid again');
    expect(p.button()).toMatchObject({ disabled: true });
    p.h.payChosen();
    await tick();
    expect(fake.submit).toHaveBeenCalledOnce();
  });

  it('is there only for more than one person', async () => {
    expect((await bootHousehold(1)).button()).toBeUndefined();
  });

  it.each(['SUCCESS', 'FAILED'])('looks for a lost answer after a reload and never sends it again (%s)', async (status) => {
    const p = await bootHousehold(2);
    fake.submit.mockRejectedValueOnce(Error('lost response'));
    p.h.toggleAllAgain(true);
    p.h.payChosen();
    await tick(); await tick();
    expect(p.text()).toContain('Checking the earlier transaction');
    const later = await bootHousehold(2, p.saved());
    later.h.toggleAllAgain(true);
    later.h.payChosen();
    await tick();
    expect(fake.submit).toHaveBeenCalledOnce();
    fake.lookup.mockResolvedValue({ status, txHash: hash, ledger: 111 });
    later.h.refresh();
    await tick(); await tick();
    expect(later.saved().pending).toBeUndefined();
    expect(later.tranches()).toEqual(status === 'SUCCESS' ? [[1, 2], [1, 2]] : [[1], [1]]);
    expect(later.button(), 'and somebody has to choose again').toMatchObject({ disabled: true });
    expect(fake.submit).toHaveBeenCalledOnce();
  });

  it('sends nothing when one of them was paid or bound elsewhere in the meantime', async () => {
    for (const change of [{ tranchesPaid: 2 }, { recipient: Keypair.random().publicKey() }, { bound: false }]) {
      const p = await bootHousehold(2);
      const known = fake.claim.getMockImplementation()!;
      fake.claim.mockImplementation(async (bytes: Uint8Array) => ({ ...await known(bytes), ...(bytes[0] === 2 && change) }));
      p.h.toggleAllAgain(true);
      p.h.payChosen();
      await tick(); await tick();
      expect(fake.submit).not.toHaveBeenCalled();
      expect(p.text()).toMatch(/Refresh before paying/);
      expect(p.tranches()).toEqual([[1], [1]]);
      expect(p.field('pay-title')?.textContent).toBe(copy.notPaidTitle);
    }
  });

  it('names a wrong amount at its person, and a sum the contract does not hold', async () => {
    const p = await bootHousehold(2);
    p.h.toggleAllAgain(true);
    p.type(p.who[1]!, '1,5');
    p.h.payChosen();
    await tick(); await tick();
    expect(p.vm().ui.rowMessages).toEqual({ [p.who[1]!]: { text: copy.amountFormat, kind: 'alert' } });
    p.type(p.who[1]!, '480');
    p.h.payChosen();
    await tick(); await tick();
    expect(p.text()).toContain('The selection needs 517.42 USDC; the contract holds 500 USDC.');
    expect(fake.prepare).not.toHaveBeenCalled();
  });

  it('splits what does not fit in one transaction, and stops at the first that fails', async () => {
    const p = await bootHousehold(31);
    p.h.sharedAmount('1');
    fake.submit.mockResolvedValueOnce({ hash }).mockRejectedValueOnce(await failure());
    p.h.toggleAllAgain(true);
    p.h.payChosen();
    for (let i = 0; i < 6; i++) await tick();
    expect(p.sent().map(([, items]) => (items as unknown[]).length)).toEqual([29, 2]);
    expect(p.tranches().map((t) => t.length)).toEqual([...Array<number>(29).fill(2), 1, 1]);
    expect(p.text()).toContain('Transaction 1 of 2: 29 people paid again');
    expect(p.text()).toContain('Transaction 2 of 2 failed.');
    expect(p.field('pay-title')?.textContent, 'most of them have their money').toBe(copy.paidTitle);
    // Who is left stays chosen; who was paid does not.
    expect(p.button()?.textContent).toBe('Pay 2 people again: 2 USDC');
  });
});
