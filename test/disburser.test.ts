import { describe, expect, it } from 'vitest';
import { Address, Keypair, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  CONTRACT_ERRORS,
  authEntryAddress,
  contractErrorCode,
  contractErrorName,
  decodeClaim,
  decodeConfig,
  decodeOfficer,
  decodeStats,
  openingToScVal,
  trancheToScVal,
} from '../src/core/disburser';
import { USDC, XLM_SAC } from '../src/core/network';
import { buildTrustAuthEntry } from '../src/core/trust-auth';

const bytes = (len: number, fill: number) => new Uint8Array(len).fill(fill);
const recipient = Keypair.random().publicKey();

function mapKeys(v: xdr.ScVal): string[] {
  if (v.type !== 'scvMap') throw new Error(`expected map, got ${v.type}`);
  return (v.map ?? []).map((e) => String(scValToNative(e.key)));
}

describe('contract error table', () => {
  it('names every error code of the contract', () => {
    expect(CONTRACT_ERRORS).toEqual({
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
    });
  });

  it('finds the contract error in a simulation message', () => {
    const msg = 'HostError: Error(Contract, #4)\n\nEvent log (newest first):\n ...';
    expect(contractErrorCode(msg)).toBe(4);
    expect(contractErrorName(msg)).toBe('WrongTranche');
  });

  it('returns undefined for host errors that are not contract errors', () => {
    const msg = 'HostError: Error(Auth, InvalidAction)';
    expect(contractErrorCode(msg)).toBeUndefined();
    expect(contractErrorName(msg)).toBeUndefined();
  });

  it('reports unknown codes without inventing a name', () => {
    expect(contractErrorCode('Error(Contract, #99)')).toBe(99);
    expect(contractErrorName('Error(Contract, #99)')).toBe('ContractError#99');
  });
});

describe('argument encoding', () => {
  it('encodes an opening as a map with sorted field names', () => {
    const v = openingToScVal({
      claimId: bytes(32, 1),
      recipient,
      officer: bytes(32, 2),
      attestation: bytes(64, 3),
      amount: 1_230_000n,
    });
    expect(mapKeys(v)).toEqual(['amount', 'attestation', 'claim_id', 'officer', 'recipient']);
    const native = scValToNative(v) as Record<string, unknown>;
    expect(native.amount).toBe(1_230_000n);
    expect(native.recipient).toBe(recipient);
    expect(new Uint8Array(native.claim_id as Uint8Array)).toEqual(bytes(32, 1));
    expect(new Uint8Array(native.attestation as Uint8Array)).toEqual(bytes(64, 3));
  });

  it('rejects wrong byte lengths and non-positive amounts', () => {
    const ok = { claimId: bytes(32, 1), recipient, officer: bytes(32, 2), attestation: bytes(64, 3), amount: 1n };
    expect(() => openingToScVal({ ...ok, claimId: bytes(31, 1) })).toThrow(/claimId/);
    expect(() => openingToScVal({ ...ok, officer: bytes(33, 1) })).toThrow(/officer/);
    expect(() => openingToScVal({ ...ok, attestation: bytes(32, 1) })).toThrow(/attestation/);
    expect(() => openingToScVal({ ...ok, amount: 0n })).toThrow(/amount/);
    expect(() => openingToScVal({ ...ok, recipient: 'nope' })).toThrow();
  });

  it('encodes a tranche with the tranche number as u32', () => {
    const v = trancheToScVal({ claimId: bytes(32, 9), tranche: 2, amount: 5n });
    expect(mapKeys(v)).toEqual(['amount', 'claim_id', 'tranche']);
    if (v.type !== 'scvMap') throw new Error('expected map');
    const tranche = (v.map ?? []).find((e) => scValToNative(e.key) === 'tranche');
    expect(tranche?.val.type).toBe('scvU32');
    expect(() => trancheToScVal({ claimId: bytes(32, 9), tranche: 0, amount: 5n })).toThrow(/tranche/);
  });
});

describe('return value decoding', () => {
  const entry = (k: string, v: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v });

  it('decodes a missing claim as null', () => {
    expect(decodeClaim(xdr.ScVal.scvVoid())).toBeNull();
  });

  it('decodes a claim record', () => {
    const v = xdr.ScVal.scvMap([
      entry('bound', xdr.ScVal.scvBool(true)),
      entry('officer', xdr.ScVal.scvBytes(bytes(32, 7))),
      entry('recipient', Address.fromString(recipient).toScVal()),
      entry('total_paid', nativeToScVal(42n, { type: 'i128' })),
      entry('tranches_paid', xdr.ScVal.scvU32(2)),
    ]);
    const c = decodeClaim(v);
    expect(c).not.toBeNull();
    expect(c!.recipient).toBe(recipient);
    expect(c!.bound).toBe(true);
    expect(c!.tranchesPaid).toBe(2);
    expect(c!.totalPaid).toBe(42n);
    expect(c!.officer).toEqual(bytes(32, 7));
  });

  it('decodes stats, officer and config', () => {
    const stats = xdr.ScVal.scvMap([
      entry('accounts_opened', xdr.ScVal.scvU32(3)),
      entry('total_paid', nativeToScVal(9n, { type: 'i128' })),
    ]);
    expect(decodeStats(stats)).toEqual({ accountsOpened: 3, totalPaid: 9n });

    expect(decodeOfficer(xdr.ScVal.scvVoid())).toBeNull();
    const officer = xdr.ScVal.scvMap([entry('active', xdr.ScVal.scvBool(true)), entry('daily_cap', xdr.ScVal.scvU32(10))]);
    expect(decodeOfficer(officer)).toEqual({ active: true, dailyCap: 10 });

    const config = xdr.ScVal.scvMap([
      entry('admin', Address.fromString(recipient).toScVal()),
      entry('first_tranche_cap', nativeToScVal(250n, { type: 'i128' })),
      entry('opening_xlm', nativeToScVal(16_000_000n, { type: 'i128' })),
      entry('usdc', Address.fromString(USDC.sac).toScVal()),
      entry('xlm', Address.fromString(XLM_SAC).toScVal()),
    ]);
    expect(decodeConfig(config)).toEqual({
      admin: recipient,
      xlm: XLM_SAC,
      usdc: USDC.sac,
      openingXlm: 16_000_000n,
      firstTrancheCap: 250n,
    });
  });
});

describe('authorization entries', () => {
  it('reads the address of V2 credentials', () => {
    const e = buildTrustAuthEntry(recipient, USDC.sac, 1n);
    expect(authEntryAddress(e)).toBe(recipient);
  });

  it('returns null for source-account credentials', () => {
    const e = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: buildTrustAuthEntry(recipient, USDC.sac, 1n).rootInvocation,
    });
    expect(authEntryAddress(e)).toBeNull();
  });
});
