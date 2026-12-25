/**
 * Canned Horizon, RPC and friendbot answers for one demo organisation: a small ledger that takes its contract,
 * opens accounts, pays them and refuses a plain payment to an address that is not open. Nothing here reaches the network.
 */
import {
  Address, FeeBumpTransaction, SorobanDataBuilder, StrKey, TransactionBuilder, nativeToScVal, scValToNative, xdr, type Transaction,
} from '@stellar/stellar-sdk';
import { ACCOUNT_OPENING_STROOPS, TESTNET, USDC, XLM_SAC, fromStroops, toStroops } from '../../src/core/network';
import { buildTrustAuthEntry } from '../../src/core/trust-auth';
import type { PageRequest, Reply } from './chrome';

export const LEDGER = 1_000_000;
/** When the ledger that takes the transactions closed. */
export const CLOSED_AT = '2026-12-22T09:01:00Z';

const i128 = (value: bigint) => nativeToScVal(value, { type: 'i128' });
const struct = (fields: Record<string, xdr.ScVal>) => xdr.ScVal.scvMap(
  Object.entries(fields).map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })));
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
/** The shortest valid value of a type whose every field may be zero: headers and results nobody looks into. */
const zeros = (bytes: number) => Buffer.alloc(bytes).toString('base64');
const HEADER = zeros(324), CLOSE_META = zeros(412), RESULT = zeros(20), RESULT_META = zeros(8);
const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
const DEPLOYED = xdr.TransactionMeta.v3(new xdr.TransactionMetaV3({
  ext: xdr.ExtensionPoint.v0(), txChangesBefore: [], operations: [], txChangesAfter: [],
  sorobanMeta: new xdr.SorobanTransactionMeta({ ext: xdr.SorobanTransactionMetaExt.v0(), events: [], returnValue: Address.fromString(CONTRACT).toScVal(), diagnosticEvents: [] }),
})).toXdr('base64');
const WRITES = ['open_and_pay', 'pay_tranche', 'set_officer'];

interface Claim { recipient: string; officer: Uint8Array; tranches: number; total: bigint }
interface Payment { to: string; amount: bigint; opening: boolean }
type Effect = Record<string, string>;

const NO_DESTINATION = xdr.TransactionResult.fromXdr(Buffer.from(
  `${'00'.repeat(8)}ffffffff000000010000000000000001fffffffb00000000`, 'hex')).toXdr('base64');

const usdc = { asset_type: 'credit_alphanum4', asset_code: USDC.code, asset_issuer: USDC.issuer };

/** The contract function a transaction runs, or undefined for anything else. */
function hostFunction(tx: Transaction | FeeBumpTransaction): xdr.HostFunction | undefined {
  const operation = (tx instanceof FeeBumpTransaction ? tx.innerTransaction : tx).operations[0];
  return operation?.type === 'invokeHostFunction' ? operation.func : undefined;
}

function settings(key: xdr.LedgerKey): xdr.LedgerEntryData | undefined {
  if (key.type === 'account') {
    return xdr.LedgerEntryData.account(new xdr.AccountEntry({
      accountId: key.account.accountId, balance: 100_000_000_000n, seqNum: 1n, numSubEntries: 1, inflationDest: null, flags: 0,
      homeDomain: '', thresholds: Buffer.from([1, 0, 0, 0]), signers: [], ext: xdr.AccountEntryExt.v0(),
    }));
  }
  if (key.type !== 'configSetting') return undefined;
  const entry = xdr.ConfigSettingEntry;
  switch (key.configSetting.configSettingId.name) {
    case 'configSettingContractLedgerCostV0': return xdr.LedgerEntryData.configSetting(entry.configSettingContractLedgerCostV0(new xdr.ConfigSettingContractLedgerCostV0({
      ledgerMaxDiskReadEntries: 1, ledgerMaxDiskReadBytes: 1, ledgerMaxWriteLedgerEntries: 1, ledgerMaxWriteBytes: 1,
      txMaxDiskReadEntries: 1, txMaxDiskReadBytes: 1, txMaxWriteLedgerEntries: 1, txMaxWriteBytes: 1,
      feeDiskReadLedgerEntry: 1n, feeWriteLedgerEntry: 1n, feeDiskRead1Kb: 1n, sorobanStateTargetSizeBytes: 7_000_000_000n,
      rentFee1KbSorobanStateSizeLow: -17_000n, rentFee1KbSorobanStateSizeHigh: 10_000n, sorobanStateRentFeeGrowthFactor: 5_000,
    })));
    case 'configSettingStateArchival': return xdr.LedgerEntryData.configSetting(entry.configSettingStateArchival(new xdr.StateArchivalSettings({
      maxEntryTtl: 1, minTemporaryTtl: 1, minPersistentTtl: 1, persistentRentRateDenominator: 1_215n, tempRentRateDenominator: 2_430n,
      maxEntriesToArchive: 1, liveSorobanStateSizeWindowSampleSize: 1, liveSorobanStateSizeWindowSamplePeriod: 1, evictionScanSize: 1, startingEvictionScanLevel: 1,
    })));
    case 'configSettingLiveSorobanStateSizeWindow': return xdr.LedgerEntryData.configSetting(entry.configSettingLiveSorobanStateSizeWindow([6_000_000_000n]));
    default: return undefined;
  }
}

export interface Ledger {
  /** Manager of an organisation that is already set up. Without one, friendbot answers and a contract can be deployed. */
  admin?: string;
  /** Every address is unopened until this holds it, or a payment from the contract opens it. */
  open?: Set<string>;
  /** While false, no transaction reaches the ledger. */
  closing?: () => boolean;
  /** Start with empty balances and write down here what the ledger took: a purchase, a deployment, each call. */
  taken?: string[];
}

export function cannedNetwork({ admin = '', open = new Set(), closing = () => true, taken }: Ledger) {
  const friendly = !admin;
  const officers = new Set<string>();
  const claims = new Map<string, Claim>();
  const done = new Map<string, { envelope: string; meta: string; payments: Payment[] }>();
  const refused = new Set<string>();
  /** What holders have of an asset contract, when they start with nothing. */
  const held = new Map<string, bigint>();
  const move = (asset: string, to: string, amount: bigint) => { held.set(asset + to, (held.get(asset + to) ?? 0n) + amount); };
  const parse = (envelope: string) => TransactionBuilder.fromXDR(envelope, TESTNET.networkPassphrase);

  function contractRead(contract: string, fn: string, args: readonly xdr.ScVal[]): xdr.ScVal | undefined {
    if (fn === 'transfer') return xdr.ScVal.scvVoid();
    if (fn === 'balance' && taken) return i128(held.get(contract + String(scValToNative(args[0]!))) ?? 0n);
    if (fn === 'balance') return i128(toStroops(contract === XLM_SAC ? '600' : '500'));
    const paid = [...claims.values()];
    if (fn === 'stats') return struct({ accounts_opened: xdr.ScVal.scvU32(paid.length), total_paid: i128(paid.reduce((sum, claim) => sum + claim.total, 0n)) });
    if (fn === 'config') return struct({
      admin: nativeToScVal(admin, { type: 'address' }), first_tranche_cap: i128(toStroops('250')),
      opening_xlm: i128(ACCOUNT_OPENING_STROOPS), usdc: nativeToScVal(USDC.sac, { type: 'address' }), xlm: nativeToScVal(XLM_SAC, { type: 'address' }),
    });
    if (fn === 'claim') {
      const claim = claims.get(hex(scValToNative(args[0]!) as Uint8Array));
      return claim ? struct({
        bound: xdr.ScVal.scvBool(true), officer: xdr.ScVal.scvBytes(claim.officer), recipient: nativeToScVal(claim.recipient, { type: 'address' }),
        total_paid: i128(claim.total), tranches_paid: xdr.ScVal.scvU32(claim.tranches),
      }) : xdr.ScVal.scvVoid();
    }
    if (fn === 'officer') return officers.has(hex(scValToNative(args[0]!) as Uint8Array))
      ? struct({ active: xdr.ScVal.scvBool(true), daily_cap: xdr.ScVal.scvU32(200) }) : xdr.ScVal.scvVoid();
    if (WRITES.includes(fn)) return xdr.ScVal.scvVoid();
  }

  function simulate(envelope: string): unknown {
    const host = hostFunction(parse(envelope));
    if (!host) return undefined;
    let value: xdr.ScVal | undefined = xdr.ScVal.scvVoid();
    let auth: string[] = [];
    if (host.type === 'hostFunctionTypeInvokeContract') {
      const { contractAddress, functionName, args } = host.invokeContract;
      value = contractRead(Address.fromScAddress(contractAddress).toString(), String(functionName), args);
      if (!value) return undefined;
      // A call that writes needs the manager's authorization of exactly this call.
      if (WRITES.includes(String(functionName))) auth = [new xdr.SorobanAuthorizationEntry({
        credentials: buildTrustAuthEntry(admin, USDC.sac, 1n).credentials,
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(host.invokeContract), subInvocations: [],
        }),
      }).toXdr('base64')];
    }
    return {
      latestLedger: LEDGER, minResourceFee: '1000', events: [], transactionData: new SorobanDataBuilder().build().toXdr('base64'),
      results: [{ auth, xdr: value.toXdr('base64') }],
    };
  }

  function send(envelope: string): unknown {
    const tx = parse(envelope);
    const host = hostFunction(tx);
    if (!host) return undefined;
    const payments: Payment[] = [];
    if (host.type === 'hostFunctionTypeCreateContractV2') admin = scValToNative(host.createContractV2.constructorArgs[0]!) as string;
    taken?.push(host.type === 'hostFunctionTypeInvokeContract' ? String(host.invokeContract.functionName) : host.type);
    if (host.type === 'hostFunctionTypeInvokeContract') {
      const { contractAddress, functionName, args } = host.invokeContract;
      const first: unknown = scValToNative(args[0]!);
      if (String(functionName) === 'transfer') move(Address.fromScAddress(contractAddress).toString(), String(scValToNative(args[1]!)), scValToNative(args[2]!) as bigint);
      else if (String(functionName) === 'set_officer') officers.add(hex(first as Uint8Array));
      else for (const item of first as { claim_id: Uint8Array; amount: bigint; recipient?: string; officer?: Uint8Array }[]) {
        const id = hex(item.claim_id);
        const claim = claims.get(id) ?? { recipient: item.recipient!, officer: item.officer!, tranches: 0, total: 0n };
        claims.set(id, { ...claim, tranches: claim.tranches + 1, total: claim.total + item.amount });
        open.add(claim.recipient);
        payments.push({ to: claim.recipient, amount: item.amount, opening: String(functionName) === 'open_and_pay' });
      }
    }
    const hash = hex(tx.hash());
    done.set(hash, { envelope, payments, meta: host.type === 'hostFunctionTypeCreateContractV2' ? DEPLOYED : RESULT_META });
    return { hash, status: 'PENDING', latestLedger: LEDGER, latestLedgerCloseTime: '1' };
  }

  function outcome(hash: string): unknown {
    const found = closing() && done.get(hash);
    const now = { latestLedger: LEDGER + 1, latestLedgerCloseTime: '2', oldestLedger: 1, oldestLedgerCloseTime: '1' };
    return found ? {
      ...now, status: 'SUCCESS', ledger: LEDGER + 1, createdAt: '2', applicationOrder: 1, feeBump: false,
      envelopeXdr: found.envelope, resultXdr: RESULT, resultMetaXdr: found.meta,
    } : { ...now, status: 'NOT_FOUND' };
  }

  const effects = ({ to, amount, opening }: Payment): Effect[] => [
    ...(opening ? [{ type: 'account_created', account: to, starting_balance: fromStroops(ACCOUNT_OPENING_STROOPS) }, { type: 'trustline_created', account: to, ...usdc }] : []),
    { type: 'account_credited', account: to, amount: fromStroops(amount), ...usdc },
  ];

  function rpcResult(method: string, params: { transaction: string; hash: string; keys: string[] }): unknown {
    switch (method) {
      case 'simulateTransaction': return simulate(params.transaction);
      case 'getLatestLedger': return { id: '00', sequence: LEDGER, protocolVersion: 25, closeTime: '1', headerXdr: HEADER, metadataXdr: CLOSE_META };
      case 'getLedgerEntries': return { latestLedger: LEDGER, entries: params.keys.flatMap((key) => {
        const value = settings(xdr.LedgerKey.fromXdr(key, 'base64'));
        return value ? [{ key, xdr: value.toXdr('base64'), lastModifiedLedgerSeq: 1 }] : [];
      }) };
      case 'sendTransaction': return send(params.transaction);
      case 'getTransaction': return outcome(params.hash);
      default: return undefined;
    }
  }

  function horizon(method: string, pathname: string, body: string): Reply | undefined {
    if (method === 'POST' && pathname === '/transactions') {
      const tx = parse(new URLSearchParams(body).get('tx')!);
      const bought = tx.operations.find((operation) => operation.type === 'pathPaymentStrictReceive');
      if (bought) {
        const hash = hex(tx.hash());
        taken?.push(bought.type);
        move(USDC.sac, bought.destination, toStroops(bought.destAmount));
        done.set(hash, { envelope: '', meta: RESULT_META, payments: [] });
        return { body: { hash, successful: true, ledger: LEDGER + 1 } };
      }
      refused.add(hex(tx.hash()));
      return { status: 400, body: { status: 400, title: 'Transaction Failed', extras: { result_codes: { transaction: 'tx_failed', operations: ['op_no_destination'] } } } };
    }
    if (method !== 'GET') return undefined;
    if (pathname === '/') return { body: { history_latest_ledger: LEDGER, history_latest_ledger_closed_at: new Date().toISOString() } };
    if (pathname === '/paths/strict-receive') return { body: { _embedded: { records: [{ source_asset_type: 'native', source_amount: '275.0000000', destination_amount: '510.0000000', path: [] }] } } };
    const [, hash, ofIt] = /^\/transactions\/([0-9a-f]{64})(\/effects)?$/.exec(pathname) ?? [];
    if (hash && ofIt && done.has(hash)) return { body: { _embedded: { records: done.get(hash)!.payments.flatMap(effects) }, _links: { next: { href: '' } } } };
    if (hash && !ofIt && done.has(hash)) return { body: { hash, successful: true, ledger: LEDGER + 1, created_at: CLOSED_AT, result_xdr: RESULT } };
    if (hash && refused.has(hash)) return { body: { hash, successful: false, ledger: LEDGER, result_xdr: NO_DESTINATION } };
    const [, account, history] = /^\/accounts\/(G[A-Z2-7]{55})(\/payments)?$/.exec(pathname) ?? [];
    if (!account) return undefined;
    if (account !== admin && !open.has(account)) return { status: 404, body: { status: 404 } };
    const received = [...done].flatMap(([transaction, { payments }]) => payments.filter(({ to }) => to === account).map((payment) => ({ transaction, ...payment })));
    if (history) {
      return { body: { _embedded: { records: received.map(({ transaction, amount }, i) => ({
        id: String(i + 1), type: 'payment', from: admin, to: account, amount: fromStroops(amount), ...usdc,
        created_at: new Date().toISOString(), transaction_hash: transaction, transaction_successful: true,
      })).reverse() } } };
    }
    const balance = received.length ? fromStroops(received.reduce((sum, { amount }) => sum + amount, 0n)) : taken ? fromStroops(held.get(USDC.sac + account) ?? 0n) : friendly ? '510.0000000' : '37.4200000';
    return { body: {
      id: account, account_id: account, sequence: '1', subentry_count: 1, num_sponsored: 0, num_sponsoring: 0,
      thresholds: {}, flags: {}, signers: [], data: {}, _links: {},
      balances: [{ asset_type: 'native', balance: '1.6000000' }, { ...usdc, balance, limit: '1000.0000000', is_authorized: true }],
    } };
  }

  return ({ url, method, body }: PageRequest): Reply | undefined => {
    const { origin, pathname, searchParams } = new URL(url);
    if (origin === TESTNET.friendbotUrl && friendly) {
      open.add(searchParams.get('addr')!);
      return { body: { successful: true } };
    }
    if (origin === TESTNET.horizonUrl) return horizon(method, pathname, body);
    if (origin === TESTNET.rpcUrl && method === 'POST') {
      const call = JSON.parse(body) as { id: number; method: string; params: Parameters<typeof rpcResult>[1] };
      const result = rpcResult(call.method, call.params);
      return result ? { body: { jsonrpc: '2.0', id: call.id, result } } : undefined;
    }
    return undefined;
  };
}
