import { Keypair } from '@stellar/stellar-sdk/base';
import { describe, expect, it, vi } from 'vitest';
import { USDC } from '../src/core/network';
import { newOrgState, type OrgState, type PaymentRecord, type Registration } from '../src/org/model';
import { paymentReport, reportFileName, type LedgerRecord } from '../src/org/payment-report';

const NOW = '2026-12-22T09:00:00.000Z';
const [A, B, C] = ['a', 'b', 'c'].map((letter) => letter.repeat(64)) as [string, string, string];
const HEADER = 'Receiver.ExternalID,ReceiverWallet.Address,Amount,Asset.Code,Asset.Issuer,StellarTransactionID,Status,Tranche,LedgerClosedAt';

function person(ref: string, payments: PaymentRecord[], status: Registration['status'] = 'paid'): Registration {
  return {
    token: '', recipient: Keypair.random().publicKey(), addressCode: '0000', validUntilLedger: 1, receivedAt: NOW,
    source: 'paste', status, ref, payments,
  };
}
const paid = (hash: string, tranche: number, amount: string): PaymentRecord =>
  ({ kind: tranche === 1 ? 'opening' : 'tranche', hash, amount, tranche, at: 'the clock of this browser' });

function org(...registrations: Registration[]): OrgState {
  const secret = () => Keypair.random().secret();
  return { ...newOrgState({ admin: secret(), sender: secret(), officer: secret() }, 'salt', NOW), registrations };
}
const closed: Record<string, string> = { [A]: '2026-12-22T09:01:00Z', [B]: '2026-12-22T09:03:00Z', [C]: '2026-12-22T09:02:00Z' };
const ledger = (change: Partial<LedgerRecord> = {}) => vi.fn(async (hash: string): Promise<LedgerRecord> =>
  ({ hash, successful: true, created_at: closed[hash]!, ...change }));
const rows = (csv: string) => csv.replace(/^\uFEFF/, '').split('\r\n');

describe('payment report', () => {
  it('writes one row per confirmed tranche in ledger order, and asks once per transaction', async () => {
    const one = person('HH-0001', [paid(A, 1, '45.0000000'), paid(B, 2, '15')]);
    const two = person('HH-0002', [paid(A, 1, '4.5')]);
    const moved = person('HH-0003', [paid(C, 1, '2')], 'unbound');
    const waiting = person('HH-0004', [], 'attested');
    const read = ledger();
    const csv = await paymentReport(org(one, two, moved, waiting), read);
    const row = (who: Registration, amount: string, hash: string, tranche: number) =>
      [who.ref, who.recipient, amount, 'USDC', USDC.issuer, hash, 'SUCCESS', tranche, closed[hash]].join(',');
    expect(rows(csv)).toEqual([
      HEADER, row(one, '45.0000000', A, 1), row(two, '4.5000000', A, 1), row(moved, '2.0000000', C, 1), row(one, '15.0000000', B, 2), '',
    ]);
    expect(read.mock.calls.map(([hash]) => hash).sort()).toEqual([A, B, C]);
    expect(csv).not.toContain('the clock of this browser');
  });

  it('keeps every programme number in one cell and out of the reach of spreadsheet formulas', async () => {
    const numbers = ['Hané "12", kat 3', '=HYPERLINK("http://x.example")', '+905', '-1', '@cmd', 'HH;=1+1;x', 'HH-0001'];
    const csv = await paymentReport(org(...numbers.map((ref) => person(ref, [paid(A, 1, '1')]))), ledger());
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(rows(csv).slice(1, -1).map((line) => line.slice(0, line.indexOf(',G')))).toEqual([
      '"Hané ""12"", kat 3"', '"\'=HYPERLINK(""http://x.example"")"', "'+905", "'-1", "'@cmd", '"HH;=1+1;x"', 'HH-0001',
    ]);
  });

  it.each([
    ['a failed transaction', { successful: false }],
    ['another transaction', { hash: B }],
    ['no closing time', { created_at: 'soon' }],
  ])('makes no file when the ledger answers with %s', async (_name, change) => {
    await expect(paymentReport(org(person('HH-0001', [paid(A, 1, '1')])), ledger(change))).rejects.toThrow(/aaaaaa/);
  });

  it('makes no partial file when one payment cannot be read', async () => {
    const read = ledger();
    read.mockRejectedValueOnce(new Error('Horizon 429'));
    await expect(paymentReport(org(person('HH-0001', [paid(A, 1, '1'), paid(B, 2, '1')])), read)).rejects.toThrow('Horizon 429');
  });

  it('reads a long programme a few transactions at a time', async () => {
    let open = 0, most = 0;
    const many = Array.from({ length: 23 }, (_, i) => person(`HH-${i}`, [paid(i.toString(16).padStart(64, '0'), 1, '1')]));
    const csv = await paymentReport(org(...many), async (hash) => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 1));
      open--;
      return { hash, successful: true, created_at: NOW };
    });
    expect(rows(csv)).toHaveLength(25);
    expect(most).toBeLessThanOrEqual(5);
  });

  it('names the file by date', () => {
    expect(reportFileName(new Date(NOW))).toBe('farfield-payments-2026-12-22.csv');
  });
});
