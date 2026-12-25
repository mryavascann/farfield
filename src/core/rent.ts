/**
 * The fee a contract call declares. A simulation prices the ledger it ran on. The call lands a few
 * ledgers later, when extending the contract's records to their full lifetime costs rent for those
 * ledgers too, at a price that can have moved. The network refunds what a call does not use.
 */
import { FeeBumpTransaction, Keypair, Transaction, TransactionBuilder, rpc, xdr } from '@stellar/stellar-sdk';
import { readAgain } from './again';

/** Transactions are valid for 120 seconds: 24 ledgers of 5 seconds. */
const LEDGERS_TO_LAND = 24n;
/** Records and code that one call extends, as the network counts them: 71 KB measured on 22 December 2026. */
const EXTENDED_KB = 96n;
const LOWEST_RENT_PER_KB = 1_000n;
/** A transaction's own fee is an unsigned 32-bit number of stroops: 429 XLM. A fee-bump envelope's is 64-bit. */
export const MAX_TRANSACTION_FEE = 4_294_967_295n;
/** The least the envelope offers on top of the resource fee. */
const LOWEST_ENVELOPE_FEE = 1_000n;
const envelopeFee = (inclusionFee: bigint) => (inclusionFee > LOWEST_ENVELOPE_FEE ? inclusionFee : LOWEST_ENVELOPE_FEE);
const BASE_RESERVE = 5_000_000n;

const inXlm = (stroops: bigint) => (Number(stroops > 0n ? stroops : 0n) / 10_000_000).toFixed(2);

/** The paying account cannot cover the network's current price. Nothing was sent. */
export class NetworkTooExpensive extends Error {
  constructor(readonly needed: bigint, readonly available: bigint) {
    super(`The network's current price for this transaction is ${inXlm(needed)} XLM and the paying account can spend ${inXlm(available)} XLM. Nothing was sent.`);
    this.name = 'NetworkTooExpensive';
  }
}

const { ConfigSettingId } = xdr;
const SETTINGS = [
  ConfigSettingId.configSettingContractLedgerCostV0,
  ConfigSettingId.configSettingStateArchival,
  ConfigSettingId.configSettingLiveSorobanStateSizeWindow,
].map((configSettingId) => xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId })));

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

export interface RentSettings {
  low: bigint;
  high: bigint;
  growth: bigint;
  targetBytes: bigint;
  /** Average size of the network's live contract state. */
  stateBytes: bigint;
  /** Ledgers of rent that one price buys, for persistent and for temporary data. */
  denominator: bigint;
  temporaryDenominator: bigint;
}

/** The network's price for 1 KB of persistent data: a line up to the target size, much steeper after it. */
export function rentPerKb({ low, high, growth, targetBytes, stateBytes }: RentSettings): bigint {
  const slope = high > low ? high - low : 0n;
  const price = stateBytes < targetBytes
    ? low + ceilDiv(slope * stateBytes, targetBytes)
    : high + ceilDiv(slope * growth * (stateBytes - targetBytes), targetBytes);
  return price > LOWEST_RENT_PER_KB ? price : LOWEST_RENT_PER_KB;
}

/** The network's rent settings and what `payer` can spend above its reserve. */
export async function readPrice(server: rpc.Server, payer?: Keypair): Promise<{ settings: RentSettings; available: bigint }> {
  const account = payer ? [xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: payer.xdrPublicKey() }))] : [];
  const { entries } = await readAgain(() => server.getLedgerEntries(...SETTINGS, ...account));
  const found: Partial<RentSettings> = {};
  let available = 0n;
  for (const { val } of entries) {
    if (val.type === 'account') available = BigInt(val.account.balance) - BASE_RESERVE * BigInt(2 + val.account.numSubEntries);
    if (val.type !== 'configSetting') continue;
    const setting = val.configSetting;
    if (setting.type === 'configSettingContractLedgerCostV0') {
      const cost = setting.contractLedgerCost;
      found.low = cost.rentFee1KbSorobanStateSizeLow;
      found.high = cost.rentFee1KbSorobanStateSizeHigh;
      found.growth = BigInt(cost.sorobanStateRentFeeGrowthFactor);
      found.targetBytes = cost.sorobanStateTargetSizeBytes;
    } else if (setting.type === 'configSettingStateArchival') {
      found.denominator = setting.stateArchivalSettings.persistentRentRateDenominator;
      found.temporaryDenominator = setting.stateArchivalSettings.tempRentRateDenominator;
    } else if (setting.type === 'configSettingLiveSorobanStateSizeWindow') {
      const sizes = setting.liveSorobanStateSizeWindow;
      if (sizes.length) found.stateBytes = sizes.reduce((sum, size) => sum + size, 0n) / BigInt(sizes.length);
    }
  }
  if (found.targetBytes === undefined || found.denominator === undefined || found.stateBytes === undefined) {
    throw new Error('The network did not return its rent settings');
  }
  return { settings: found as RentSettings, available };
}

/** What one opening stores: bytes, ledgers and kind, as the metadata of the recorded opening shows them. */
export const OPENING_RECORDS = [
  { what: 'claim', bytes: 352n, ledgers: 777_600n, persistent: true },
  { what: "nonce of the recipient's signature", bytes: 76n, ledgers: 1_555_199n, persistent: false },
  { what: "officer's daily count", bytes: 148n, ledgers: 34_560n, persistent: false },
  { what: "nonce of the manager's signature", bytes: 76n, ledgers: 719n, persistent: false },
] as const;

/** Rent for the records of one opening, in stroops. It is almost all of an opening's fee. */
export function openingRent(settings: RentSettings): bigint {
  const price = rentPerKb(settings);
  return OPENING_RECORDS.reduce((sum, { bytes, ledgers, persistent }) =>
    sum + ceilDiv(bytes * price * ledgers, 1024n * (persistent ? settings.denominator : settings.temporaryDenominator)), 0n);
}

/** The simulated fee, a quarter more for a price that moves, and rent until the last ledger the call can land in. */
export function feeWithRoom(simulated: bigint, settings: RentSettings): bigint {
  return simulated + simulated / 4n + ceilDiv(LEDGERS_TO_LAND * EXTENDED_KB * rentPerKb(settings), settings.denominator);
}

/** The resource fee to declare, with room, within what the payer holds beyond the XLM that the call itself moves. */
export async function resourceFeeWithRoom(server: rpc.Server, simulated: bigint, inclusionFee: bigint, payer: Keypair, moved = 0n): Promise<bigint> {
  const { settings, available: held } = await readPrice(server, payer);
  const available = held - moved;
  const offered = envelopeFee(inclusionFee);
  if (simulated + offered > available) throw new NetworkTooExpensive(simulated + offered, available);
  const fee = feeWithRoom(simulated, settings);
  return fee + offered < available ? fee : available - offered;
}

/**
 * Build and sign a call that declares `resourceFee`. When the total does not fit a transaction's own fee,
 * the call offers nothing and a fee-bump envelope from the same account pays: its fee is a 64-bit number.
 */
export function signForFee(
  build: (resourceFee: bigint) => Transaction, resourceFee: bigint, inclusionFee: bigint, payer: Keypair, networkPassphrase: string,
): Transaction | FeeBumpTransaction {
  if (resourceFee + inclusionFee <= MAX_TRANSACTION_FEE) {
    const tx = build(resourceFee);
    tx.sign(payer);
    return tx;
  }
  const envelope = build(0n).toEnvelope();
  if (envelope.type !== 'envelopeTypeTx' || envelope.v1.tx.ext.type !== 'sorobanData') throw new Error('Not a contract call');
  const { sourceAccount, seqNum, cond, memo, operations, ext } = envelope.v1.tx;
  const { ext: dataExt, resources } = ext.sorobanData;
  const body = new xdr.Transaction({
    sourceAccount, seqNum, cond, memo, operations, fee: 0,
    ext: xdr.TransactionExt.sorobanData(new xdr.SorobanTransactionData({ ext: dataExt, resources, resourceFee })),
  });
  const parse = (value: xdr.TransactionEnvelope) => TransactionBuilder.fromXDR(value.toXdr('base64'), networkPassphrase);
  const inner = parse(xdr.TransactionEnvelope.envelopeTypeTx(new xdr.TransactionV1Envelope({ tx: body, signatures: [] })));
  inner.sign(payer);
  const signedInner = inner.toEnvelope();
  if (signedInner.type !== 'envelopeTypeTx') throw new Error('Not a contract call');
  const fee = resourceFee + envelopeFee(inclusionFee);
  const bump = parse(xdr.TransactionEnvelope.envelopeTypeTxFeeBump(new xdr.FeeBumpTransactionEnvelope({
    tx: new xdr.FeeBumpTransaction({
      feeSource: sourceAccount, fee, innerTx: xdr.FeeBumpTransactionInnerTx.envelopeTypeTx(signedInner.v1), ext: xdr.FeeBumpTransactionExt.v0(),
    }),
    signatures: [],
  })));
  bump.sign(payer);
  return bump;
}

/** The SDK's `prepareTransaction` with room in the declared fee, signed by the account that pays it. */
export async function signWithRoom(server: rpc.Server, tx: Transaction, payer: Keypair, moved = 0n): Promise<Transaction | FeeBumpTransaction> {
  const simulation = await readAgain(() => server.simulateTransaction(tx));
  if (!rpc.Api.isSimulationSuccess(simulation)) throw new Error('error' in simulation ? simulation.error : 'simulation failed');
  const inclusionFee = BigInt(tx.fee);
  const fee = await resourceFeeWithRoom(server, BigInt(simulation.minResourceFee), inclusionFee, payer, moved);
  return signForFee((resourceFee) => {
    simulation.transactionData.setResourceFee(resourceFee);
    return rpc.assembleTransaction(tx, simulation).build();
  }, fee, inclusionFee, payer, tx.networkPassphrase);
}
