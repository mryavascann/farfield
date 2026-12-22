/**
 * Typed client for the Farfield disburser contract.
 *
 * Browser-safe: uses only the SDK's RPC client (fetch-based); no Node modules.
 *
 * Every admin call is built the same way, because the recipient's offline
 * authorization is required in a nested call (`USDC_SAC.trust`), not at the root:
 *   1. simulate in `record_allow_nonroot` mode with no auth to obtain the admin's entry;
 *   2. sign that entry, add the recipients' pre-signed entries, simulate in `enforce` mode;
 *   3. build with the simulated resources, sign the envelope with the sender, submit.
 * The sender pays the fees and may be a different account from the admin, who then
 * signs only its authorization entry.
 */
import {
  Account,
  Address,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  authorizeEntry,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
  type FeeBumpTransaction,
  type Transaction,
} from '@stellar/stellar-sdk';
import { contractEventsBytes, type TxMetrics } from './limits';
import { resourceFeeWithRoom, signForFee, signWithRoom } from './rent';
import { submitAndWait, type SubmitResult } from './submit';

/** Error codes of `contracts/disburser/src/types.rs`. */
export const CONTRACT_ERRORS: Readonly<Record<number, string>> = {
  1: 'ClaimAlreadyBound',
  2: 'ClaimNotFound',
  3: 'ClaimUnbound',
  4: 'WrongTranche',
  5: 'UnknownOfficer',
  6: 'OfficerInactive',
  7: 'OfficerDailyCapExceeded',
  8: 'FirstTrancheCapExceeded',
  9: 'InvalidAmount',
  10: 'EmptyBatch',
  11: 'InvalidToken',
};

/** Contract error code in a host error message such as `Error(Contract, #4)`. */
export function contractErrorCode(message: string): number | undefined {
  const m = /Error\(Contract, #(\d+)\)/.exec(message);
  return m ? Number(m[1]) : undefined;
}

export function contractErrorName(message: string): string | undefined {
  const code = contractErrorCode(message);
  if (code === undefined) return undefined;
  return CONTRACT_ERRORS[code] ?? `ContractError#${code}`;
}

/** Account used as the source of read-only simulations; it never has to exist. */
const READ_SOURCE = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

export interface Opening {
  claimId: Uint8Array;
  /** Recipient G... address (the account does not exist yet). */
  recipient: string;
  /** Officer's raw Ed25519 public key (32 bytes). */
  officer: Uint8Array;
  /** Officer's Ed25519 signature over `attestation_payload(claim_id, recipient)`. */
  attestation: Uint8Array;
  /** USDC in stroops. */
  amount: bigint;
}

export interface Tranche {
  claimId: Uint8Array;
  tranche: number;
  amount: bigint;
}

export interface Claim {
  recipient: string;
  officer: Uint8Array;
  tranchesPaid: number;
  totalPaid: bigint;
  bound: boolean;
}

export interface Officer {
  dailyCap: number;
  active: boolean;
}

export interface Stats {
  accountsOpened: number;
  totalPaid: bigint;
}

export interface Config {
  admin: string;
  xlm: string;
  usdc: string;
  openingXlm: bigint;
  firstTrancheCap: bigint;
}

function checkLength(name: string, b: Uint8Array, len: number): void {
  if (b.length !== len) throw new Error(`${name} must be ${len} bytes, got ${b.length}`);
}

function checkPositive(name: string, v: bigint): void {
  if (v <= 0n) throw new Error(`${name} must be positive`);
}

const entry = (key: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val });
const i128 = (v: bigint) => nativeToScVal(v, { type: 'i128' });

/** `Opening` as the contract's struct: a map with field names in sorted order. */
export function openingToScVal(o: Opening): xdr.ScVal {
  checkLength('claimId', o.claimId, 32);
  checkLength('officer', o.officer, 32);
  checkLength('attestation', o.attestation, 64);
  checkPositive('amount', o.amount);
  if (!StrKey.isValidEd25519PublicKey(o.recipient)) throw new Error(`recipient must be a G... address: ${o.recipient}`);
  return xdr.ScVal.scvMap([
    entry('amount', i128(o.amount)),
    entry('attestation', xdr.ScVal.scvBytes(o.attestation)),
    entry('claim_id', xdr.ScVal.scvBytes(o.claimId)),
    entry('officer', xdr.ScVal.scvBytes(o.officer)),
    entry('recipient', Address.fromString(o.recipient).toScVal()),
  ]);
}

export function trancheToScVal(t: Tranche): xdr.ScVal {
  checkLength('claimId', t.claimId, 32);
  checkPositive('amount', t.amount);
  if (!Number.isInteger(t.tranche) || t.tranche < 1 || t.tranche > 0xffffffff) throw new Error('tranche must be a u32 >= 1');
  return xdr.ScVal.scvMap([
    entry('amount', i128(t.amount)),
    entry('claim_id', xdr.ScVal.scvBytes(t.claimId)),
    entry('tranche', xdr.ScVal.scvU32(t.tranche)),
  ]);
}

const asBytes = (v: unknown) => new Uint8Array(v as Uint8Array);
const asBig = (v: unknown) => BigInt(v as bigint);

function native(v: xdr.ScVal): Record<string, unknown> | null {
  if (v.type === 'scvVoid') return null;
  return scValToNative(v) as Record<string, unknown>;
}

export function decodeClaim(v: xdr.ScVal): Claim | null {
  const n = native(v);
  if (!n) return null;
  return {
    recipient: String(n.recipient),
    officer: asBytes(n.officer),
    tranchesPaid: Number(n.tranches_paid),
    totalPaid: asBig(n.total_paid),
    bound: Boolean(n.bound),
  };
}

export function decodeOfficer(v: xdr.ScVal): Officer | null {
  const n = native(v);
  if (!n) return null;
  return { dailyCap: Number(n.daily_cap), active: Boolean(n.active) };
}

export function decodeStats(v: xdr.ScVal): Stats {
  const n = native(v)!;
  return { accountsOpened: Number(n.accounts_opened), totalPaid: asBig(n.total_paid) };
}

export function decodeConfig(v: xdr.ScVal): Config {
  const n = native(v)!;
  return {
    admin: String(n.admin),
    xlm: String(n.xlm),
    usdc: String(n.usdc),
    openingXlm: asBig(n.opening_xlm),
    firstTrancheCap: asBig(n.first_tranche_cap),
  };
}

/** Address in an authorization entry's credentials; null for source-account credentials. */
export function authEntryAddress(e: xdr.SorobanAuthorizationEntry): string | null {
  const c = e.credentials;
  switch (c.type) {
    case 'sorobanCredentialsAddress':
      return Address.fromScAddress(c.address.address).toString();
    case 'sorobanCredentialsAddressV2':
      return Address.fromScAddress(c.addressV2.address).toString();
    case 'sorobanCredentialsAddressWithDelegates':
      return Address.fromScAddress(c.addressWithDelegates.addressCredentials.address).toString();
    default:
      return null;
  }
}

/** Simulation rejected the call; `contractError` names the contract error when there is one. */
export class SimulationFailed extends Error {
  readonly contractError: string | undefined;
  constructor(
    readonly stage: 'record' | 'enforce' | 'read',
    readonly detail: string,
  ) {
    const name = contractErrorName(detail);
    super(`${stage} simulation failed: ${name ?? firstLine(detail)}`);
    this.name = 'SimulationFailed';
    this.contractError = name;
  }
}

function firstLine(s: string): string {
  return s.split('\n').find((l) => l.trim().length > 0)?.trim().slice(0, 300) ?? s.slice(0, 300);
}

export interface Signers {
  /** Organization admin: signs only its authorization entry (unless it is also the sender). */
  admin: Keypair;
  /** Account that submits and pays fees. Defaults to the admin. */
  sender?: Keypair;
}

export interface PreparedCall {
  fn: string;
  /** Signed by the sender, ready to submit. */
  tx: Transaction | FeeBumpTransaction;
  /** Latest close time the network accepts it in, in Unix seconds. */
  maxTime: number;
  metrics: TxMetrics;
  events: xdr.DiagnosticEvent[];
  /** Addresses that authorize this transaction (source-account auth shown as `source:<G...>`). */
  authorizers: string[];
}

export interface CallResult extends SubmitResult {
  prepared: PreparedCall;
}

export interface DeployParams {
  server: rpc.Server;
  networkPassphrase: string;
  deployer: Keypair;
  wasm: Uint8Array;
  admin: string;
  xlm: string;
  usdc: string;
  openingXlm: bigint;
  firstTrancheCap: bigint;
}

export interface DeployResult {
  client: Disburser;
  wasmHash: string;
  uploadTx: SubmitResult | null;
  deployTx: SubmitResult;
}

const NON_DISK_KEYS = new Set(['contractData', 'contractCode']);

const READ_ATTEMPTS = 3;
const READ_RETRY_DELAY_MS = 800;

/** A readable message for anything thrown, including the plain objects RPC clients throw. */
export function describeError(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

export class Disburser {
  readonly server: rpc.Server;
  readonly networkPassphrase: string;
  readonly contractId: string;
  /** Inclusion fee in stroops, on top of the resource fee. */
  inclusionFee = 100_000n;
  /** Admin signature lifetime in ledgers after the simulated ledger. */
  adminAuthLedgers = 100;

  constructor(opts: { server: rpc.Server; networkPassphrase: string; contractId: string }) {
    this.server = opts.server;
    this.networkPassphrase = opts.networkPassphrase;
    this.contractId = opts.contractId;
  }

  /** Upload the wasm (skipped when the network already has it) and create an instance with constructor arguments. */
  static async deploy(p: DeployParams): Promise<DeployResult> {
    const wasmHash = hash(p.wasm);
    const codeKey = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: wasmHash }));
    const existing = await p.server.getLedgerEntries(codeKey);
    const prepareSignSubmit = async (op: xdr.Operation) => {
      const source = await p.server.getAccount(p.deployer.publicKey());
      const tx = new TransactionBuilder(source, { fee: '1000', networkPassphrase: p.networkPassphrase })
        .setTimeout(120)
        .addOperation(op)
        .build();
      return submitAndWait(p.server, await signWithRoom(p.server, tx, p.deployer));
    };
    const uploadTx = existing.entries.length > 0 ? null : await prepareSignSubmit(Operation.uploadContractWasm({ wasm: p.wasm }));

    const salt = new Uint8Array(32);
    globalThis.crypto.getRandomValues(salt);
    const deployTx = await prepareSignSubmit(
      Operation.createCustomContract({
        address: Address.fromString(p.deployer.publicKey()),
        wasmHash,
        salt,
        constructorArgs: [
          Address.fromString(p.admin).toScVal(),
          Address.fromString(p.xlm).toScVal(),
          Address.fromString(p.usdc).toScVal(),
          i128(p.openingXlm),
          i128(p.firstTrancheCap),
        ],
      }),
    );
    if (!deployTx.returnValue) throw new Error('deploy returned no contract address');
    const contractId = Address.fromScVal(deployTx.returnValue).toString();
    return {
      client: new Disburser({ server: p.server, networkPassphrase: p.networkPassphrase, contractId }),
      wasmHash: toHex(wasmHash),
      uploadTx,
      deployTx,
    };
  }

  // ---------- reads (simulation only, no signatures, no fees) ----------

  async read(fn: string, args: xdr.ScVal[] = []): Promise<xdr.ScVal> {
    const tx = new TransactionBuilder(new Account(READ_SOURCE, '0'), { fee: '100', networkPassphrase: this.networkPassphrase })
      .setTimeout(0)
      .addOperation(Operation.invokeContractFunction({ contract: this.contractId, function: fn, args }))
      .build();
    const sim = await this.simulateWithRetry(tx);
    if (rpc.Api.isSimulationError(sim)) throw new SimulationFailed('read', sim.error);
    const retval = (sim as rpc.Api.SimulateTransactionSuccessResponse).result?.retval;
    if (!retval) throw new Error(`${fn} returned no value`);
    return retval;
  }

  /**
   * Reads are idempotent, so a transport or RPC hiccup is retried a few times.
   * A simulation that the contract itself rejects is returned, not retried.
   */
  private async simulateWithRetry(tx: Parameters<rpc.Server['simulateTransaction']>[0]): Promise<rpc.Api.SimulateTransactionResponse> {
    let lastError: unknown;
    for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
      try {
        return await this.server.simulateTransaction(tx);
      } catch (e) {
        lastError = e;
        await new Promise((resolve) => setTimeout(resolve, READ_RETRY_DELAY_MS * (attempt + 1)));
      }
    }
    throw new Error(`contract read failed after ${READ_ATTEMPTS} attempts: ${describeError(lastError)}`);
  }

  async claim(claimId: Uint8Array): Promise<Claim | null> {
    checkLength('claimId', claimId, 32);
    return decodeClaim(await this.read('claim', [xdr.ScVal.scvBytes(claimId)]));
  }

  async officer(officer: Uint8Array): Promise<Officer | null> {
    checkLength('officer', officer, 32);
    return decodeOfficer(await this.read('officer', [xdr.ScVal.scvBytes(officer)]));
  }

  async config(): Promise<Config> {
    return decodeConfig(await this.read('config'));
  }

  async stats(): Promise<Stats> {
    return decodeStats(await this.read('stats'));
  }

  /** The exact bytes an officer signs for this claim and recipient. */
  async attestationPayload(claimId: Uint8Array, recipient: string): Promise<Uint8Array> {
    checkLength('claimId', claimId, 32);
    const v = await this.read('attestation_payload', [xdr.ScVal.scvBytes(claimId), Address.fromString(recipient).toScVal()]);
    return asBytes(scValToNative(v));
  }

  // ---------- admin calls ----------

  /**
   * Build, simulate (two steps) and sign an admin call without submitting it.
   * `extraAuth` are pre-signed entries of other parties (recipients' `trust`).
   */
  async prepareAdminCall(
    fn: string,
    args: xdr.ScVal[],
    signers: Signers,
    extraAuth: readonly xdr.SorobanAuthorizationEntry[] = [],
  ): Promise<PreparedCall> {
    const sender = signers.sender ?? signers.admin;
    const admin = signers.admin.publicKey();
    const loaded = await this.server.getAccount(sender.publicKey());
    if (loaded.accountId() !== sender.publicKey()) throw new Error('Unexpected source account for admin authorization');
    const seq = loaded.sequenceNumber();
    // TransactionBuilder bumps the sequence on build(), so each build starts from a fresh copy.
    const build = (auth: xdr.SorobanAuthorizationEntry[], data?: xdr.SorobanTransactionData, fee = '100'): Transaction => {
      const b = new TransactionBuilder(new Account(loaded.accountId(), seq), { fee, networkPassphrase: this.networkPassphrase })
        .setTimeout(120)
        .addOperation(Operation.invokeContractFunction({ contract: this.contractId, function: fn, args, auth }));
      if (data) b.setSorobanData(data);
      return b.build();
    };

    const recorded = await this.server.simulateTransaction(build([]), undefined, 'record_allow_nonroot');
    if (rpc.Api.isSimulationError(recorded)) throw new SimulationFailed('record', recorded.error);
    const supplied = new Set(extraAuth.map(authEntryAddress));
    const expiration = recorded.latestLedger + this.adminAuthLedgers;
    // require_auth() covers the entire root call. The contract authorizes its own
    // transfers and the recipients authorize trust separately, never under admin.
    const expected = new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({ contractAddress: Address.fromString(this.contractId).toScAddress(), functionName: fn, args }),
      ),
      subInvocations: [],
    }).toXdr('base64');
    const sourceAdmin = sender.publicKey() === admin;
    let own: xdr.SorobanAuthorizationEntry | undefined;
    for (const e of (recorded as rpc.Api.SimulateTransactionSuccessResponse).result?.auth ?? []) {
      const who = authEntryAddress(e);
      if (who !== null && who !== admin && supplied.has(who)) continue;
      const credentials = e.credentials.type;
      const matches = sourceAdmin ? credentials === 'sorobanCredentialsSourceAccount'
        : who === admin && (credentials === 'sorobanCredentialsAddressV2' || credentials === 'sorobanCredentialsAddress');
      if (own || !matches || e.rootInvocation.toXdr('base64') !== expected) {
        throw new Error(`Unexpected admin authorization for ${fn}`);
      }
      own = e;
    }

    if (!own) throw new Error(`Missing admin authorization for ${fn}`);
    const signed = sourceAdmin ? own : await authorizeEntry(own, signers.admin, expiration, this.networkPassphrase);
    const auth = [signed, ...extraAuth];
    const enforced = await this.server.simulateTransaction(build(auth), undefined, 'enforce');
    if (rpc.Api.isSimulationError(enforced)) throw new SimulationFailed('enforce', enforced.error);
    if (rpc.Api.isSimulationRestore(enforced)) throw new SimulationFailed('enforce', 'ledger entries must be restored first');
    const ok = enforced as rpc.Api.SimulateTransactionSuccessResponse;

    const simulatedFee = BigInt(ok.minResourceFee);
    const data = ok.transactionData.build();
    let maxTime = 0;
    const tx = signForFee((resourceFee) => {
      // The builder adds the resource fee to the inclusion fee.
      const call = build(auth, ok.transactionData.setResourceFee(resourceFee).build(), this.inclusionFee.toString());
      maxTime = Number(call.timeBounds?.maxTime);
      return call;
    }, await resourceFeeWithRoom(this.server, simulatedFee, this.inclusionFee, sender), this.inclusionFee, sender, this.networkPassphrase);

    const fp = data.resources.footprint;
    const all = [...fp.readOnly, ...fp.readWrite];
    const retBytes = ok.result?.retval ? ok.result.retval.toXdr().length : 0;
    const metrics: TxMetrics = {
      instructions: data.resources.instructions,
      readOnlyEntries: fp.readOnly.length,
      readWriteEntries: fp.readWrite.length,
      diskReadEntries: all.filter((k) => !NON_DISK_KEYS.has(k.type)).length,
      diskReadBytes: data.resources.diskReadBytes,
      writeBytes: data.resources.writeBytes,
      txSizeBytes: tx.toEnvelope().toXdr().length,
      contractEventsBytes: contractEventsBytes(ok.events) + retBytes,
      resourceFee: simulatedFee,
    };
    const authorizers = auth.map((e) => authEntryAddress(e) ?? `source:${sender.publicKey()}`);
    return { fn, tx, maxTime, metrics, events: ok.events, authorizers };
  }

  async submit(prepared: PreparedCall): Promise<CallResult> {
    const res = await submitAndWait(this.server, prepared.tx);
    return { ...res, prepared };
  }

  async adminCall(
    fn: string,
    args: xdr.ScVal[],
    signers: Signers,
    extraAuth: readonly xdr.SorobanAuthorizationEntry[] = [],
  ): Promise<CallResult> {
    return this.submit(await this.prepareAdminCall(fn, args, signers, extraAuth));
  }

  prepareOpenAndPay(
    items: readonly Opening[],
    recipientAuth: readonly xdr.SorobanAuthorizationEntry[],
    signers: Signers,
  ): Promise<PreparedCall> {
    const signed = new Set(recipientAuth.map(authEntryAddress));
    for (const it of items) {
      if (!signed.has(it.recipient)) throw new Error(`no trust authorization supplied for ${it.recipient}`);
    }
    return this.prepareAdminCall('open_and_pay', [xdr.ScVal.scvVec(items.map(openingToScVal))], signers, recipientAuth);
  }

  async openAndPay(
    items: readonly Opening[],
    recipientAuth: readonly xdr.SorobanAuthorizationEntry[],
    signers: Signers,
  ): Promise<CallResult> {
    return this.submit(await this.prepareOpenAndPay(items, recipientAuth, signers));
  }

  payTranche(items: readonly Tranche[], signers: Signers): Promise<CallResult> {
    return this.adminCall('pay_tranche', [xdr.ScVal.scvVec(items.map(trancheToScVal))], signers);
  }

  setOfficer(officer: Uint8Array, dailyCap: number, active: boolean, signers: Signers): Promise<CallResult> {
    checkLength('officer', officer, 32);
    return this.adminCall('set_officer', [xdr.ScVal.scvBytes(officer), xdr.ScVal.scvU32(dailyCap), xdr.ScVal.scvBool(active)], signers);
  }

  unbind(claimId: Uint8Array, signers: Signers): Promise<CallResult> {
    checkLength('claimId', claimId, 32);
    return this.adminCall('unbind', [xdr.ScVal.scvBytes(claimId)], signers);
  }

  withdraw(token: string, to: string, amount: bigint, signers: Signers): Promise<CallResult> {
    checkPositive('amount', amount);
    return this.adminCall('withdraw', [Address.fromString(token).toScVal(), Address.fromString(to).toScVal(), i128(amount)], signers);
  }
}

function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
