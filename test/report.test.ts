import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkedTransactions } from '../scripts/evidence-freeze';
import { checkFrozen, readFrozen } from '../scripts/lib/frozen';
import { verifyProgramme } from '../scripts/lib/programme';
import { TESTNET, fromStroops, toStroops } from '../src/core/network';
import { paymentReport } from '../src/org/payment-report';
import { siteIndexCsp } from '../src/site/page';
import { reportHtml } from '../src/site/report';
import { reportFacts, type ExampleProgramme } from '../src/site/report-facts';

const file = readFileSync(resolve(import.meta.dirname, '../src/site/example-programme.json'), 'utf8');
const programme = JSON.parse(file) as ExampleProgramme;
const outcome = (hash: string) => checkFrozen(hash, readFrozen(hash));
const facts = () => reportFacts(programme, outcome);
const page = async (repoUrl = '') => reportHtml({ styles: '', repoUrl, report: await facts() });
/** The same programme with one thing changed. */
const changed = (change: (copy: ExampleProgramme) => void) => {
  const copy = structuredClone(programme);
  change(copy);
  return copy;
};
const words = (html: string) => html.split(/<body[^>]*>/)[1]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const hashes = [...new Set(programme.registrations.flatMap((person) => person.payments.map(({ hash }) => hash)))];

describe('the example programme', () => {
  it('is a run of one contract: eight people, three of them paid twice, each amount as the manager signed it', () => {
    expect(programme.registrations).toHaveLength(8);
    expect(programme.registrations.map(({ ref }) => ref)).toEqual(Array.from({ length: 8 }, (_, i) => `HH-010${i + 1}`));
    expect(new Set(programme.registrations.map(({ recipient }) => recipient)).size).toBe(8);
    expect(programme.registrations.filter(({ payments }) => payments.length === 2)).toHaveLength(3);
    expect(verifyProgramme(programme, readFrozen)).toMatch(/8 people, 11 payments/);
  });

  it.each<[string, (copy: ExampleProgramme) => void]>([
    ['an amount', (p) => { p.registrations[0]!.payments[0]!.amount = '46.0000000'; }],
    ['who was paid', (p) => { p.registrations[0]!.recipient = p.registrations[1]!.recipient; }],
    ['a programme number', (p) => { p.registrations[0]!.ref = 'HH-0109'; }],
    ['the number of a payment', (p) => { p.registrations[0]!.payments[1]!.tranche = 3; }],
    ['the contract', (p) => { p.contract = 'CAOWYU2ZGMFDFXTBWKHLKJTCTHQWG5R5GCZIBACSIK25DZ5DTIBQDDIZ'; }],
    ['somebody left out', (p) => { p.registrations.pop(); }],
    ['a payment left out', (p) => { p.registrations[1]!.payments.pop(); }],
  ])('does not hold after a change: %s', (_what, change) => {
    expect(() => verifyProgramme(changed(change), readFrozen)).toThrow();
  });

  it('has every transaction in docs/ledger, and no secret key in its file', () => {
    for (const hash of [...hashes, ...programme.setup.map((step) => step.hash)]) expect(linkedTransactions()).toContain(hash);
    expect(file).not.toMatch(/\bS[A-Z2-7]{55}\b/);
  });
});

describe('the example report', () => {
  it('counts its large figures from the ledger records', async () => {
    // Again from the records alone, without the programme's own list of amounts.
    const paid = hashes.flatMap((hash) => outcome(hash).payments);
    const total = paid.reduce((sum, { amount }) => sum + toStroops(amount), 0n);
    const deposited = programme.setup.flatMap(({ hash }) => outcome(hash).payments).filter(({ to }) => to === programme.contract)
      .reduce((sum, { amount }) => sum + toStroops(amount), 0n);
    const report = await facts();
    expect(report).toMatchObject({ people: new Set(paid.map(({ to }) => to)).size, payments: paid.length, paid: total, deposited, left: deposited - total });
    expect([report.people, report.payments, fromStroops(report.paid), fromStroops(report.left)]).toEqual([8, 11, '735.5000000', '164.5000000']);
  });

  it('stops the build when a payment is not what the ledger says', async () => {
    await expect(reportFacts(changed((p) => { p.registrations[0]!.payments[0]!.amount = '46.0000000'; }), outcome)).rejects.toThrow(/amount/);
    await expect(reportFacts(changed((p) => { p.registrations.pop(); }), outcome)).rejects.toThrow(/amount/);
    await expect(reportFacts(changed((p) => { p.setup = p.setup.filter(({ name }) => name !== 'fundUsdc'); }), outcome)).rejects.toThrow(/deposit/);
  });

  it('gives the file that the app would give, with the rows the page shows', async () => {
    const report = await facts();
    const csv = await paymentReport(programme, async (hash) => {
      const { transaction } = readFrozen(hash);
      return { hash: transaction.hash, successful: transaction.successful, created_at: transaction.created_at };
    });
    expect(report.csv).toBe(csv);
    expect(report.fileName).toBe('farfield-payments-2026-12-24.csv');
    const lines = csv.trim().split('\r\n').slice(1).map((line) => line.split(','));
    const html = await page();
    const rows = [...html.split('<tbody>')[1]!.split('</tbody>')[0]!.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([, row]) => row!);
    expect(rows).toHaveLength(lines.length);
    expect(html).toContain('Ledger closed (UTC)');
    for (const [index, [ref, address, amount, , , hash, , tranche, closedAt]] of lines.entries()) {
      const row = rows[index]!;
      expect(row).toContain(ref);
      expect(row).toContain(`title="${address}"`);
      expect(row).toContain(`>${Number(amount).toFixed(2)}<`);
      expect(row).toContain(tranche === '1' ? 'First' : 'Second');
      expect(row).toContain(`datetime="${closedAt}"`);
      // The time that is read is the ledger's too, wherever the build runs.
      expect(row).toContain(`>24 Dec, ${closedAt!.slice(11, 19)}<`);
      expect(row).toContain(`href="${TESTNET.explorerTxBase}${hash}"`);
    }
    expect(html).toContain(`href="${report.fileName}" download`);
  });

  it('says at its top what is invented and what is real, and once that a real file is not public', async () => {
    const html = await page();
    const label = 'Example programme, 24 Dec 2026. Fictional people, real testnet transactions, not live.';
    expect(words(html).indexOf(label)).toBeLessThan(5);
    expect(words(html)).toMatch(/In a real programme this file stays with the organisation; no public link is made\./);
    // Nothing is read from the address, and there is nothing to share.
    expect(html).not.toMatch(/<script|location|[?&]report=/);
    expect(words(html)).not.toMatch(/share|copy link/i);
    expect(html).toContain(`content="${siteIndexCsp()}"`);
    expect(html).toContain(`href="https://stellar.expert/explorer/testnet/contract/${programme.contract}"`);
    // Every figure is computed, none is typed.
    const source = ['report.ts', 'report-facts.ts'].map((name) => readFileSync(resolve(import.meta.dirname, '../src/site', name), 'utf8')).join('');
    expect(source).not.toMatch(/735|164\.5|\b900\b|HH-01/);
  });

  it('links the kept records only where the repository is known', async () => {
    expect(await page()).not.toContain('docs/ledger');
    expect(await page('https://example.org/farfield/')).toContain('href="https://example.org/farfield/tree/main/docs/ledger"');
    expect(existsSync(resolve(import.meta.dirname, '../docs/ledger'))).toBe(true);
  });
});
