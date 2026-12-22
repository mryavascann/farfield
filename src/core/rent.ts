/**
 * The fee a contract call declares. A simulation prices the ledger it ran on. The call lands a few
 * ledgers later, when extending the contract's records to their full lifetime costs rent for those
 * ledgers too, at a price that can have moved. The network refunds what a call does not use.
 */
import { rpc, xdr, type Transaction } from '@stellar/stellar-sdk';

/** Transactions are valid for 120 seconds: 24 ledgers of 5 seconds. */
const LEDGERS_TO_LAND = 24n;
/** Records and code that one call extends, as the network counts them: 71 KB measured on 22 December 2026. */
const EXTENDED_KB = 96n;
const LOWEST_RENT_PER_KB = 1_000n;
/** A transaction's fee is an unsigned 32-bit number of stroops. */
export const MAX_TRANSACTION_FEE = 4_294_967_295n;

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
  /** Ledgers of rent that one price buys. */
  denominator: bigint;
}

/** The network's price for 1 KB of persistent data: a line up to the target size, much steeper after it. */
export function rentPerKb({ low, high, growth, targetBytes, stateBytes }: RentSettings): bigint {
  const slope = high > low ? high - low : 0n;
  const price = stateBytes < targetBytes
    ? low + ceilDiv(slope * stateBytes, targetBytes)
    : high + ceilDiv(slope * growth * (stateBytes - targetBytes), targetBytes);
  return price > LOWEST_RENT_PER_KB ? price : LOWEST_RENT_PER_KB;
}

async function readSettings(server: rpc.Server): Promise<RentSettings> {
  const { entries } = await server.getLedgerEntries(...SETTINGS);
  const found: Partial<RentSettings> = {};
  for (const { val } of entries) {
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
    } else if (setting.type === 'configSettingLiveSorobanStateSizeWindow') {
      const sizes = setting.liveSorobanStateSizeWindow;
      if (sizes.length) found.stateBytes = sizes.reduce((sum, size) => sum + size, 0n) / BigInt(sizes.length);
    }
  }
  if (found.targetBytes === undefined || found.denominator === undefined || found.stateBytes === undefined) {
    throw new Error('The network did not return its rent settings');
  }
  return found as RentSettings;
}

/** The simulated fee, a quarter more for a price that moves, and rent until the last ledger the call can land in. */
export function feeWithRoom(simulated: bigint, settings: RentSettings): bigint {
  return simulated + simulated / 4n + ceilDiv(LEDGERS_TO_LAND * EXTENDED_KB * rentPerKb(settings), settings.denominator);
}

export async function resourceFeeWithRoom(server: rpc.Server, simulated: bigint, inclusionFee: bigint): Promise<bigint> {
  const most = MAX_TRANSACTION_FEE - inclusionFee;
  if (simulated > most) {
    throw new Error(`The network's current price for this transaction is ${simulated} stroops, above the most a transaction can pay. Send fewer at once, or try later.`);
  }
  const fee = feeWithRoom(simulated, await readSettings(server));
  return fee < most ? fee : most;
}

/** `prepareTransaction` of the SDK, with room in the declared fee. */
export async function prepareWithRoom(server: rpc.Server, tx: Transaction): Promise<Transaction> {
  const simulation = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(simulation)) throw new Error('error' in simulation ? simulation.error : 'simulation failed');
  simulation.transactionData.setResourceFee(await resourceFeeWithRoom(server, BigInt(simulation.minResourceFee), BigInt(tx.fee)));
  return rpc.assembleTransaction(tx, simulation).build();
}
