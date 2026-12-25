import { Account, Address, FeeBumpTransaction, Keypair, Operation, SorobanDataBuilder, Transaction, TransactionBuilder, xdr, type rpc } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { Disburser } from '../src/core/disburser';
import { TESTNET, USDC } from '../src/core/network';
import { explainError } from '../src/org/errors';
import { NetworkTooExpensive, feeWithRoom, openingRent, rentPerKb, signWithRoom, type RentSettings } from '../src/core/rent';
import { buildTrustAuthEntry } from '../src/core/trust-auth';

/** Testnet's settings on 22 December 2026. */
const settings = (stateBytes: bigint): RentSettings =>
  ({ low: -17_000n, high: 10_000n, growth: 5_000n, targetBytes: 7_000_000_000n, denominator: 1_215n, temporaryDenominator: 2_430n, stateBytes });
const FULL = settings(7_020_000_000n);

const settingsEntries = (s: RentSettings, balance: bigint) => {
  const entry = (val: object) => ({ val: { type: 'configSetting', configSetting: val } });
  return { entries: [
    { val: { type: 'account', account: { balance, numSubEntries: 1 } } },
    entry({ type: 'configSettingContractLedgerCostV0', contractLedgerCost: {
      rentFee1KbSorobanStateSizeLow: s.low, rentFee1KbSorobanStateSizeHigh: s.high,
      sorobanStateRentFeeGrowthFactor: Number(s.growth), sorobanStateTargetSizeBytes: s.targetBytes,
    } }),
    entry({ type: 'configSettingStateArchival', stateArchivalSettings: { persistentRentRateDenominator: s.denominator, tempRentRateDenominator: s.temporaryDenominator } }),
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

  it('gives the rent an opening was charged on the ledger', () => {
    // An opening on 22 December 2026 (ledger 6382437) paid 132,254,613 stroops in rent; the network's average state was 7,024,905,124 bytes.
    const rent = openingRent(settings(7_024_905_124n));
    expect(Number(rent) / 132_254_613).toBeCloseTo(1, 2);
    // Mainnet's settings on 22 December 2026: the same prices, a target of 3 GB and 1.63 GB in use.
    expect(openingRent({ ...settings(1_633_329_600n), targetBytes: 3_000_000_000n })).toBe(220_000n + 47_500n + 2_056n + 22n);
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
  const server = (fee: bigint, balance = 100_000_000_000n) => ({
    getAccount: async () => new Account(admin.publicKey(), '1'),
    getLatestLedger: async () => ({ closeTime: '1' }),
    simulateTransaction: vi.fn(async () => simulated(fee, [own()])),
    getLedgerEntries: async () => settingsEntries(FULL, balance),
  }) as unknown as rpc.Server;
  const client = (fee: bigint, balance?: bigint) => new Disburser({ server: server(fee, balance), contractId: USDC.sac, networkPassphrase: TESTNET.networkPassphrase });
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

  it('gives the call its whole time from the moment it is signed, however long the network took before', async () => {
    let clock = 4_000_000_000;
    const slow = Object.fromEntries(Object.entries(server(26_021n)).map(([name, ask]) => [name, (...args: never[]) => { clock += 10; return (ask as (...a: never[]) => unknown)(...args); }]));
    slow.getLatestLedger = async () => ({ closeTime: String(clock) });
    const prepared = await new Disburser({ server: slow as unknown as rpc.Server, contractId: USDC.sac, networkPassphrase: TESTNET.networkPassphrase }).prepareAdminCall('unbind', [], { admin });
    expect(clock).toBeGreaterThan(4_000_000_030);
    expect(prepared.maxTime).toBe(clock + 120);
    expect(Number((prepared.tx as Transaction).timeBounds?.maxTime)).toBe(clock + 120);
  });

  it('moves to a fee-bump envelope when one transaction cannot carry it', async () => {
    const { tx } = await client(4_300_000_000n).prepareAdminCall('unbind', [], { admin });
    expect(tx).toBeInstanceOf(FeeBumpTransaction);
    const bump = tx as FeeBumpTransaction;
    const fee = feeWithRoom(4_300_000_000n, FULL);
    expect(BigInt(bump.fee)).toBe(fee + 100_000n);
    expect(bump.feeSource).toBe(admin.publicKey());
    // The call itself declares the whole resource fee and offers nothing: the envelope pays.
    const inner = bump.innerTransaction;
    expect(inner.fee).toBe('0');
    expect(declared(inner.toEnvelope())).toBe(fee);
    expect(inner.timeBounds?.maxTime).toMatch(/^[1-9]/);
    for (const signed of [bump, inner]) expect(admin.verify(signed.hash(), signed.signatures[0]!.signature.toXdr?.().slice(4) ?? signed.signatures[0]!.signature)).toBe(true);
  });

  it('is never more than the paying account holds above its reserve', async () => {
    const { tx } = await client(26_000_000n, 45_000_000n).prepareAdminCall('unbind', [], { admin });
    expect(BigInt((tx as Transaction).fee)).toBe(30_000_000n);
    const refused = await client(4_300_000_000n, 4_000_000_000n).prepareAdminCall('unbind', [], { admin }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(NetworkTooExpensive);
    expect(refused).toMatchObject({ needed: 4_300_100_000n, available: 3_985_000_000n });
    expect(explainError(refused)).toEqual({ name: 'NetworkTooExpensive', text: expect.stringMatching(/430\.01 XLM.*398\.50 XLM.*Nothing was sent/) });
  });

  it('leaves the XLM that the call itself moves out of what can pay the fee', async () => {
    const tx = new TransactionBuilder(new Account(admin.publicKey(), '1'), { fee: '1000', networkPassphrase: TESTNET.networkPassphrase })
      .setTimeout(120).addOperation(Operation.invokeContractFunction({ contract: USDC.sac, function: 'unbind', args: [], auth: [own()] })).build();
    const [fee, balance, moved] = [3_000_000_000n, 8_500_000_000n, 6_000_000_000n];
    await expect(signWithRoom(server(fee, balance), tx, admin, moved)).rejects.toMatchObject({ name: 'NetworkTooExpensive', needed: fee + 1_000n, available: balance - 15_000_000n - moved });
    expect(BigInt((await signWithRoom(server(fee, balance + 600_000_000n), tx, admin, moved)).fee)).toBe(balance + 600_000_000n - 15_000_000n - moved);
  });

  it('is the same for deployment and funding', async () => {
    const tx = new TransactionBuilder(new Account(admin.publicKey(), '1'), { fee: '1000', networkPassphrase: TESTNET.networkPassphrase })
      .setTimeout(120)
      .addOperation(Operation.invokeContractFunction({ contract: USDC.sac, function: 'unbind', args: [], auth: [buildTrustAuthEntry(admin.publicKey(), USDC.sac, 1n)] }))
      .build();
    const signed = await signWithRoom(server(2_000_000n), tx, admin);
    expect(declared(signed.toEnvelope())).toBe(feeWithRoom(2_000_000n, FULL));
    expect(BigInt(signed.fee)).toBe(feeWithRoom(2_000_000n, FULL) + 1_000n);
    expect(signed.signatures).toHaveLength(1);
    expect(BigInt((await signWithRoom(server(5_000_000_000n), tx, admin)).fee)).toBe(feeWithRoom(5_000_000_000n, FULL) + 1_000n);
    // The envelope's own minimum counts too, when the room is cut to what the account holds.
    const cheap = new TransactionBuilder(new Account(admin.publicKey(), '1'), { fee: '100', networkPassphrase: TESTNET.networkPassphrase })
      .setTimeout(120).addOperation((tx.toEnvelope().value as xdr.TransactionV1Envelope).tx.operations[0]!).build();
    expect(BigInt((await signWithRoom(server(5_000_000_000n, 5_020_000_000n), cheap, admin)).fee)).toBe(5_005_000_000n);
  });
});
