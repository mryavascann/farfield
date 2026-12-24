/** Check the published evidence without a network, from the ledger records in docs/ledger. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { failureMentions } from '../src/core/host-errors';
import { linkedTransactions } from './evidence-freeze';
import { EVIDENCE_JSON, type EvidenceTransaction, type Transactions } from './evidence-sync';
import type { ExampleProgramme } from '../src/site/report-facts';
import { checkFrozen, creditsMatchPayments, frozenHashes, readFrozen, type CheckedTransaction, type FrozenTransaction } from './lib/frozen';
import { verifyProgramme } from './lib/programme';

/** How many accounts each opening opened. */
const OPENINGS: Record<string, number> = { opening: 1, batch8: 8, todayOpened: 1, batch29: 29 };
/** Why the network refused each transaction. */
const REFUSALS: Record<string, string> = {
  todayFailed: 'paymentNoDestination',
  batch30: 'invokeHostFunctionResourceLimitExceeded',
  'rejection.a': 'WrongTranche', 'rejection.b': 'ClaimAlreadyBound', 'rejection.c': 'nonce already exists',
  'rejection.d': 'Unauthorized function call for address', 'rejection.e': 'failed ED25519 verification',
  'rejection.f': 'signature has expired', 'rejection.g': 'UnknownOfficer', 'rejection.h': 'OfficerInactive',
  'rejection.i': 'failed ED25519 verification', 'rejection.j': 'OfficerDailyCapExceeded',
  'rejection.k': 'FirstTrancheCapExceeded', 'rejection.l': 'Unauthorized function call for address',
};

/** One line about what a checked record shows. Throws when it does not show what the evidence says. */
export function verifyClaim(key: string, claim: EvidenceTransaction, tx: CheckedTransaction): string {
  const expect = (holds: boolean, what: string) => { if (!holds) throw new Error(what); };
  expect((claim.status === 'SUCCESS') === tx.successful, `recorded as ${claim.status}, but the ledger says otherwise`);
  expect(claim.feeStroops === null || claim.feeStroops === tx.feeStroops, `fee ${claim.feeStroops} is not ${tx.feeStroops}`);
  const refusal = REFUSALS[key];
  if (refusal) {
    const { failure, resultCode } = tx;
    expect(resultCode === refusal || failure?.contractError === refusal || (!!failure && failureMentions(failure, refusal)), `not refused for "${refusal}"`);
    return `refused: ${refusal}`;
  }
  expect(creditsMatchPayments(tx), 'the credited USDC does not match what was paid');
  const count = OPENINGS[key];
  if (!count) return tx.payments.length ? `paid ${tx.payments.map((p) => p.amount).join(', ')} USDC` : tx.resultCode;
  const opened = tx.effects.filter((e) => e.type === 'account_created').map((e) => e.account).sort();
  const trustlines = tx.effects.filter((e) => e.type === 'trustline_created' && e.asset_code === 'USDC').map((e) => e.account).sort();
  const paid = tx.payments.map((p) => p.to).sort();
  expect(opened.length === count, `opened ${opened.length} accounts, not ${count}`);
  for (const [what, accounts] of Object.entries({ 'got a USDC trustline': trustlines, 'were paid': paid, 'signed trust and nothing else': [...tx.trustOnly].sort() })) {
    expect(accounts.join() === opened.join(), `the opened accounts are not the ones that ${what}`);
  }
  return `opened and paid ${count === 1 ? '1 account' : `${count} accounts`}, each signed only trust`;
}

export function verifyEvidence(
  evidence: { transactions: Transactions }, hashes: string[], read: (hash: string) => FrozenTransaction,
): Array<{ key: string; hash: string; text: string; ok: boolean }> {
  const named = Object.entries(evidence.transactions).map(([key, tx]) => ({ key, hash: tx.hash }));
  const names = new Set(named.map(({ hash }) => hash));
  const linked = [...new Set(hashes)].filter((hash) => !names.has(hash)).map((hash) => ({ key: undefined, hash }));
  return [...named, ...linked].map(({ key, hash }) => {
    try {
      const tx = checkFrozen(hash, read(hash));
      const text = key ? verifyClaim(key, evidence.transactions[key]!, tx) : `${tx.successful ? 'succeeded' : 'refused'}: ${tx.resultCode}`;
      return { key: key ?? 'linked', hash, text: `ledger ${tx.ledger}, ${text}`, ok: true };
    } catch (error) {
      return { key: key ?? 'linked', hash, text: error instanceof Error ? error.message : String(error), ok: false };
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = verifyEvidence(JSON.parse(readFileSync(EVIDENCE_JSON, 'utf8')) as { transactions: Transactions },
    [...frozenHashes(), ...linkedTransactions()], readFrozen);
  for (const { key, hash, text, ok } of rows) console.log(`${ok ? 'ok ' : '!! '} ${key.padEnd(20)} ${hash.slice(0, 10)}…  ${text}`);
  const programme = JSON.parse(readFileSync(resolve(import.meta.dirname, '../src/site/example-programme.json'), 'utf8')) as ExampleProgramme;
  console.log(`ok  example report       ${verifyProgramme(programme, readFrozen)}`);
  const failed = rows.filter((row) => !row.ok).length;
  console.log(failed ? `\nFAIL: ${failed} of ${rows.length} records do not hold`
    : `\nPASS: ${rows.length} kept records, each followed from its signed envelope to the hash of its ledger header, without a network`);
  process.exitCode = failed ? 1 : 0;
}
