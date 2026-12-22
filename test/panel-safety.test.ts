import { Keypair, scValToNative, type xdr } from '@stellar/stellar-sdk';
import { afterEach, expect, it, vi } from 'vitest';
import { readHandoff, type HandoffMessage } from '../src/core/handoff';
import { TESTNET, USDC, toStroops } from '../src/core/network';
import { SETUP_STEPS } from '../src/core/org-setup';
import { encodeRegistrationToken } from '../src/core/token';
import { signTrustAuthorization } from '../src/core/trust-auth';
import { testnetPanelConfig } from '../src/org/config';
import { addRegistration, attestRegistration, checkRef, mergeInbox, newOrgState, recordPayment, STORAGE_KEY, type OrgState } from '../src/org/model';
import type { Handlers, ViewModel } from '../src/org/view';

const fake = vi.hoisted(() => ({
  claim: vi.fn(), prepare: vi.fn(), submit: vi.fn(), lookup: vi.fn(), classic: vi.fn(), exists: vi.fn(),
  post: vi.fn(), receive: (_m: HandoffMessage) => {}, draw: vi.fn(), poll: vi.fn(), horizon: vi.fn(), codes: vi.fn(), setup: vi.fn(),
  counters: vi.fn(), focused: vi.fn(), scrolled: vi.fn(), top: (_id: string): number => 0, scrollBy: vi.fn(),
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
  verifyCredit: async () => true, verifyOpenings: async () => new Map(),
}));
vi.mock('../src/org/view', async (load) => {
  const view = await load<typeof import('../src/org/view')>();
  return { ...view, drawPanel: (...args: Parameters<typeof view.drawPanel>) => { fake.draw(...args); view.drawPanel(...args); } };
});

// Minimal DOM for the real view and event handlers. All network calls are stubbed.
class ElementStub extends EventTarget {
  id = '';
  textContent = '';
  value = '';
  disabled = false;
  classList = { add() {} };
  style = {};
  children: ElementStub[] = [];
  append(...items: ElementStub[]) { this.children.push(...items.filter((v) => v instanceof ElementStub)); }
  replaceChildren(...items: ElementStub[]) { this.children = items; }
  getAttribute() { return null; }
  setAttribute() {}
  focus() { fake.focused(this.id); }
  scrollIntoView() { fake.scrolled(this.id); }
  getBoundingClientRect() { return { top: fake.top(this.id) }; }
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
async function boot(initial: OrgState | string | null, unavailable = false, served: 'hosted' | 'kiosk' = 'hosted', unreadable = false) {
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
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage, setInterval: fake.poll, clearInterval() {}, scrollBy: fake.scrollBy }));
  vi.stubGlobal('location', { hash: '#manager' });
  vi.stubGlobal('history', { replaceState() {} });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('offline')));
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  fake.claim.mockResolvedValue(typeof initial === 'object' && initial?.registrations[0]?.status === 'paid' ? bound : null);
  fake.prepare.mockResolvedValue({ tx: { hash: () => Buffer.from(hash, 'hex') }, maxTime: 400 });
  fake.submit.mockResolvedValue({ hash });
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
  return { data, localStorage, vm, h, doc, field, order: () => root.all().map((e) => e.id), text: () => root.all().map((e) => e.textContent).join(' '),
    saved: () => JSON.parse(data.get(STORAGE_KEY)!) as OrgState };
}
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

it('rejects claim control characters before normalizing the programme number', async () => {
  const state = await org();
  for (const code of [...Array.from({ length: 32 }, (_, index) => index), 127]) {
    expect(checkRef(state, 'A' + String.fromCharCode(code) + 'B', who)).toBe('control');
  }
});

it('clears the previous claim preview and warns at the programme number until corrected', async () => {
  const p = await boot({ ...await org(), registrations: [] });
  p.h.showView('officer');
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
  p.h.showView('officer');
  const shown = (k: Keypair) => p.field(`ref-${k.publicKey()}`)!.value;
  expect([shown(a), shown(b)]).toEqual(['HH-0001', 'HH-0002']);
  p.h.refDraft(a.publicKey(), 'HH-0042'); // frees HH-0001; the other card still shows HH-0002
  const read = shown(b);
  p.h.attest(b.publicKey());
  expect(p.saved().registrations[1]).toMatchObject({ status: 'attested', ref: read });
});

it('leaves the programme number to the officer on the field panel', async () => {
  const p = await boot(await waiting(key), false, 'kiosk');
  p.h.showView('officer');
  expect(p.field('ref-' + who)?.value).toBe('');
  expect(p.field('ref-' + who + '-error')?.textContent).toBe('');
  p.h.attest(who);
  expect(p.saved().registrations[0]?.status).toBe('received');
  expect(p.field('ref-' + who + '-error')?.textContent).toMatch(/programme number/i);
  p.h.refDraft(who, 'KZ-7781');
  p.h.attest(who);
  expect(p.saved().registrations[0]).toMatchObject({ status: 'attested', ref: 'KZ-7781' });
});

it('reports a failed claim derivation at the field on preview and attestation', async () => {
  const p = await boot({ ...await org(), registrations: [], programSalt: 'bad\x1fsalt' });
  p.h.showView('officer');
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

it('applies only a complete default and submits the displayed row amount', async () => {
  const p = await boot(await org(true));
  p.h.defaultAmount('1');
  p.h.defaultAmount('1,5');
  expect(p.saved().defaultAmount).toBe('37.42');
  p.field('apply-default')!.dispatchEvent(new Event('click'));
  expect(p.saved().defaultAmount).toBe('37.42');
  p.h.defaultAmount('2.5');
  p.field('apply-default')!.dispatchEvent(new Event('click'));
  expect(p.field('tranche-' + who)?.value).toBe('2.5');
  p.field('tranche-' + who)!.value = '3.11';
  p.h.payTranche(who);
  await tick();
  const args = fake.prepare.mock.calls[0]![1] as xdr.ScVal[];
  expect(scValToNative(args[0]!)).toMatchObject([{ amount: toStroops('3.11') }]);
});

it('skips an existing Horizon account before the comparison payment', async () => {
  fake.exists.mockResolvedValueOnce(true);
  const p = await boot(await org());
  fake.exists.mockResolvedValue(true);
  p.h.compareToday();
  await tick();
  expect(fake.classic).not.toHaveBeenCalled();
  expect(p.text()).toMatch(/already open/);
});

it.each(['op_no_destination', 'op_no_trust', 'missing XDR'])('gates the second step on Horizon XDR (%s)', async (code) => {
  const p = await boot(await org());
  fake.classic.mockResolvedValue({ hash, submitStatus: 'failed', resultCodes: { operations: ['op_no_destination'] } });
  fake.horizon.mockResolvedValue({ hash, successful: false, result_xdr: 'result' });
  fake.codes.mockReturnValue(code === 'missing XDR' ? [] : [code]);
  p.h.compareToday();
  await tick();
  const verified = code === 'op_no_destination';
  expect(p.text().includes('FAILED')).toBe(verified);
  expect(p.field('compare-farfield')?.disabled).toBe(!verified);
  p.h.compareFarfield();
  await tick();
  expect(fake.submit).toHaveBeenCalledTimes(verified ? 1 : 0);
});

it('keeps the comparison in place while the row above it moves to the paid list', async () => {
  const p = await boot(await org());
  let scrolled = 0;
  // Every element above the comparison pushes it down by ten pixels.
  fake.top = (name) => p.order().indexOf(name) * 10 - scrolled;
  fake.scrollBy.mockImplementation((_x: number, y: number) => { scrolled += y; });
  fake.classic.mockResolvedValue({ hash, submitStatus: 'failed', resultCodes: { operations: ['op_no_destination'] } });
  fake.horizon.mockResolvedValue({ hash, successful: false, result_xdr: 'result' });
  fake.codes.mockReturnValue(['op_no_destination']);
  const before = { top: fake.top('compare'), above: p.order().indexOf('compare') };
  p.h.compareToday();
  await tick();
  p.h.compareFarfield();
  await tick();
  expect(p.saved().registrations[0]?.status).toBe('paid');
  expect(p.order().indexOf('compare')).toBeLessThan(before.above);
  expect(fake.top('compare')).toBe(before.top);
  const settled = scrolled;
  p.h.showView('manager');
  expect(scrolled, 'an ordinary redraw leaves the page where it is').toBe(settled);
});

it('rechecks the unopened address when the manager starts the comparison', async () => {
  const p = await boot(await org());
  fake.exists.mockResolvedValue(true);
  p.h.compareToday();
  await tick();
  expect(fake.classic).not.toHaveBeenCalled();
  expect(p.text()).toMatch(/already open/);
});

it('reports classic success honestly and keeps the second step closed', async () => {
  const p = await boot(await org());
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
  p.h.defaultAmount('12.50');
  p.h.applyDefault();
  expect(p.field('amt-' + who)?.value).toBe('12.50');
  expect(p.field('amt-' + other.publicKey())?.value).toBe('4');
  p.h.sendSelected();
  await tick();
  expect(fake.prepare.mock.lastCall![0]).toMatchObject([{ amount: toStroops('12.50') }, { amount: toStroops('4') }]);
});

it('stops late camera grants independently and stops on navigation and hiding', async () => {
  const { h, doc } = await boot(await org());
  h.showView('officer');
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
  h.showView('manager');
  expect(stop).toHaveBeenCalledTimes(2);
  h.showView('officer');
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
  p.h.showView('officer');
  p.field('remove-' + who)?.dispatchEvent(new Event('click'));
  expect(checkRef(p.saved(), 'bbbbb', 'other')).toBeNull();
});

it('keeps a registration that arrives during the setup and shows it when the setup finishes', async () => {
  const p = await boot(null);
  const registration = { type: 'registration', id: 'early', token: await token(key, 200) } as const;
  fake.receive(registration);
  fake.receive({ type: 'ping', id: 'nobody' });
  expect(fake.post).not.toHaveBeenCalled();

  let finish!: () => void;
  fake.setup.mockImplementation(async (step: string) => ({ txs: {}, skipped: false, ...(step === 'deploy' && { contractId: USDC.sac }) }));
  fake.setup.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ txs: {}, skipped: false }); }));
  p.h.startSetup();
  await tick();
  expect(p.text()).toContain('While this runs, create the recipient.');
  expect(p.field('guide-recipient')).toBeDefined();
  fake.receive(registration);
  const code = p.saved().registrations[0]!.addressCode;
  expect(fake.post).toHaveBeenLastCalledWith({ type: 'received', id: 'early', addressCode: code });
  expect(p.saved().registrations).toMatchObject([{ recipient: who, status: 'received', source: 'tab' }]);
  expect(p.saved().setup.done).toEqual([]);
  expect(p.text()).toContain(`Registration ${code} is here.`);
  expect(p.field(`card-${who}`)).toBeUndefined();

  finish();
  await vi.waitFor(() => expect(p.saved().setup.done).toEqual([...SETUP_STEPS]));
  await tick();
  expect(p.saved().registrations).toHaveLength(1);
  p.h.showView('officer');
  expect(p.field(`card-${who}`)).toBeDefined();
  expect(p.field(`ref-${who}`)?.value).toBe('HH-0001');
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

it('attests the example number as it stands and offers the comparison before any payment', async () => {
  const p = await boot({ ...await org(), registrations: [] });
  p.h.showView('officer');
  p.h.paste(await token(key, 200));
  expect(p.field(`ref-${who}`)?.value).toBe('HH-0001');
  expect(p.field(`hash-${who}`)?.children.length).toBeGreaterThan(0);
  p.h.guide('attest');
  expect(fake.scrolled).toHaveBeenLastCalledWith(`card-${who}`);
  expect(fake.focused).toHaveBeenLastCalledWith(`ref-${who}`);
  p.h.attest(who);
  expect(p.saved().registrations[0]).toMatchObject({ ref: 'HH-0001', status: 'attested' });
  expect(p.field('guide-go')?.textContent).toBe('Go to the comparison');
  expect(fake.focused).toHaveBeenLastCalledWith('guide-go');
  p.field('guide-go')!.dispatchEvent(new Event('click'));
  await tick();
  expect(p.vm().ui.view).toBe('manager');
  expect(fake.scrolled).toHaveBeenLastCalledWith('compare');
  expect(fake.focused).toHaveBeenCalledWith('compare-title');
  expect(p.field('compare-today')?.disabled).toBe(false);
  expect(p.field('send-selected')).toBeDefined();
});

it('sends the guide to the payment row when the comparison is no longer possible', async () => {
  fake.exists.mockResolvedValueOnce(true);
  const p = await boot(await org());
  fake.exists.mockResolvedValue(true);
  p.h.refresh();
  await tick();
  expect(p.text()).toMatch(/already open/);
  expect(p.field('guide-go')?.textContent).toBe('Go to programme manager');
  p.field('guide-go')!.dispatchEvent(new Event('click'));
  expect(fake.scrolled).toHaveBeenLastCalledWith('ready');
  expect(fake.focused).toHaveBeenLastCalledWith(`sel-${who}`);
});

it('points a second person at the comparison after the first was paid directly', async () => {
  const alone = await boot(await org(true));
  expect(alone.text()).toContain('Register another person (demo)');
  expect(alone.field('guide-go')).toBeUndefined();
  const second = Keypair.random();
  const p = await boot(await register(await org(true), second, false, 'e'.repeat(64)));
  p.h.compareTarget(who);
  expect(p.field('guide-go')?.textContent).toBe('Go to the comparison');
  p.field('guide-go')!.dispatchEvent(new Event('click'));
  await tick();
  expect(p.vm().ui.compareTarget).toBe(second.publicKey());
  expect(p.field('compare-today')?.disabled).toBe(false);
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
  await tick();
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
