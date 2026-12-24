/**
 * Keep the ledger records of every transaction the documents link to in docs/ledger, one file each.
 * Existing files are never rewritten. Extra transaction hashes can be given as arguments.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { xdr } from '@stellar/stellar-sdk';
import { TESTNET } from '../src/core/network';
import { FROZEN_DIR, checkFrozen, type FrozenTransaction } from './lib/frozen';

const ROOT = resolve(import.meta.dirname, '..');

export function linkedTransactions(): string[] {
  const files = ['README.md', 'src/site/recorded-run.json', 'src/site/example-programme.json', ...['docs', 'docs/measurements'].flatMap((dir) =>
    readdirSync(resolve(ROOT, dir)).filter((name) => /\.(md|json)$/.test(name)).map((name) => `${dir}/${name}`))];
  const text = files.map((file) => readFileSync(resolve(ROOT, file), 'utf8')).join('\n');
  return [...new Set([...text.matchAll(/(?:\/tx\/|"hash":")([0-9a-f]{64})/g)].map((m) => m[1]!))].sort();
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      return await response.json() as T;
    } catch (error) {
      if (attempt === 4) throw error;
    }
  }
}

async function rpc<T>(method: string, params: object): Promise<T> {
  const answer = await json<{ result?: T; error?: { message: string } }>(TESTNET.rpcUrl, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!answer.result) throw new Error(`${method}: ${answer.error?.message ?? 'no result'}`);
  return answer.result;
}

/** Horizon returns at most 200 effects at once; a batch of 29 has more. */
async function allEffects(url: string): Promise<FrozenTransaction['effects']> {
  const records: FrozenTransaction['effects']['_embedded']['records'] = [];
  for (let cursor = ''; ;) {
    const page = (await json<{ _embedded: { records: Array<(typeof records)[number] & { paging_token: string }> } }>(`${url}/effects?limit=200${cursor}`))._embedded.records;
    records.push(...page);
    if (page.length < 200) return { _embedded: { records } };
    cursor = `&cursor=${page.at(-1)!.paging_token}`;
  }
}

async function freeze(hash: string): Promise<void> {
  const horizon = `${TESTNET.horizonUrl}/transactions/${hash}`;
  const [transaction, effects, result] = await Promise.all([
    json<FrozenTransaction['transaction']>(horizon), allEffects(horizon),
    rpc<FrozenTransaction['rpc']>('getTransaction', { hash }),
  ]);
  const { ledgers } = await rpc<{ ledgers: Array<{ hash: string; sequence: number; metadataXdr: string }> }>(
    'getLedgers', { startLedger: transaction.ledger, pagination: { limit: 1 } });
  const closed = ledgers[0]!;
  const meta = xdr.LedgerCloseMeta.fromXdr(closed.metadataXdr, 'base64').value;
  const results = new xdr.TransactionResultSet({ results: meta.txProcessing.map((tx) => tx.result) });
  const record: FrozenTransaction = {
    transaction, effects, rpc: result,
    ledger: { sequence: closed.sequence, hash: closed.hash, headerXdr: meta.ledgerHeader.header.toXdr('base64'), resultSetXdr: results.toXdr('base64') },
  };
  checkFrozen(hash, record);
  writeFileSync(resolve(FROZEN_DIR, `${hash}.json`), JSON.stringify(record) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(FROZEN_DIR, { recursive: true });
  const missing = [...linkedTransactions(), ...process.argv.slice(2)].filter((hash) => !existsSync(resolve(FROZEN_DIR, `${hash}.json`)));
  for (let i = 0; i < missing.length; i += 4) await Promise.all(missing.slice(i, i + 4).map(freeze));
  console.log(`${missing.length} transactions added to docs/ledger`);
}
