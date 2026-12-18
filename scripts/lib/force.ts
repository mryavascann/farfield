/**
 * Put a transaction that the simulation rejects on the ledger anyway, so the network
 * itself records it as FAILED (rejection evidence with a public link).
 *
 * Simulation cannot give the footprint of a call that fails, so it is built by hand:
 *   - start from a "donor": the record_allow_nonroot simulation of a valid sibling call
 *     (same function, valid officer, valid amount) that touches a superset of the entries;
 *   - drop the donor's nonce keys and add one temporary nonce key per authorization entry
 *     actually sent;
 *   - add the contract entries the failing path reads that the donor did not touch
 *     (a bound claim, another officer, that officer's daily counter);
 *   - declare resources with a margin over the donor's and a resource fee above its own.
 * The admin's authorization entry is built by hand too (root call only, no sub-calls),
 * because the recording simulation stops at the error.
 * Testnet only. Secrets never leave memory.
 */
import {
  Account,
  Address,
  Keypair,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  authorizeEntry,
  rpc,
  xdr,
  type Transaction,
} from '@stellar/stellar-sdk';
import { CONTRACT_ERRORS, type Disburser } from '../../src/core/disburser';
import { readHostFailure, type HostFailure } from '../../src/core/host-errors';

const sym = (s: string) => xdr.ScVal.scvSymbol(s);

export function contractDataKey(contractId: string, key: xdr.ScVal, durability: 'persistent' | 'temporary'): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(contractId).toScAddress(),
      key,
      durability: durability === 'persistent' ? xdr.ContractDataDurability.persistent : xdr.ContractDataDurability.temporary,
    }),
  );
}

/** `Key::Claim(id)` of contracts/disburser/src/types.rs (persistent). */
export const claimKey = (contractId: string, claimId: Uint8Array) =>
  contractDataKey(contractId, xdr.ScVal.scvVec([sym('Claim'), xdr.ScVal.scvBytes(claimId)]), 'persistent');

/** `Key::Officer(pk)` (persistent). */
export const officerKey = (contractId: string, officer: Uint8Array) =>
  contractDataKey(contractId, xdr.ScVal.scvVec([sym('Officer'), xdr.ScVal.scvBytes(officer)]), 'persistent');

function credentialsOf(e: xdr.SorobanAuthorizationEntry): xdr.SorobanAddressCredentials {
  const c = e.credentials;
  if (c.type === 'sorobanCredentialsAddress') return c.address;
  if (c.type === 'sorobanCredentialsAddressV2') return c.addressV2;
  if (c.type === 'sorobanCredentialsAddressWithDelegates') return c.addressWithDelegates.addressCredentials;
  throw new Error(`no address credentials in ${c.type}`);
}

/** The temporary ledger entry the host writes to consume an entry's nonce. */
export function nonceKey(e: xdr.SorobanAuthorizationEntry): xdr.LedgerKey {
  const c = credentialsOf(e);
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: c.address,
      key: xdr.ScVal.scvLedgerKeyNonce(new xdr.ScNonceKey({ nonce: c.nonce })),
      durability: xdr.ContractDataDurability.temporary,
    }),
  );
}

const isNonceKey = (k: xdr.LedgerKey) => k.type === 'contractData' && k.contractData.key.type === 'scvLedgerKeyNonce';

function randomI64(): bigint {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return new DataView(b.buffer).getBigInt64(0, false);
}

/** Unsigned root-only authorization entry for `signer` over `contract.fn(args)`. */
export function rootEntry(contractId: string, fn: string, args: xdr.ScVal[], signer: string): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(signer).toScAddress(),
        nonce: randomI64(),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contractId).toScAddress(), functionName: fn, args }),
      ),
      subInvocations: [],
    }),
  });
}

function buildTx(
  d: Disburser,
  source: Account,
  fn: string,
  args: xdr.ScVal[],
  auth: xdr.SorobanAuthorizationEntry[],
  data?: xdr.SorobanTransactionData,
  fee = '100',
): Transaction {
  const b = new TransactionBuilder(new Account(source.accountId(), source.sequenceNumber()), { fee, networkPassphrase: d.networkPassphrase })
    .setTimeout(120)
    .addOperation(Operation.invokeContractFunction({ contract: d.contractId, function: fn, args, auth }));
  if (data) b.setSorobanData(data);
  return b.build();
}

/** Footprint donor: the recording simulation of a valid sibling call. */
export async function donorData(d: Disburser, fn: string, args: xdr.ScVal[], sender: string): Promise<xdr.SorobanTransactionData> {
  const source = await d.server.getAccount(sender);
  const sim = await d.server.simulateTransaction(buildTx(d, source, fn, args, []), undefined, 'record_allow_nonroot');
  if (rpc.Api.isSimulationError(sim)) throw new Error(`donor simulation of ${fn} failed: ${sim.error.split('\n')[0]}`);
  return (sim as rpc.Api.SimulateTransactionSuccessResponse).transactionData.build();
}

export interface ForcedCall {
  fn: string;
  args: xdr.ScVal[];
  /** Who signs the root entry (the admin, or an impostor). */
  caller: Keypair;
  /** Fee payer and transaction source. */
  sender: Keypair;
  /** Pre-signed entries of other parties (recipients' `trust`). */
  extraAuth?: xdr.SorobanAuthorizationEntry[];
  donor: xdr.SorobanTransactionData;
  /** Contract entries the failing path reads that the donor did not touch. */
  addKeys?: xdr.LedgerKey[];
}

export interface SimulationVerdict {
  rejected: boolean;
  failure: HostFailure;
  /** First line of the simulation error. */
  error?: string;
}

export interface ForcedResult {
  hash: string;
  status: 'FAILED' | 'SUCCESS' | 'NOT_SUBMITTED';
  failure: HostFailure;
  feeCharged?: string;
  /** sendTransaction error, when the network refused it before the ledger. */
  sendError?: string;
}

async function signedAuth(d: Disburser, c: ForcedCall): Promise<xdr.SorobanAuthorizationEntry[]> {
  const latest = (await d.server.getLatestLedger()).sequence;
  const root = await authorizeEntry(
    rootEntry(d.contractId, c.fn, c.args, c.caller.publicKey()),
    c.caller,
    latest + 100,
    d.networkPassphrase,
  );
  return [root, ...(c.extraAuth ?? [])];
}

/** What the enforcing simulation says about exactly the authorization that will be sent. */
export async function simulateForced(d: Disburser, c: ForcedCall, auth?: xdr.SorobanAuthorizationEntry[]): Promise<SimulationVerdict> {
  const entries = auth ?? (await signedAuth(d, c));
  const source = await d.server.getAccount(c.sender.publicKey());
  const sim = await d.server.simulateTransaction(buildTx(d, source, c.fn, c.args, entries), undefined, 'enforce');
  if (!rpc.Api.isSimulationError(sim)) return { rejected: false, failure: { errors: [], messages: [] } };
  const failure = readHostFailure(sim.events ?? []);
  const errorLine = sim.error.split('\n').find((l) => l.trim()) ?? sim.error;
  // The error string carries the outermost error even when there are no events.
  const m = /Error\([A-Za-z]+, [#A-Za-z0-9]+\)/.exec(sim.error);
  if (m && !failure.errors.includes(m[0])) failure.errors.push(m[0]);
  if (!failure.contractError) {
    const cm = /Error\(Contract, #(\d+)\)/.exec(sim.error);
    if (cm) failure.contractError = CONTRACT_ERRORS[Number(cm[1])];
  }
  for (const msg of ['nonce already exists', 'signature has expired', 'Unauthorized function call for address', 'failed ED25519 verification']) {
    if (sim.error.includes(msg) && !failure.messages.some((x) => x.includes(msg))) failure.messages.push(msg);
  }
  return { rejected: true, failure, error: errorLine.trim().slice(0, 200) };
}

function dedupe(keys: xdr.LedgerKey[]): xdr.LedgerKey[] {
  const seen = new Set<string>();
  return keys.filter((k) => {
    const id = k.toXdr('base64');
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Simulate (expecting a rejection), then submit with a hand-built footprint and wait. */
export async function forceSubmit(d: Disburser, c: ForcedCall): Promise<{ simulation: SimulationVerdict; chain: ForcedResult }> {
  const auth = await signedAuth(d, c);
  const simulation = await simulateForced(d, c, auth);

  const fp = c.donor.resources.footprint;
  const add = [...auth.map(nonceKey), ...(c.addKeys ?? [])];
  const addIds = new Set(add.map((k) => k.toXdr('base64')));
  const readWrite = dedupe([...fp.readWrite.filter((k) => !isNonceKey(k)), ...add]);
  const readOnly = dedupe(fp.readOnly.filter((k) => !isNonceKey(k) && !addIds.has(k.toXdr('base64'))));
  const r = c.donor.resources;
  const resourceFee = (c.donor.resourceFee * 13n) / 10n + 200_000n;
  const data = new SorobanDataBuilder(c.donor)
    .setFootprint(readOnly, readWrite)
    .setResources(r.instructions + 2_000_000, r.diskReadBytes + 4_000, r.writeBytes + 1_000)
    .setResourceFee(resourceFee)
    .build();

  const source = await d.server.getAccount(c.sender.publicKey());
  const tx = buildTx(d, source, c.fn, c.args, auth, data, (resourceFee + 10_000n).toString());
  tx.sign(c.sender);
  const sent = await d.server.sendTransaction(tx);
  if (sent.status !== 'PENDING') {
    return {
      simulation,
      chain: { hash: sent.hash, status: 'NOT_SUBMITTED', failure: { errors: [], messages: [] }, sendError: `${sent.status} ${sent.errorResult?.toXdr('base64') ?? ''}` },
    };
  }
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    await sleep(1500);
    const got = await d.server.getTransaction(sent.hash);
    if (got.status === rpc.Api.GetTransactionStatus.NOT_FOUND) continue;
    const diag = got.diagnosticEventsXdr ?? [];
    return {
      simulation,
      chain: {
        hash: sent.hash,
        status: got.status === rpc.Api.GetTransactionStatus.SUCCESS ? 'SUCCESS' : 'FAILED',
        failure: readHostFailure(diag),
        feeCharged: String(got.resultXdr.feeCharged),
      },
    };
  }
  throw new Error(`forced transaction ${sent.hash} not found after 90 s`);
}
