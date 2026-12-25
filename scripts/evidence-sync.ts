import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');
export const EVIDENCE_JSON = resolve(ROOT, 'docs/evidence.json');
const START = '<!-- tx-links:start -->';
const END = '<!-- tx-links:end -->';

export interface EvidenceTransaction {
  hash: string;
  url: string;
  status: 'SUCCESS' | 'FAILED';
  /** Total transaction fee. A rounded per-account fee cannot recover this value. */
  feeStroops: number | null;
}

export type Transactions = Record<string, EvidenceTransaction>;

/** The two transactions of the comparison in the recorded run, the ones on its picture, and the payment in the phone's recording. */
export function recordedTransactions(): Transactions {
  const { steps } = JSON.parse(readFileSync(resolve(ROOT, 'src/site/recorded-run.json'), 'utf8')) as { steps: { transactions: { hash: string; label: string }[] }[] };
  const named = (label: string, status: EvidenceTransaction['status']): EvidenceTransaction => {
    const { hash } = steps.flatMap(({ transactions }) => transactions).find((tx) => tx.label === label)!;
    return { hash, url: `https://stellar.expert/explorer/testnet/tx/${hash}`, status, feeStroops: null };
  };
  const { hash } = JSON.parse(readFileSync(resolve(ROOT, 'docs/measurements/phone-recording.json'), 'utf8')) as { hash: string };
  return {
    'recorded.plain': named('Plain payment', 'FAILED'), 'recorded.opening': named('Opening and first payment', 'SUCCESS'),
    phone: { hash, url: `https://stellar.expert/explorer/testnet/tx/${hash}`, status: 'SUCCESS', feeStroops: null },
  };
}

export function syncReferences(markdown: string, transactions: Transactions, skippedCashOutLink?: string): string {
  const start = markdown.indexOf(START);
  const end = markdown.indexOf(END);
  if (start < 0 || start !== markdown.lastIndexOf(START) || end < start || markdown.slice(end).trimEnd() !== END) {
    throw new Error('Expected one final tx-links block');
  }
  const body = markdown.slice(0, start);
  const keys = new Set([...body.matchAll(/\]\[tx-([^\]\r\n]+)\]/g)].map((m) => m[1]!));
  const lines = [...keys].map((key) => {
    if (!Object.hasOwn(transactions, key)) {
      if (key === 'cashOut' && skippedCashOutLink) return `[tx-cashOut]: ${skippedCashOutLink}`;
      throw new Error(`Unknown transaction key: ${key}`);
    }
    const { hash, url } = transactions[key]!;
    if (!/^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[a-f0-9]{64}$/.test(url) || url.slice(-64) !== hash) {
      throw new Error(`Invalid transaction: ${key}`);
    }
    return `[tx-${key}]: ${url}`;
  });
  const newline = body.includes('\r\n') ? '\r\n' : '\n';
  return body + [START, '', ...lines, '', END].join(newline) + markdown.slice(end + END.length);
}

/** Validate every document before replacing any block. */
export function prepareEvidenceSync(json: string): () => void {
  const evidence = JSON.parse(json);
  const documents = ['README.md', 'docs/SECURITY-MODEL.md', 'docs/DEVELOPMENT.md'].map((name) => {
    const path = resolve(ROOT, name);
    const text = readFileSync(path, 'utf8');
    const skipped = evidence.cashOutSkipped ? (name === 'README.md' ? 'docs/' : '') + 'EVIDENCE.md#flows' : undefined;
    return { path, text, next: syncReferences(text, { ...recordedTransactions(), ...evidence.transactions }, skipped) };
  });
  return () => {
    for (const { path, text, next } of documents) if (text !== next) writeFileSync(path, next);
  };
}

// Node can run this script directly without a build or a saved demo run.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sync = prepareEvidenceSync(readFileSync(EVIDENCE_JSON, 'utf8'));
  sync();
  console.log('Evidence links synced in README.md, docs/SECURITY-MODEL.md and docs/DEVELOPMENT.md');
}
