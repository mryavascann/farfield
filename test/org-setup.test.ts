import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { wasmSha256Hex } from '../src/core/org-setup';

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
