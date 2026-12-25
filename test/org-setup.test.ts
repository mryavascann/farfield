import { Account, Keypair } from '@stellar/stellar-sdk';
import type { Disburser } from '../src/core/disburser';
import { USDC } from '../src/core/network';
import { openingRent, readPrice, type RentSettings } from '../src/core/rent';
import { accountExists, fundWithFriendbot, rpcServer, sacBalance, sacTransfer, submitClassic, usdcBalance } from '../src/core/testnet';

vi.mock('../src/core/testnet', () => ({
  accountExists: vi.fn(), sacBalance: vi.fn(), sacTransfer: vi.fn(), usdcBalance: vi.fn(), fundWithFriendbot: vi.fn(), submitClassic: vi.fn(), rpcServer: { getAccount: vi.fn() },
}));
vi.mock('../src/core/rent', async (original) => ({ ...await original<object>(), readPrice: vi.fn() }));

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { fundForPrice, organizationUsable, runSetupStep, topUpOrganization, wasmSha256Hex } from '../src/core/org-setup';

const source = (f: string) => readFileSync(new URL(`../src/core/${f}`, import.meta.url), 'utf8');
const imports = (text: string) => [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1]!);

describe('browser-safe core modules', () => {
  it.each(['org-setup.ts', 'anchor.ts', 'host-errors.ts'])('%s imports no Node module', (f) => {
    const nodeImports = imports(source(f)).filter((m) => m.startsWith('node:') || ['fs', 'path', 'crypto', 'http', 'https', 'url'].includes(m));
    expect(nodeImports).toEqual([]);
  });

  it('anchor.ts uses only the SDK base package', () => {
    expect(imports(source('anchor.ts')).filter((m) => m.startsWith('@stellar/'))).toEqual(['@stellar/stellar-sdk/base']);
  });
});

describe('wasm checksum', () => {
  it('matches node:crypto sha256 and the shipped .sha256 file', () => {
    const wasm = new Uint8Array(readFileSync(new URL('../contracts/disburser/artifacts/disburser.wasm', import.meta.url)));
    const expected = readFileSync(new URL('../contracts/disburser/artifacts/disburser.wasm.sha256', import.meta.url), 'utf8').trim().split(/\s+/)[0];
    expect(wasmSha256Hex(wasm)).toBe(createHash('sha256').update(wasm).digest('hex'));
    expect(wasmSha256Hex(wasm)).toBe(expected);
  });
});

it('keeps transient RPC failures distinct from a missing organization', async () => {
  const timeout = new Error('RPC timed out');
  const cfg = vi.fn().mockRejectedValue(timeout);
  const getLedgerEntries = vi.fn().mockResolvedValue({ entries: [], latestLedger: 123 });
  const disburser = { config: cfg, server: { getLedgerEntries }, contractId: USDC.sac } as unknown as Disburser;
  await expect(organizationUsable(disburser, 'admin', new Uint8Array(32))).resolves.toBe(false);
  getLedgerEntries.mockResolvedValue({ entries: [{}] });
  await expect(organizationUsable(disburser, 'admin', new Uint8Array(32))).rejects.toBe(timeout);
  getLedgerEntries.mockResolvedValue({ entries: [] });
  await expect(organizationUsable(disburser, 'admin', new Uint8Array(32))).rejects.toBe(timeout);
  getLedgerEntries.mockRejectedValue(timeout);
  await expect(organizationUsable(disburser, 'admin', new Uint8Array(32))).rejects.toBe(timeout);
});

it('tops up a reusable contract with insufficient USDC for the demo', async () => {
  vi.mocked(sacBalance).mockImplementation(async (sac) => sac === USDC.sac ? 110_000_000n : 600_0000000n);
  vi.mocked(usdcBalance).mockResolvedValue('40');
  vi.mocked(sacTransfer).mockResolvedValue({ hash: 'hash' } as Awaited<ReturnType<typeof sacTransfer>>);
  const admin = Keypair.random();
  await topUpOrganization(admin, USDC.sac, undefined, 124_500_000n);
  expect(sacTransfer).toHaveBeenCalledWith(admin, USDC.sac, USDC.sac, 300_000_000n);
});

it('reads the number of the next transaction before the balance, so an earlier transfer that lands late refuses the new one', async () => {
  const order: string[] = [];
  const admin = Keypair.random();
  const source = new Account(admin.publicKey(), '7');
  vi.mocked(rpcServer.getAccount).mockImplementation(async () => { order.push('number'); return source; });
  vi.mocked(sacBalance).mockImplementation(async () => { order.push('balance'); return 0n; });
  vi.mocked(sacTransfer).mockReset().mockResolvedValue({ hash: 'hash' } as Awaited<ReturnType<typeof sacTransfer>>);
  await runSetupStep('fund-xlm', { keys: { admin, sender: admin, officer: admin }, contractId: USDC.sac, loadWasm: async () => new Uint8Array() });
  expect(order).toEqual(['number', 'balance']);
  expect(vi.mocked(sacTransfer).mock.calls[0]).toEqual([admin, expect.any(String), USDC.sac, expect.any(BigInt), source]);
});

describe('test XLM for a new organisation', () => {
  /** Settings at which one opening's rent is about `xlm`. */
  const costing = (xlm: number): RentSettings => {
    const settings = (stateBytes: bigint) =>
      ({ low: -17_000n, high: 10_000n, growth: 5_000n, targetBytes: 7_000_000_000n, denominator: 1_215n, temporaryDenominator: 2_430n, stateBytes });
    let bytes = 7_000_000_000n;
    while (openingRent(settings(bytes)) < BigInt(Math.round(xlm * 1e7))) bytes += 1_000_000n;
    return settings(bytes);
  };
  /** `held`: spendable XLM of an account that an interrupted setup left behind. */
  const funded = async (xlm: number | Error, held?: number) => {
    vi.mocked(accountExists).mockResolvedValue(held !== undefined);
    vi.mocked(fundWithFriendbot).mockReset().mockResolvedValue();
    vi.mocked(submitClassic).mockReset().mockResolvedValue({ hash: 'hash' });
    if (xlm instanceof Error) vi.mocked(readPrice).mockRejectedValue(xlm);
    else vi.mocked(readPrice).mockResolvedValue({ settings: costing(xlm), available: BigInt(held ?? 9_999) * 10_000_000n });
    const owner = Keypair.random().publicKey();
    await fundForPrice(owner, 10n);
    return { owner, accounts: vi.mocked(fundWithFriendbot).mock.calls.map(([key]) => key), merges: vi.mocked(submitClassic).mock.calls };
  };

  it('is one friendbot account while that is enough, or when the price is unknown', async () => {
    for (const price of [0.27, 14.5, 800, new Error('RPC timed out')]) {
      const { owner, accounts, merges } = await funded(price);
      expect(accounts).toEqual([owner]);
      expect(merges).toEqual([]);
    }
  });

  it('is completed when an earlier attempt stopped halfway', async () => {
    for (const [price, held, extra] of [[1_500, 9_999, 1], [2_500, 19_998, 1], [1_500, 19_998, 0], [50_000, 29_997, 2], [50_000, 49_995, 0], [14.5, 200, 0]] as const) {
      const { owner, accounts, merges } = await funded(price, held);
      expect(accounts).not.toContain(owner);
      expect([price, held, accounts.length, merges.length]).toEqual([price, held, extra, extra]);
    }
    vi.mocked(accountExists).mockResolvedValue(false);
    vi.mocked(readPrice).mockResolvedValue({ settings: costing(50_000), available: 99_990_000_000n });
    vi.mocked(fundWithFriendbot).mockReset().mockResolvedValueOnce().mockRejectedValueOnce(new Error('friendbot failed for G: 429')).mockResolvedValue();
    let merged = 0;
    vi.mocked(submitClassic).mockReset().mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      merged++;
      return { hash: 'hash' };
    });
    await expect(fundForPrice(Keypair.random().publicKey(), 10n)).rejects.toThrow('friendbot failed');
    expect(merged).toBe(3); // the others have finished, so a new attempt counts what they brought
  });

  it('is topped up from more test accounts, five in all at most, when storage is dear', async () => {
    for (const [price, extra] of [[1_500, 1], [2_500, 2], [50_000, 4]] as const) {
      const { owner, accounts, merges } = await funded(price);
      expect(accounts[0]).toBe(owner);
      expect(new Set(accounts).size).toBe(1 + extra);
      expect(merges).toHaveLength(extra);
      for (const [from, ops] of merges) {
        expect(accounts).toContain(from.publicKey());
        const { body } = ops[0]!;
        expect(body.type).toBe('accountMerge');
      }
    }
  });
});
