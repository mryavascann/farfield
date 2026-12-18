import { Keypair, Networks, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { buildTrustAuthEntry } from '../src/core/trust-auth';
import { USDC } from '../src/core/network';
import { renderEvidence } from '../scripts/lib/evidence';
import { claimKey, nonceKey, officerKey, rootEntry } from '../scripts/lib/force';
import { FlowRecorder, rejectionEvidenceStatus } from '../scripts/lib/report';

const CONTRACT = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';

describe('hand-built footprint keys', () => {
  it('Key::Claim and Key::Officer are persistent vec keys of the contract', () => {
    const id = new Uint8Array(32).fill(7);
    const k = claimKey(CONTRACT, id);
    if (k.type !== 'contractData') throw new Error('not contract data');
    const cd = k.contractData;
    expect(cd.durability.name).toBe('persistent');
    expect(cd.key.type).toBe('scvVec');
    const v = (cd.key as xdr.ScVal & { vec: xdr.ScVal[] }).vec;
    expect(v[0]!.type === 'scvSymbol' && v[0]!.sym.toString()).toBe('Claim');
    expect(officerKey(CONTRACT, id).toXdr('base64')).not.toBe(k.toXdr('base64'));
  });

  it('the nonce key of an entry is temporary, under the signer address, with its nonce', () => {
    const kp = Keypair.random();
    const e = buildTrustAuthEntry(kp.publicKey(), USDC.sac, 42n);
    const k = nonceKey(e) as unknown as { contractData: xdr.LedgerKeyContractData };
    expect(k.contractData.durability.name).toBe('temporary');
    const key = k.contractData.key as unknown as { type: string; nonceKey: { nonce: bigint } };
    expect(key.type).toBe('scvLedgerKeyNonce');
    expect(BigInt(key.nonceKey.nonce)).toBe(42n);
  });

  it('the hand-built root entry has no sub-invocations', () => {
    const e = rootEntry(CONTRACT, 'open_and_pay', [], Keypair.random().publicKey());
    expect(e.rootInvocation.subInvocations).toHaveLength(0);
    expect(e.credentials.type).toBe('sorobanCredentialsAddressV2');
  });
});

describe('flow results', () => {
  it('a skipped flow is SKIPPED, a failed check wins over a skip', () => {
    const f = new FlowRecorder('5a', 'Cash out');
    f.skip('anchor unreachable');
    expect(f.result().status).toBe('SKIPPED');
    f.check(false, 'x');
    expect(f.result().status).toBe('FAIL');
  });
});

describe('evidence', () => {
  const base = {
    network: 'testnet',
    startedAt: '2026-12-18T00:00:00.000Z',
    finishedAt: '2026-12-18T00:05:00.000Z',
    contractId: CONTRACT,
    wasmSha256: 'ab'.repeat(32),
    admin: Keypair.random().publicKey(),
    sender: Keypair.random().publicKey(),
    officer: Keypair.random().publicKey(),
    pass: true,
  };

  it.each([true, false])('uses an ASCII separator in the result line (pass=%s)', (pass) => {
    const flows = [new FlowRecorder('1', 'Offline registration').result()];
    const line = renderEvidence({ ...base, pass, flows }, null).split('\n').find((s) => s.startsWith('- Result:'));
    expect(line).toBe(`- Result: **${pass ? 'PASS' : 'FAIL'}** - 1 flow verified locally, 0 flows passed ledger checks`);
  });

  it('renders the flow table with links', () => {
    const f = new FlowRecorder('2', 'Single-transaction opening');
    f.tx('open_and_pay', 'a'.repeat(64));
    f.check(true, 'account_created with 1.6000000 XLM');
    const text = renderEvidence({ ...base, flows: [f.result()] }, null);
    expect(text).toContain('npm run demo -- --write-evidence');
    expect(text).toContain(`https://stellar.expert/explorer/testnet/tx/${'a'.repeat(64)}`);
    expect(text).toContain('account_created with 1.6000000 XLM');
    expect(text).toContain(Networks.TESTNET === 'Test SDF Network ; September 2015' ? 'Stellar testnet' : '');
  });

  it('reports local checks separately and formats the fee and fee-share threshold accurately', () => {
    const first = new FlowRecorder('1', 'Offline registration');
    const move = new FlowRecorder('5b', 'Move');
    move.details.paymentFeeStroops = '200';
    move.details.secondPaymentFeeStroops = '100';
    const rejection = new FlowRecorder('6', 'Rejections');
    rejection.details.rejections = [{ id: 'a', what: 'attempt', where: 'simulation only', expected: 'fail', error: 'rejected' }];
    const text = renderEvidence({ ...base, flows: [first.result(), move.result(), rejection.result()] }, null);
    expect(text).toContain('1 flow verified locally');
    expect(text).toContain('0.005 XLM');
    expect(text).toContain('200 | 0.0000200');
    expect(text).toContain('100 | 0.0000100');
    expect(text).toContain('submitted with hand-built resources after the simulation refused them');
    expect(text).toContain('**FAIL**');
    expect(text).toContain('SIMULATION_ONLY');
  });

  it('refuses to write a secret key', () => {
    const f = new FlowRecorder('2', 'Single-transaction opening');
    f.check(true, `leaked ${Keypair.random().secret()}`);
    expect(() => renderEvidence({ ...base, flows: [f.result()] }, null)).toThrow(/secret key/);
  });
});

it('requires failed ledger status and a matching verified hash for rejection evidence', () => {
  const hash = 'a'.repeat(64);
  expect(rejectionEvidenceStatus('NOT_SUBMITTED')).toBe('SIMULATION_ONLY');
  expect(rejectionEvidenceStatus('FAILED', hash)).toBe('SIMULATION_ONLY');
  expect(rejectionEvidenceStatus('FAILED', hash, { hash: 'b'.repeat(64), successful: false })).toBe('SIMULATION_ONLY');
  expect(rejectionEvidenceStatus('FAILED', hash, { hash })).toBe('SIMULATION_ONLY');
  expect(rejectionEvidenceStatus('FAILED', hash, { hash, successful: true })).toBe('UNEXPECTED_SUCCESS');
  expect(rejectionEvidenceStatus('FAILED', hash, { hash, successful: false })).toBe('FAILED');
});
