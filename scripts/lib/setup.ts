/**
 * Demo organization on Stellar TESTNET, from nothing:
 *   admin, sender (separate fee-paying account) and officer keys; friendbot;
 *   USDC bought on the DEX (sendMax from Horizon's quote); contract deployed from
 *   artifacts/disburser.wasm with constructor arguments; XLM and USDC moved into the
 *   contract; the officer registered.
 *
 * State lives in .airplane/org.json (git-ignored). It is reused on the next run
 * unless `fresh` is set or the contract no longer answers (testnet reset).
 * Secret keys are written only to that file and never printed.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@stellar/stellar-sdk';
import { Disburser } from '../../src/core/disburser';
import { ACCOUNT_OPENING_STROOPS, TESTNET, USDC, XLM_SAC, explorerTxUrl, fromStroops, toStroops } from '../../src/core/network';
import { buyUsdc, fundWithFriendbot, rpcServer, sacBalance, sacTransfer, usdcBalance } from '../../src/core/testnet';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const STATE_DIR = resolve(ROOT, '.airplane');
const STATE_FILE = resolve(STATE_DIR, 'org.json');
const WASM_FILE = resolve(ROOT, 'contracts', 'disburser', 'artifacts', 'disburser.wasm');
const WASM_SHA_FILE = WASM_FILE + '.sha256';

/** First-tranche cap: 250 USDC. */
export const FIRST_TRANCHE_CAP = toStroops('250');
/** High enough that the officer's daily cap never limits the batch measurement. */
export const OFFICER_DAILY_CAP = 100_000;

/** Contract float the scripts keep topped up. */
const CONTRACT_XLM_MIN = toStroops('300');
const CONTRACT_XLM_TOPUP = toStroops('600');
const CONTRACT_USDC_MIN = toStroops('10');
const CONTRACT_USDC_TOPUP = toStroops('30');
/** Classic USDC the admin keeps for the "today's path" comparison. */
const ADMIN_USDC_MIN = toStroops('5');

interface KeyRecord {
  publicKey: string;
  secret: string;
}

interface OrgState {
  network: 'testnet';
  createdAt: string;
  admin: KeyRecord;
  sender: KeyRecord;
  officer: KeyRecord;
  contractId: string;
  wasmSha256: string;
  setupTxs: Record<string, string>;
}

export interface Organization {
  admin: Keypair;
  sender: Keypair;
  officer: Keypair;
  disburser: Disburser;
  contractId: string;
  wasmSha256: string;
  reused: boolean;
  setupTxs: Record<string, string>;
}

export type Log = (msg: string) => void;

const keyRecord = (kp: Keypair): KeyRecord => ({ publicKey: kp.publicKey(), secret: kp.secret() });

function saveState(s: OrgState): void {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2) + '\n');
}

function loadState(): OrgState | null {
  if (!existsSync(STATE_FILE)) return null;
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8')) as OrgState;
  } catch {
    return null;
  }
}

export function loadWasm(): { wasm: Uint8Array; sha256: string } {
  const wasm = new Uint8Array(readFileSync(WASM_FILE));
  const sha256 = createHash('sha256').update(wasm).digest('hex');
  const expected = readFileSync(WASM_SHA_FILE, 'utf8').trim().split(/\s+/)[0];
  if (expected !== sha256) throw new Error(`disburser.wasm sha256 ${sha256} does not match ${WASM_SHA_FILE} (${expected})`);
  return { wasm, sha256 };
}

function toOrganization(s: OrgState, reused: boolean): Organization {
  return {
    admin: Keypair.fromSecret(s.admin.secret),
    sender: Keypair.fromSecret(s.sender.secret),
    officer: Keypair.fromSecret(s.officer.secret),
    disburser: new Disburser({ server: rpcServer, networkPassphrase: TESTNET.networkPassphrase, contractId: s.contractId }),
    contractId: s.contractId,
    wasmSha256: s.wasmSha256,
    reused,
    setupTxs: s.setupTxs,
  };
}

async function stillUsable(org: Organization): Promise<boolean> {
  try {
    const cfg = await org.disburser.config();
    const officer = await org.disburser.officer(org.officer.rawPublicKey());
    return cfg.admin === org.admin.publicKey() && cfg.usdc === USDC.sac && officer?.active === true;
  } catch {
    return false;
  }
}

async function createOrganization(log: Log): Promise<Organization> {
  const { wasm, sha256 } = loadWasm();
  const admin = Keypair.random();
  const sender = Keypair.random();
  const officer = Keypair.random();
  const state: OrgState = {
    network: 'testnet',
    createdAt: new Date().toISOString(),
    admin: keyRecord(admin),
    sender: keyRecord(sender),
    officer: keyRecord(officer),
    contractId: '',
    wasmSha256: sha256,
    setupTxs: {},
  };
  saveState(state);
  log(`keys: admin ${admin.publicKey()}, sender ${sender.publicKey()}, officer ${officer.publicKey()} (no account)`);

  await fundWithFriendbot(admin.publicKey());
  await fundWithFriendbot(sender.publicKey());
  log('friendbot funded admin and sender');

  const usdcToBuy = fromStroops(CONTRACT_USDC_TOPUP + ADMIN_USDC_MIN * 2n);
  const bought = await buyUsdc(admin, usdcToBuy);
  state.setupTxs.buyUsdc = bought.hash;
  log(`admin bought ${usdcToBuy} USDC on the DEX for at most ${bought.quote.sendMax} XLM (quote ${bought.quote.sourceAmount}): ${bought.hash}`);

  const dep = await Disburser.deploy({
    server: rpcServer,
    networkPassphrase: TESTNET.networkPassphrase,
    deployer: admin,
    wasm,
    admin: admin.publicKey(),
    xlm: XLM_SAC,
    usdc: USDC.sac,
    openingXlm: ACCOUNT_OPENING_STROOPS,
    firstTrancheCap: FIRST_TRANCHE_CAP,
  });
  state.contractId = dep.client.contractId;
  if (dep.uploadTx) state.setupTxs.uploadWasm = dep.uploadTx.hash;
  state.setupTxs.deploy = dep.deployTx.hash;
  saveState(state);
  log(
    `contract ${state.contractId} deployed (wasm ${sha256.slice(0, 12)}…, ${dep.uploadTx ? 'uploaded' : 'already on the network'}): ${dep.deployTx.hash}`,
  );

  const org = toOrganization(state, false);
  const reg = await org.disburser.setOfficer(officer.rawPublicKey(), OFFICER_DAILY_CAP, true, { admin });
  state.setupTxs.setOfficer = reg.hash;
  saveState(state);
  log(`officer registered with daily cap ${OFFICER_DAILY_CAP}: ${reg.hash}`);
  return org;
}

/** Keep enough XLM and USDC in the contract and enough classic USDC with the admin. */
async function topUp(org: Organization, log: Log): Promise<void> {
  const xlm = await sacBalance(XLM_SAC, org.contractId);
  if (xlm < CONTRACT_XLM_MIN) {
    const tx = await sacTransfer(org.admin, XLM_SAC, org.contractId, CONTRACT_XLM_TOPUP);
    log(`moved ${fromStroops(CONTRACT_XLM_TOPUP)} XLM into the contract: ${tx.hash}`);
  }
  const usdc = await sacBalance(USDC.sac, org.contractId);
  const adminUsdc = toStroops((await usdcBalance(org.admin.publicKey())) ?? '0');
  const needForContract = usdc < CONTRACT_USDC_MIN ? CONTRACT_USDC_TOPUP : 0n;
  if (adminUsdc < needForContract + ADMIN_USDC_MIN) {
    const buy = fromStroops(needForContract + ADMIN_USDC_MIN * 2n - adminUsdc);
    const bought = await buyUsdc(org.admin, buy);
    log(`admin bought ${buy} USDC on the DEX for at most ${bought.quote.sendMax} XLM: ${bought.hash}`);
  }
  if (needForContract > 0n) {
    const tx = await sacTransfer(org.admin, USDC.sac, org.contractId, needForContract);
    log(`moved ${fromStroops(needForContract)} USDC into the contract: ${tx.hash}`);
  }
}

export async function ensureOrganization(opts: { fresh?: boolean; log?: Log } = {}): Promise<Organization> {
  const log = opts.log ?? ((m: string) => console.log(`[setup] ${m}`));
  let org: Organization | null = null;
  const saved = opts.fresh ? null : loadState();
  if (saved?.contractId) {
    const candidate = toOrganization(saved, true);
    if (await stillUsable(candidate)) {
      org = candidate;
      log(`reusing organization from .airplane/org.json: contract ${org.contractId}`);
    } else {
      log('saved organization no longer answers on testnet; creating a new one');
    }
  }
  org ??= await createOrganization(log);
  await topUp(org, log);
  const [xlm, usdc] = await Promise.all([sacBalance(XLM_SAC, org.contractId), sacBalance(USDC.sac, org.contractId)]);
  log(`contract holds ${fromStroops(xlm)} XLM and ${fromStroops(usdc)} USDC`);
  return org;
}

export function txLink(hash: string): string {
  return explorerTxUrl(hash);
}
