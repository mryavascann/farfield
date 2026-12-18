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
import type { Keypair } from '@stellar/stellar-sdk';
import { Disburser } from './disburser';
import { ACCOUNT_OPENING_STROOPS, TESTNET, USDC, XLM_SAC, fromStroops, toStroops } from './network';
import { buyUsdc, fundWithFriendbot, rpcServer, sacBalance, sacTransfer, usdcBalance } from './testnet';

/** First-tranche cap: 250 USDC. */
export const FIRST_TRANCHE_CAP = toStroops('250');
/** High enough that the officer's daily cap never limits the batch measurement. */
export const OFFICER_DAILY_CAP = 100_000;

/** Contract float kept topped up. */
const CONTRACT_XLM_MIN = toStroops('300');
const CONTRACT_XLM_TOPUP = toStroops('600');
const CONTRACT_USDC_MIN = toStroops('10');
const CONTRACT_USDC_TOPUP = toStroops('30');
/** Classic USDC the admin keeps for the "today's path" comparison. */
const ADMIN_USDC_MIN = toStroops('5');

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

export async function createOrganization(o: CreateOrganizationOptions): Promise<OrgSetupState> {
  const log = o.progress ?? (() => {});
  const { admin, sender, officer } = o.keys;
  const state: OrgSetupState = { contractId: '', wasmSha256: wasmSha256Hex(o.wasm), setupTxs: {} };
  const save = () => o.checkpoint?.(state);
  log(`keys: admin ${admin.publicKey()}, sender ${sender.publicKey()}, officer ${officer.publicKey()} (no account)`);

  await fundWithFriendbot(admin.publicKey());
  await fundWithFriendbot(sender.publicKey());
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

  const reg = await dep.client.setOfficer(officer.rawPublicKey(), OFFICER_DAILY_CAP, true, { admin });
  state.setupTxs.setOfficer = reg.hash;
  save();
  log(`officer registered with daily cap ${OFFICER_DAILY_CAP}: ${reg.hash}`);
  return state;
}

/** The contract still answers with this admin, the USDC SAC and an active officer (false after a testnet reset). */
export async function organizationUsable(disburser: Disburser, admin: string, officerRaw: Uint8Array): Promise<boolean> {
  try {
    const cfg = await disburser.config();
    const officer = await disburser.officer(officerRaw);
    return cfg.admin === admin && cfg.usdc === USDC.sac && officer?.active === true;
  } catch {
    return false;
  }
}

/** Keep enough XLM and USDC in the contract and enough classic USDC with the admin. */
export async function topUpOrganization(admin: Keypair, contractId: string, progress?: Progress): Promise<void> {
  const log = progress ?? (() => {});
  const xlm = await sacBalance(XLM_SAC, contractId);
  if (xlm < CONTRACT_XLM_MIN) {
    const tx = await sacTransfer(admin, XLM_SAC, contractId, CONTRACT_XLM_TOPUP);
    log(`moved ${fromStroops(CONTRACT_XLM_TOPUP)} XLM into the contract: ${tx.hash}`);
  }
  const usdc = await sacBalance(USDC.sac, contractId);
  const adminUsdc = toStroops((await usdcBalance(admin.publicKey())) ?? '0');
  const needForContract = usdc < CONTRACT_USDC_MIN ? CONTRACT_USDC_TOPUP : 0n;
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
