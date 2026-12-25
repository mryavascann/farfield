/**
 * Organization setup on Stellar TESTNET, from nothing:
 *   friendbot for the admin and the sender (separate fee-paying account);
 *   USDC bought on the DEX (sendMax from Horizon's quote); contract deployed from the
 *   given wasm bytes with constructor arguments; XLM and USDC moved into the contract;
 *   the officer registered.
 *
 * Browser-safe: no Node modules. Keys, wasm bytes and the progress callback come from
 * the caller; reading files and saving state stay in the caller (scripts, panel, site).
 * Secret keys are never passed to `progress`.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { Contract, Keypair, Operation } from '@stellar/stellar-sdk';
import { readAgain } from './again';
import { Disburser } from './disburser';
import { ACCOUNT_OPENING_STROOPS, TESTNET, USDC, XLM_SAC, fromStroops, toStroops } from './network';
import { openingRent, readPrice } from './rent';
import { accountExists, buyUsdc, buyUsdcUpTo, fundWithFriendbot, rpcServer, sacBalance, sacTransfer, submitClassic, usdcBalance } from './testnet';

/** First-tranche cap: 250 USDC. */
export const FIRST_TRANCHE_CAP = toStroops('250');
/** Openings one officer may approve in a day: far more than one visit, far less than a stolen key could do without it. */
export const OFFICER_DAILY_CAP = 200;
/** The scripts share one officer, and the batch measurement opens hundreds of accounts a day. */
const SCRIPTS_DAILY_CAP = 100_000;

/** Contract float kept topped up. */
const CONTRACT_XLM_MIN = toStroops('300');
const CONTRACT_XLM_TOPUP = toStroops('600');
const CONTRACT_USDC_MIN = toStroops('10');
const CONTRACT_USDC_TOPUP = toStroops('30');
/** Classic USDC the admin keeps for the "today's path" comparison. */
const ADMIN_USDC_MIN = toStroops('5');

/** Friendbot's 10,000 XLM, less a little for the account's reserve and the merge. */
const FRIENDBOT_USABLE = toStroops('9900');
const MOST_FRIENDBOT_ACCOUNTS = 5n;
/** Rent each account should be able to pay for: the manager deploys and registers, the sender opens accounts. */
const ADMIN_OPENINGS = 3n;
const SENDER_OPENINGS = 15n;

export type Progress = (msg: string) => void;

export interface OrgKeys {
  admin: Keypair;
  sender: Keypair;
  officer: Keypair;
}

/** Public result of the setup; safe to store and show. */
export interface OrgSetupState {
  contractId: string;
  wasmSha256: string;
  setupTxs: Record<string, string>;
}

export interface CreateOrganizationOptions {
  keys: OrgKeys;
  wasm: Uint8Array;
  progress?: Progress;
  /** Called after every step that changed the state, so the caller can persist it. */
  checkpoint?: (state: OrgSetupState) => void;
}

export function wasmSha256Hex(wasm: Uint8Array): string {
  return Array.from(sha256(wasm), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function disburserAt(contractId: string): Disburser {
  return new Disburser({ server: rpcServer, networkPassphrase: TESTNET.networkPassphrase, contractId });
}

/**
 * Fund an account with test XLM. One friendbot account is enough at usual prices. When testnet's
 * storage rent is so high that `openings` accounts would cost more, further test accounts are merged into it.
 * Counts what the account already holds, so it also completes an attempt that stopped halfway.
 * Returns whether anything was missing.
 */
export async function fundForPrice(publicKey: string, openings: bigint): Promise<boolean> {
  const opened = !(await accountExists(publicKey));
  if (opened) await fundWithFriendbot(publicKey);
  const price = await readPrice(rpcServer, Keypair.fromPublicKey(publicKey)).catch(() => undefined);
  if (!price) return opened;
  const wanted = openingRent(price.settings) * openings;
  const most = FRIENDBOT_USABLE * MOST_FRIENDBOT_ACCOUNTS;
  // The RPC can be a ledger behind friendbot and not know a new account yet.
  const held = opened && price.available < FRIENDBOT_USABLE ? FRIENDBOT_USABLE : price.available;
  const missing = (wanted < most ? wanted : most) - held;
  if (missing <= 0n) return opened;
  const added = await Promise.allSettled(Array.from({ length: Number((missing + FRIENDBOT_USABLE - 1n) / FRIENDBOT_USABLE) }, async () => {
    const helper = Keypair.random();
    await fundWithFriendbot(helper.publicKey());
    await submitClassic(helper, [Operation.accountMerge({ destination: publicKey })]);
  }));
  const failed = added.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
  return true;
}

export async function createOrganization(o: CreateOrganizationOptions): Promise<OrgSetupState> {
  const log = o.progress ?? (() => {});
  const { admin, sender, officer } = o.keys;
  const state: OrgSetupState = { contractId: '', wasmSha256: wasmSha256Hex(o.wasm), setupTxs: {} };
  const save = () => o.checkpoint?.(state);
  log(`keys: admin ${admin.publicKey()}, sender ${sender.publicKey()}, officer ${officer.publicKey()} (no account)`);

  await fundForPrice(admin.publicKey(), ADMIN_OPENINGS);
  await fundForPrice(sender.publicKey(), SENDER_OPENINGS);
  log('friendbot funded admin and sender');

  const usdcToBuy = fromStroops(CONTRACT_USDC_TOPUP + ADMIN_USDC_MIN * 2n);
  const bought = await buyUsdc(admin, usdcToBuy);
  state.setupTxs.buyUsdc = bought.hash;
  save();
  log(`admin bought ${usdcToBuy} USDC on the DEX for at most ${bought.quote.sendMax} XLM (quote ${bought.quote.sourceAmount}): ${bought.hash}`);

  const dep = await Disburser.deploy({
    server: rpcServer,
    networkPassphrase: TESTNET.networkPassphrase,
    deployer: admin,
    wasm: o.wasm,
    admin: admin.publicKey(),
    xlm: XLM_SAC,
    usdc: USDC.sac,
    openingXlm: ACCOUNT_OPENING_STROOPS,
    firstTrancheCap: FIRST_TRANCHE_CAP,
  });
  state.contractId = dep.client.contractId;
  if (dep.uploadTx) state.setupTxs.uploadWasm = dep.uploadTx.hash;
  state.setupTxs.deploy = dep.deployTx.hash;
  save();
  log(
    `contract ${state.contractId} deployed (wasm ${state.wasmSha256.slice(0, 12)}…, ${dep.uploadTx ? 'uploaded' : 'already on the network'}): ${dep.deployTx.hash}`,
  );

  const reg = await dep.client.setOfficer(officer.rawPublicKey(), SCRIPTS_DAILY_CAP, true, { admin });
  state.setupTxs.setOfficer = reg.hash;
  save();
  log(`officer registered with daily cap ${SCRIPTS_DAILY_CAP}: ${reg.hash}`);
  return state;
}

/** The contract still answers with this admin, the USDC SAC and an active officer (false after a testnet reset). */
export async function organizationUsable(disburser: Disburser, admin: string, officerRaw: Uint8Array): Promise<boolean> {
  const cfg = await disburser.config().catch(async (error: unknown) => {
    // A reset is confirmed by an empty ledger lookup. Propagate any uncertain read.
    const { entries, latestLedger } = await disburser.server.getLedgerEntries(new Contract(disburser.contractId).getFootprint());
    if (Number.isSafeInteger(latestLedger) && latestLedger > 0 && entries.length === 0) return null;
    throw error;
  });
  if (!cfg || cfg.admin !== admin || cfg.usdc !== USDC.sac) return false;
  return (await disburser.officer(officerRaw))?.active === true;
}

/** Keep enough XLM and USDC in the contract and enough classic USDC with the admin. */
export async function topUpOrganization(admin: Keypair, contractId: string, progress?: Progress, minimumUsdc = CONTRACT_USDC_MIN): Promise<void> {
  const log = progress ?? (() => {});
  const xlm = await sacBalance(XLM_SAC, contractId);
  if (xlm < CONTRACT_XLM_MIN) {
    const tx = await sacTransfer(admin, XLM_SAC, contractId, CONTRACT_XLM_TOPUP);
    log(`moved ${fromStroops(CONTRACT_XLM_TOPUP)} XLM into the contract: ${tx.hash}`);
  }
  const usdc = await sacBalance(USDC.sac, contractId);
  const adminUsdc = toStroops((await usdcBalance(admin.publicKey())) ?? '0');
  const minimum = minimumUsdc > CONTRACT_USDC_MIN ? minimumUsdc : CONTRACT_USDC_MIN;
  const shortfall = minimum - usdc;
  const needForContract = shortfall <= 0n ? 0n : shortfall > CONTRACT_USDC_TOPUP ? shortfall : CONTRACT_USDC_TOPUP;
  if (adminUsdc < needForContract + ADMIN_USDC_MIN) {
    const buy = fromStroops(needForContract + ADMIN_USDC_MIN * 2n - adminUsdc);
    const bought = await buyUsdc(admin, buy);
    log(`admin bought ${buy} USDC on the DEX for at most ${bought.quote.sendMax} XLM: ${bought.hash}`);
  }
  if (needForContract > 0n) {
    const tx = await sacTransfer(admin, USDC.sac, contractId, needForContract);
    log(`moved ${fromStroops(needForContract)} USDC into the contract: ${tx.hash}`);
  }
}

export async function contractFloat(contractId: string): Promise<{ xlm: bigint; usdc: bigint }> {
  const [xlm, usdc] = await Promise.all([sacBalance(XLM_SAC, contractId), sacBalance(USDC.sac, contractId)]);
  return { xlm, usdc };
}

// ---------------------------------------------------------------------------
// Step-by-step setup for pages: each step can be retried on its own, and a step
// whose effect is already on the ledger is skipped, so "try again" resumes where
// the last attempt stopped instead of starting over.

export const SETUP_STEPS = ['fund-admin', 'fund-sender', 'buy-usdc', 'deploy', 'fund-xlm', 'fund-usdc', 'register-officer'] as const;
export type SetupStepId = (typeof SETUP_STEPS)[number];

/** Rough duration of each step on testnet, in seconds, for progress display. */
export const SETUP_STEP_SECONDS: Readonly<Record<SetupStepId, number>> = {
  'fund-admin': 3,
  'fund-sender': 3,
  'buy-usdc': 4,
  deploy: 12,
  'fund-xlm': 4,
  'fund-usdc': 4,
  'register-officer': 6,
};

/** Amounts a demo organisation starts with (decimal strings). */
export interface DemoFunding {
  contractXlm: string;
  contractUsdc: string;
  /** Classic USDC the admin keeps (the "today's path" comparison pays from it). */
  adminUsdc: string;
}

/** Enough for a few dozen openings, thirteen payments of 37.42 USDC and the comparison. On 25 Dec 2026 the 510 USDC cost 276 XLM. */
export const DEMO_FUNDING: DemoFunding = { contractXlm: '600', contractUsdc: '500', adminUsdc: '10' };

export interface SetupContext {
  keys: OrgKeys;
  /** Set once the `deploy` step has run. */
  contractId?: string;
  /** Loaded only by the `deploy` step. */
  loadWasm: () => Promise<Uint8Array>;
  funding?: DemoFunding;
}

export interface SetupStepResult {
  /** Transactions this step submitted, by name (empty when the step found its work done). */
  txs: Record<string, string>;
  contractId?: string;
  skipped: boolean;
}

/** First step not in `done`, or null when the setup is complete. */
export function nextSetupStep(done: readonly string[]): SetupStepId | null {
  return SETUP_STEPS.find((s) => !done.includes(s)) ?? null;
}

/** Seconds the remaining steps should take, roughly. */
export function remainingSetupSeconds(done: readonly string[]): number {
  return SETUP_STEPS.filter((s) => !done.includes(s)).reduce((sum, s) => sum + SETUP_STEP_SECONDS[s], 0);
}

async function fundOnce(publicKey: string, openings: bigint): Promise<SetupStepResult> {
  return { txs: {}, skipped: !(await fundForPrice(publicKey, openings)) };
}

function needContract(ctx: SetupContext): string {
  if (!ctx.contractId) throw new Error('the contract is not deployed yet');
  return ctx.contractId;
}

async function topUp(admin: Keypair, sac: string, contractId: string, target: bigint, name: string): Promise<SetupStepResult> {
  // In this order: a transfer from an earlier attempt that lands in between has used the number, and this one is refused.
  const source = await readAgain(() => rpcServer.getAccount(admin.publicKey()));
  const have = await sacBalance(sac, contractId);
  if (have >= target) return { txs: {}, skipped: true };
  const tx = await sacTransfer(admin, sac, contractId, target - have, source);
  return { txs: { [name]: tx.hash }, skipped: false };
}

export async function runSetupStep(step: SetupStepId, ctx: SetupContext): Promise<SetupStepResult> {
  const { admin, sender, officer } = ctx.keys;
  const funding = ctx.funding ?? DEMO_FUNDING;
  switch (step) {
    case 'fund-admin':
      return fundOnce(admin.publicKey(), ADMIN_OPENINGS);
    case 'fund-sender':
      return fundOnce(sender.publicKey(), SENDER_OPENINGS);
    case 'buy-usdc': {
      const bought = await buyUsdcUpTo(admin, toStroops(funding.contractUsdc) + toStroops(funding.adminUsdc));
      return bought ? { txs: { buyUsdc: bought.hash }, skipped: false } : { txs: {}, skipped: true };
    }
    case 'deploy': {
      if (ctx.contractId) return { txs: {}, contractId: ctx.contractId, skipped: true };
      const dep = await Disburser.deploy({
        server: rpcServer,
        networkPassphrase: TESTNET.networkPassphrase,
        deployer: admin,
        wasm: await ctx.loadWasm(),
        admin: admin.publicKey(),
        xlm: XLM_SAC,
        usdc: USDC.sac,
        openingXlm: ACCOUNT_OPENING_STROOPS,
        firstTrancheCap: FIRST_TRANCHE_CAP,
      });
      const txs: Record<string, string> = { deploy: dep.deployTx.hash };
      if (dep.uploadTx) txs.uploadWasm = dep.uploadTx.hash;
      return { txs, contractId: dep.client.contractId, skipped: false };
    }
    case 'fund-xlm':
      return topUp(admin, XLM_SAC, needContract(ctx), toStroops(funding.contractXlm), 'fundXlm');
    case 'fund-usdc':
      return topUp(admin, USDC.sac, needContract(ctx), toStroops(funding.contractUsdc), 'fundUsdc');
    case 'register-officer': {
      const client = disburserAt(needContract(ctx));
      const current = await client.officer(officer.rawPublicKey());
      if (current?.active) return { txs: {}, skipped: true };
      const reg = await client.setOfficer(officer.rawPublicKey(), OFFICER_DAILY_CAP, true, { admin, sender });
      return { txs: { setOfficer: reg.hash }, skipped: false };
    }
  }
}
