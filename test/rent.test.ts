import { Account, Address, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, xdr, type rpc } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { Disburser } from '../src/core/disburser';
import { TESTNET, USDC } from '../src/core/network';
import { MAX_TRANSACTION_FEE, feeWithRoom, prepareWithRoom, rentPerKb, type RentSettings } from '../src/core/rent';
import { buildTrustAuthEntry } from '../src/core/trust-auth';

/** Testnet's settings on 22 December 2026. */
const settings = (stateBytes: bigint): RentSettings =>
  ({ low: -17_000n, high: 10_000n, growth: 5_000n, targetBytes: 7_000_000_000n, denominator: 1_215n, stateBytes });
const FULL = settings(7_020_000_000n);

const settingsEntries = (s: RentSettings) => {
  const entry = (val: object) => ({ val: { type: 'configSetting', configSetting: val } });
  return { entries: [
    entry({ type: 'configSettingContractLedgerCostV0', contractLedgerCost: {
      rentFee1KbSorobanStateSizeLow: s.low, rentFee1KbSorobanStateSizeHigh: s.high,
      sorobanStateRentFeeGrowthFactor: Number(s.growth), sorobanStateTargetSizeBytes: s.targetBytes,
    } }),
    entry({ type: 'configSettingStateArchival', stateArchivalSettings: { persistentRentRateDenominator: s.denominator } }),
    entry({ type: 'configSettingLiveSorobanStateSizeWindow', liveSorobanStateSizeWindow: [s.stateBytes - 10n, s.stateBytes + 10n] }),
  ] };
};
const simulated = (minResourceFee: bigint, auth: xdr.SorobanAuthorizationEntry[] = []) => ({
  _parsed: true, latestLedger: 100, events: [], minResourceFee: String(minResourceFee), result: { auth, retval: xdr.ScVal.scvVoid() },
  transactionData: new SorobanDataBuilder().setResourceFee(minResourceFee),
});

describe('rent price', () => {
  it('follows the network: never below the floor, a line up to the target, steep after it', () => {
    expect(rentPerKb(settings(0n))).toBe(1_000n);
    expect(rentPerKb(settings(6_000_000_000n))).toBe(6_143n);
    expect(rentPerKb(settings(7_000_000_000n))).toBe(10_000n);
    expect(rentPerKb(FULL)).toBe(395_715n);
  });

  it('leaves room for the ledgers between the simulation and the ledger the call lands in', () => {
    // Measured after an opening on 22 December 2026: 19,528 stroops more for each ledger that passed.
    expect(feeWithRoom(26_021n, FULL) - 26_021n).toBeGreaterThan(24n * 19_528n);
    // At the usual price the room is a few thousandths of an XLM.
    expect(feeWithRoom(26_021n, settings(6_000_000_000n)) - 26_021n).toBeLessThan(20_000n);
  });
});

describe('declared fee', () => {
  const admin = Keypair.random();
  const root = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(USDC.sac).toScAddress(), functionName: 'unbind', args: [],
    })),
    subInvocations: [],
  });
  const own = () => new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: root });
  const server = (fee: bigint) => ({
    getAccount: async () => new Account(admin.publicKey(), '1'),
    simulateTransaction: vi.fn(async () => simulated(fee, [own()])),
    getLedgerEntries: async () => settingsEntries(FULL),
  }) as unknown as rpc.Server;
  const client = (fee: bigint) => new Disburser({ server: server(fee), contractId: USDC.sac, networkPassphrase: TESTNET.networkPassphrase });
  const declared = (envelope: xdr.TransactionEnvelope) => {
    const { ext } = (envelope.value as xdr.TransactionV1Envelope).tx;
    return ext.type === 'sorobanData' ? BigInt(ext.value.resourceFee) : undefined;
  };

  it('is the simulated fee with room, counted once in the total', async () => {
    const { tx, metrics } = await client(26_021n).prepareAdminCall('unbind', [], { admin });
    const fee = feeWithRoom(26_021n, FULL);
    expect(declared(tx.toEnvelope())).toBe(fee);
    expect(BigInt(tx.fee)).toBe(fee + 100_000n);
    expect(metrics.resourceFee).toBe(26_021n);
  });

  it('stays within what a transaction can carry, and says so when the price itself does not fit', async () => {
    const { tx } = await client(4_000_000_000n).prepareAdminCall('unbind', [], { admin });
    expect(BigInt(tx.fee)).toBe(MAX_TRANSACTION_FEE);
    await expect(client(4_300_000_000n).prepareAdminCall('unbind', [], { admin })).rejects.toThrow(/above the most a transaction can pay/);
  });

  it('is the same for deployment and funding', async () => {
    const tx = new TransactionBuilder(new Account(admin.publicKey(), '1'), { fee: '1000', networkPassphrase: TESTNET.networkPassphrase })
      .setTimeout(120)
      .addOperation(Operation.invokeContractFunction({ contract: USDC.sac, function: 'unbind', args: [], auth: [buildTrustAuthEntry(admin.publicKey(), USDC.sac, 1n)] }))
      .build();
    const prepared = await prepareWithRoom(server(2_000_000n), tx);
    expect(declared(prepared.toEnvelope())).toBe(feeWithRoom(2_000_000n, FULL));
    expect(BigInt(prepared.fee)).toBe(feeWithRoom(2_000_000n, FULL) + 1_000n);
  });
});
