import { Keypair } from '@stellar/stellar-sdk';
import type { Disburser } from '../src/core/disburser';
import { USDC } from '../src/core/network';
import { sacBalance, sacTransfer, usdcBalance } from '../src/core/testnet';

vi.mock('../src/core/testnet', () => ({ sacBalance: vi.fn(), sacTransfer: vi.fn(), usdcBalance: vi.fn(), rpcServer: {} }));

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { organizationUsable, topUpOrganization, wasmSha256Hex } from '../src/core/org-setup';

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
