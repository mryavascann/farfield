/**
 * Demo organization on Stellar TESTNET, from nothing:
 *   admin, sender (separate fee-paying account) and officer keys; friendbot;
 *   USDC bought on the DEX (sendMax from Horizon's quote); contract deployed from
 *   artifacts/disburser.wasm with constructor arguments; XLM and USDC moved into the
 *   contract; the officer registered.
 *
 * State lives in .farfield/org.json (git-ignored). It is reused on the next run
 * unless `fresh` is set or the contract no longer answers (testnet reset).
 * Secret keys are written only to that file and never printed.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@stellar/stellar-sdk';
import type { Disburser } from '../../src/core/disburser';
import { explorerTxUrl, fromStroops } from '../../src/core/network';
import {
  contractFloat,
  createOrganization as createOnTestnet,
  disburserAt,
  organizationUsable,
  topUpOrganization,
  wasmSha256Hex,
} from '../../src/core/org-setup';

export { FIRST_TRANCHE_CAP, OFFICER_DAILY_CAP } from '../../src/core/org-setup';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const STATE_DIR = resolve(ROOT, '.farfield');
const STATE_FILE = resolve(STATE_DIR, 'org.json');
const WASM_FILE = resolve(ROOT, 'contracts', 'disburser', 'artifacts', 'disburser.wasm');
const WASM_SHA_FILE = WASM_FILE + '.sha256';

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
  const sha256 = wasmSha256Hex(wasm);
  const expected = readFileSync(WASM_SHA_FILE, 'utf8').trim().split(/\s+/)[0];
  if (expected !== sha256) throw new Error(`disburser.wasm sha256 ${sha256} does not match ${WASM_SHA_FILE} (${expected})`);
  return { wasm, sha256 };
}

function toOrganization(s: OrgState, reused: boolean): Organization {
  return {
    admin: Keypair.fromSecret(s.admin.secret),
    sender: Keypair.fromSecret(s.sender.secret),
    officer: Keypair.fromSecret(s.officer.secret),
    disburser: disburserAt(s.contractId),
    contractId: s.contractId,
    wasmSha256: s.wasmSha256,
    reused,
    setupTxs: s.setupTxs,
  };
}

function stillUsable(org: Organization): Promise<boolean> {
  return organizationUsable(org.disburser, org.admin.publicKey(), org.officer.rawPublicKey());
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
  await createOnTestnet({
    keys: { admin, sender, officer },
    wasm,
    progress: log,
    checkpoint: (s) => {
      state.contractId = s.contractId;
      state.setupTxs = { ...s.setupTxs };
      saveState(state);
    },
  });
  return toOrganization(state, false);
}

export async function ensureOrganization(opts: { fresh?: boolean; log?: Log } = {}): Promise<Organization> {
  const log = opts.log ?? ((m: string) => console.log(`[setup] ${m}`));
  let org: Organization | null = null;
  const saved = opts.fresh ? null : loadState();
  if (saved?.contractId) {
    const candidate = toOrganization(saved, true);
    if (await stillUsable(candidate)) {
      org = candidate;
      log(`reusing organization from .farfield/org.json: contract ${org.contractId}`);
    } else {
      log('saved organization no longer answers on testnet; creating a new one');
    }
  }
  org ??= await createOrganization(log);
  await topUpOrganization(org.admin, org.contractId, log);
  const { xlm, usdc } = await contractFloat(org.contractId);
  log(`contract holds ${fromStroops(xlm)} XLM and ${fromStroops(usdc)} USDC`);
  return org;
}

export function txLink(hash: string): string {
  return explorerTxUrl(hash);
}
