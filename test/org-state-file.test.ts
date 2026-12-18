
import { Keypair } from '@stellar/stellar-sdk';
import { beforeEach, expect, it, vi } from 'vitest';
import { ensureOrganization } from '../scripts/lib/setup';
import { USDC } from '../src/core/network';

const { disk, createOrganization, topUpOrganization, organizationUsable } = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  createOrganization: vi.fn(),
  topUpOrganization: vi.fn(),
  organizationUsable: vi.fn(),
}));

const name = (path: string) => path.split(/[\\/]/).at(-1)!;

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    existsSync: (path: string) => disk.has(name(path)),
    readFileSync: (path: string, encoding?: BufferEncoding) =>
      disk.has(name(path)) ? disk.get(name(path)) : encoding ? actual.readFileSync(path, encoding) : actual.readFileSync(path),
    mkdirSync: () => {},
    writeFileSync: (path: string, value: string) => { disk.set(name(path), value); },
    renameSync: (from: string, to: string) => {
      const value = disk.get(name(from));
      if (value === undefined) throw new Error('missing source file');
      disk.set(name(to), value);
      disk.delete(name(from));
    },
    unlinkSync: (path: string) => { disk.delete(name(path)); },
  };
});

vi.mock('../src/core/org-setup', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/core/org-setup')>(),
  createOrganization,
  topUpOrganization,
  organizationUsable,
  disburserAt: (contractId: string) => ({ contractId }),
  contractFloat: async () => ({ xlm: 600n, usdc: 30n }),
}));

const log = () => {};
let previous: string;

beforeEach(() => {
  vi.resetAllMocks();
  disk.clear();
  const key = Keypair.random();
  const saved = { publicKey: key.publicKey(), secret: key.secret() };
  previous = JSON.stringify({ network: 'testnet', admin: saved, sender: saved, officer: saved, contractId: USDC.sac, setupTxs: {} });
  disk.set('org.json', previous);
});

it('does not start a replacement after a transient availability error', async () => {
  organizationUsable.mockRejectedValue(new Error('RPC timed out'));
  await expect(ensureOrganization({ log })).rejects.toThrow('RPC timed out');
  expect(createOrganization).not.toHaveBeenCalled();
  expect(disk.get('org.json')).toBe(previous);
});

it('retains org.json through setup and funding failures, then archives it on success', async () => {
  createOrganization.mockImplementation(async ({ checkpoint }) => {
    const result = { contractId: USDC.sac, setupTxs: { deploy: 'new' } };
    checkpoint(result);
    expect(disk.get('org.json')).toBe(previous);
    return result;
  });
  topUpOrganization.mockRejectedValueOnce(new Error('funding failed'));
  await expect(ensureOrganization({ fresh: true, log })).rejects.toThrow('funding failed');
  expect(disk.get('org.json')).toBe(previous);
  expect(disk.has('org.previous.json')).toBe(false);
  const pending = [...disk.keys()].filter((key) => key.endsWith('.pending.json'));
  expect(pending).toHaveLength(1);
  expect(JSON.parse(disk.get(pending[0]!)!).setupTxs).toEqual({ deploy: 'new' });
  const org = await ensureOrganization({ fresh: true, log });
  expect(org.admin.secret()).not.toBe(JSON.parse(previous).admin.secret);
  expect(JSON.parse(disk.get('org.json')!).admin.secret).toBe(org.admin.secret());
  expect(disk.get('org.previous.json')).toBe(previous);
  expect([...disk.keys()].sort()).toEqual([...pending, 'org.json', 'org.previous.json'].sort());
});
