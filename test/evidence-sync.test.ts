import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderEvidenceJson } from '../scripts/lib/evidence';
import { recordedTransactions, syncReferences } from '../scripts/evidence-sync';
import { FlowRecorder, REJECTION_IDS } from '../scripts/lib/report';
import { explorerTxUrl } from '../src/core/network';

const read = (file: string) => readFileSync(file, 'utf8');
const source = () => JSON.parse(read('docs/evidence.json'));

describe('published evidence', () => {
  it('indexes every reported transaction under its own stable key', () => {
    const md = read('docs/EVIDENCE.md');
    const data = source();
    const batch = JSON.parse(read('docs/measurements/batch.json'));
    for (const value of [data.startedAt, data.finishedAt, data.contractId, data.wasmSha256]) expect(md).toContain(value);
    const tx = data.transactions;
    const keys = ['opening', 'nextTranche', 'batch8', 'todayFailed', 'todayOpened', 'classicPresigned', ...(tx.cashOut ? ['cashOut'] : []), 'moveWithFeeShare', 'moveWithoutFeeShare'];
    const flowTable = md.split('### The token')[0]!;
    const hashes = [...flowTable.matchAll(/\/tx\/([a-f0-9]{64})/g)].map((m) => m[1]);
    expect(keys.map((key) => tx[key].hash)).toEqual(hashes.slice(0, keys.length));
    for (const id of REJECTION_IDS) {
      const row = md.split('\n').find((line) => line.startsWith(`| 6${id} |`))!;
      const proof = tx[`rejection.${id}`];
      expect(row).toContain(proof.url);
      expect(proof.status).toBe('FAILED');
      expect(row).toContain(proof.feeStroops.toLocaleString('en-US'));
    }
    expect(tx.todayFailed.status).toBe('FAILED');
    expect(tx.batch29).toMatchObject({ hash: batch.real.hash, feeStroops: Number(batch.real.feeCharged) });
    expect(tx.batch30).toMatchObject({ hash: batch.boundary.hash, status: 'FAILED' });
    for (const { hash, url } of Object.values(tx) as { hash: string; url: string }[]) {
      expect(url).toBe(explorerTxUrl(hash));
      expect([...hashes, batch.real.hash, batch.boundary.hash]).toContain(hash);
    }
  });

  it.each(['README.md', 'docs/SECURITY-MODEL.md', 'docs/DEVELOPMENT.md'])('keeps %s in sync, changing only the final block', (file) => {
    const doc = read(file);
    const tx = { ...recordedTransactions(), ...source().transactions };
    // The hash of the contract file is no transaction.
    const bare = (text: string) => text.replace(source().wasmSha256, '');
    const skipped = source().cashOutSkipped ? 'docs/EVIDENCE.md#flows' : undefined;
    const sync = (text: string) => syncReferences(text, tx, skipped);
    const once = sync(doc);
    expect(once).toBe(doc);
    expect(sync(once)).toBe(once);
    const [body, block] = doc.split('<!-- tx-links:start -->');
    expect(bare(body!)).not.toMatch(/\/tx\/|[a-f0-9]{64}/);
    const keys = new Set([...body!.matchAll(/\]\[tx-([^\]]+)\]/g)].map((m) => m[1]!));
    expect(keys.size).toBeGreaterThan(5);
    if (skipped && !tx.cashOut && keys.delete('cashOut')) expect(block).toContain(`[tx-cashOut]: ${skipped}`);
    for (const key of keys) expect(block).toContain(`[tx-${key}]: ${tx[key].url}`);
    const hashes = [...bare(doc).matchAll(/[a-f0-9]{64}/g)].map(([hash]) => hash);
    expect(hashes.sort()).toEqual([...keys].map((key) => tx[key].hash).sort());
    const stale = doc.replace(tx.opening.url, 'old');
    expect(sync(stale)).toBe(doc);
    expect(() => sync(doc.replace('][tx-opening]', '][tx-unknown]'))).toThrow(/unknown/i);
  });

  it('replaces a skipped withdrawal with the run report and preserves the surrounding text', () => {
    const doc = '[Cash out][tx-cashOut]\r\n\r\n<!-- tx-links:start -->\r\n\r\n[tx-cashOut]: old\r\n\r\n<!-- tx-links:end -->\r\n';
    expect(syncReferences(doc, {}, 'docs/EVIDENCE.md#flows')).toBe(doc.replace('old', 'docs/EVIDENCE.md#flows'));
    expect(() => syncReferences(doc, {})).toThrow(/cashOut/);
    expect(() => syncReferences(doc + 'extra text', {})).toThrow(/block/);
  });

  it('separates the two comparison fees and keeps the full batch fee', () => {
    const compare = new FlowRecorder('+', 'Compare');
    compare.tx('classic payment', 'a'.repeat(64), 'FAILED');
    compare.tx('open_and_pay', 'b'.repeat(64));
    compare.details.metrics = { feeCharged: '1850001' };
    compare.details.classicFeeStroops = '100';
    const batch = new FlowRecorder('4', 'Batch');
    batch.tx('open_and_pay', 'c'.repeat(64));
    batch.details.metrics = { feeCharged: '13808819' };
    const data = JSON.parse(renderEvidenceJson({ ...source(), flows: [compare.result(), batch.result()] }, JSON.parse(read('docs/measurements/batch.json'))));
    expect(data.transactions.todayFailed).toMatchObject({ feeStroops: 100, status: 'FAILED' });
    expect(data.transactions.todayOpened.feeStroops).toBe(1850001);
    expect(data.transactions.batch8.feeStroops).toBe(13808819);
    expect(data.transactions.batch29).toEqual(source().transactions.batch29);
    expect(data.transactions.batch30).toEqual(source().transactions.batch30);
  });

  it('uses labels and verified rejections, never raw run details or transaction order', () => {
    const move = new FlowRecorder('5b', 'Move');
    move.tx('second move, no fee share', 'b'.repeat(64));
    move.tx('move to a wallet with no XLM', 'a'.repeat(64));
    move.details.paymentFeeStroops = '200';
    move.details.secondPaymentFeeStroops = '100';
    move.details.private = 'must never leave';
    const rejection = new FlowRecorder('6', 'Rejections');
    rejection.tx('6c replay', 'c'.repeat(64), 'FAILED');
    rejection.details.rejections = [
      { id: 'c', hash: 'c'.repeat(64), where: 'FAILED', feeCharged: '123' },
      { id: 'a', hash: 'a'.repeat(64), where: 'SIMULATION_ONLY' },
    ];
    const run = { ...source(), flows: [move.result(), rejection.result()] };
    const json = renderEvidenceJson(run, null);
    expect(json).not.toContain('must never leave');
    const tx = JSON.parse(json).transactions;
    expect(tx.moveWithFeeShare).toEqual({ hash: 'a'.repeat(64), url: explorerTxUrl('a'.repeat(64)), status: 'SUCCESS', feeStroops: 200 });
    expect(tx.moveWithoutFeeShare.feeStroops).toBe(100);
    expect(tx['rejection.c'].feeStroops).toBe(123);
    expect(tx['rejection.a']).toBeUndefined();
    expect(tx.opening).toBeUndefined();
    for (const secret of ['S' + 'A'.repeat(55), 'eyJabcdefghij.abcdefghij.abc', 'abandon '.repeat(11) + 'about']) {
      expect(() => renderEvidenceJson({ ...run, contractId: secret }, null)).toThrow(/refusing to write evidence/);
    }
  });
});
