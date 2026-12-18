import { describe, expect, it } from 'vitest';
import { Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import {
  TESTNET_TX_LIMITS,
  contractEventsBytes,
  eventBytesByName,
  exceededLimits,
  linearFit,
  maxCountUnder,
  type TxMetrics,
} from '../src/core/limits';
import { USDC } from '../src/core/network';

const scAddress = Address.fromString(USDC.sac).toScAddress();
if (scAddress.type !== 'scAddressTypeContract') throw new Error('USDC SAC must be a contract address');
const CONTRACT_ID = scAddress.contractId;

function event(type: 'contract' | 'diagnostic', topics: xdr.ScVal[], data: xdr.ScVal, ok = true): xdr.DiagnosticEvent {
  return new xdr.DiagnosticEvent({
    inSuccessfulContractCall: ok,
    event: new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: CONTRACT_ID,
      type: type === 'contract' ? xdr.ContractEventType.contract : xdr.ContractEventType.diagnostic,
      body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data })),
    }),
  });
}

const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const amount = nativeToScVal(5n, { type: 'i128' });
const someone = Address.fromString(Keypair.random().publicKey()).toScVal();

describe('contract event size', () => {
  it('sums the XDR size of contract events and ignores diagnostic ones', () => {
    const transfer = event('contract', [sym('transfer'), someone, someone], amount);
    const opened = event('contract', [sym('opened'), xdr.ScVal.scvBytes(new Uint8Array(32))], amount);
    const diag = event('diagnostic', [sym('fn_call')], xdr.ScVal.scvVoid());
    const expected = transfer.event.toXdr().length + opened.event.toXdr().length;
    expect(contractEventsBytes([transfer, diag, opened])).toBe(expected);
  });

  it('skips events from failed calls', () => {
    const failed = event('contract', [sym('transfer')], amount, false);
    expect(contractEventsBytes([failed])).toBe(0);
  });

  it('groups contract event bytes by the first topic', () => {
    const t1 = event('contract', [sym('transfer'), someone], amount);
    const t2 = event('contract', [sym('transfer'), someone], amount);
    const o = event('contract', [sym('opened')], amount);
    const groups = eventBytesByName([t1, t2, o]);
    expect(groups.transfer).toEqual({ count: 2, bytes: t1.event.toXdr().length * 2 });
    expect(groups.opened).toEqual({ count: 1, bytes: o.event.toXdr().length });
  });
});

describe('network limits', () => {
  const base: TxMetrics = {
    instructions: 1,
    readOnlyEntries: 1,
    readWriteEntries: 1,
    diskReadEntries: 1,
    diskReadBytes: 1,
    writeBytes: 1,
    txSizeBytes: 1,
    contractEventsBytes: 1,
    resourceFee: 1n,
  };

  it('uses the documented testnet per-transaction limits', () => {
    expect(TESTNET_TX_LIMITS).toEqual({
      instructions: 400_000_000,
      diskReadEntries: 200,
      writeEntries: 200,
      writeBytes: 132_096,
      txSizeBytes: 132_096,
      contractEventsBytes: 16_384,
    });
  });

  it('lists nothing when every metric is under its limit', () => {
    expect(exceededLimits(base)).toEqual([]);
  });

  it('names each limit that is exceeded', () => {
    const over = exceededLimits({ ...base, readWriteEntries: 201, contractEventsBytes: 16_385 });
    expect(over.map((o) => o.limit)).toEqual(['writeEntries', 'contractEventsBytes']);
    expect(over[0]).toMatchObject({ value: 201, max: 200 });
  });

  it('treats a value equal to the limit as allowed', () => {
    expect(exceededLimits({ ...base, readWriteEntries: 200, contractEventsBytes: 16_384 })).toEqual([]);
  });
});

describe('linear projection', () => {
  it('fits per-item cost and fixed cost by least squares', () => {
    const fit = linearFit([
      { n: 5, value: 5 * 300 + 400 },
      { n: 10, value: 10 * 300 + 400 },
      { n: 20, value: 20 * 300 + 400 },
    ]);
    expect(fit.perItem).toBeCloseTo(300, 6);
    expect(fit.fixed).toBeCloseTo(400, 6);
  });

  it('finds the largest count that stays under a limit', () => {
    expect(maxCountUnder({ perItem: 300, fixed: 400 }, 16_384)).toBe(53);
    expect(maxCountUnder({ perItem: 0, fixed: 400 }, 16_384)).toBe(Infinity);
    expect(maxCountUnder({ perItem: 300, fixed: 20_000 }, 16_384)).toBe(0);
  });

  it('needs at least two distinct counts', () => {
    expect(() => linearFit([{ n: 5, value: 1 }])).toThrow();
    expect(() => linearFit([{ n: 5, value: 1 }, { n: 5, value: 2 }])).toThrow();
  });
});
