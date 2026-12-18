/**
 * Airplane Mode demo on Stellar TESTNET. One command, no prior setup:
 *
 *   npm run demo            reuse the organization in .airplane/ if it still works
 *   npm run demo -- --fresh new keys, new contract
 *
 * Flows in this version:
 *   2  Single-transaction opening
 *   3  Next tranche
 *   4  Batch opening
 *   +  Today's path vs Airplane Mode
 * Every flow is verified on Horizon. Exit code is non-zero if any check fails.
 * Results: .airplane/runs/<time>.json and .airplane/runs/latest.json (no secret keys).
 */
import { checkPayoutEffects } from '../src/core/effects';
import { ACCOUNT_OPENING_STROOPS, USDC, fromStroops, toStroops } from '../src/core/network';
import {
  accountExists,
  accountTransactionHashes,
  classicUsdcPayment,
  horizonTransaction,
  latestLedger,
  operationResultCodes,
  transactionEffects,
  usdcBalance,
  waitFor,
} from '../src/core/testnet';
import type { CallResult } from '../src/core/disburser';
import { FlowRecorder, printFlow, printSummary, saveRun, type FlowResult } from './lib/report';
import { attest, signOffline, type OfflineRecipient } from './lib/recipients';
import { STATE_DIR, ensureOrganization, type Organization } from './lib/setup';

const BATCH_SIZE = 8;
const OPENING_XLM = fromStroops(ACCOUNT_OPENING_STROOPS);

interface Ctx {
  org: Organization;
  runId: string;
}

interface OpenedClaim {
  recipient: OfflineRecipient;
  paid: bigint;
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

function metricsOf(res: CallResult) {
  const m = res.prepared.metrics;
  return {
    instructions: m.instructions,
    readEntries: m.readOnlyEntries,
    writeEntries: m.readWriteEntries,
    writeBytes: m.writeBytes,
    envelopeBytes: m.txSizeBytes,
    contractEventsBytes: m.contractEventsBytes,
    resourceFee: m.resourceFee,
    feeCharged: res.feeCharged,
  };
}

/** Horizon effects for one recipient: account_created, USDC trustline_created, account_credited. */
async function verifyOpening(f: FlowRecorder, hash: string, recipient: string, amount: bigint): Promise<void> {
  const want = fromStroops(amount);
  const effects = await waitFor(
    () => transactionEffects(hash),
    (e) => checkPayoutEffects(e, recipient, want).ok,
  );
  const c = checkPayoutEffects(effects, recipient, want, OPENING_XLM);
  f.check(!!c.accountCreated && c.accountCreated.starting_balance === OPENING_XLM, `account_created with ${OPENING_XLM} XLM`);
  f.check(!!c.trustlineCreated, 'trustline_created for USDC');
  f.check(!!c.accountCredited && c.accountCredited.amount === want, `account_credited ${want} USDC`);
}

async function singleOpening(ctx: Ctx): Promise<{ result: FlowResult; claim?: OpenedClaim }> {
  const f = new FlowRecorder('2', 'Single-transaction opening');
  const { org } = ctx;
  try {
    const lastKnownLedger = await latestLedger();
    const r = await signOffline(`${ctx.runId}/flow2`, lastKnownLedger);
    f.check(r.blockedNetworkCalls === 0, 'recipient key made and trust signed with the network locked (0 network calls)');
    f.details.recipient = r.publicKey;
    f.details.signedScope = r.signedScope;
    f.details.authEntryBytes = r.authEntryBytes;

    const amount = toStroops('2.5'); // chosen after the signature; the signature carries no amount
    f.details.amountChosenAfterSignature = { signedAt: r.signedAt, amountChosenAt: new Date().toISOString(), amount: fromStroops(amount) };
    const opening = await attest(org.disburser, org.officer, r, amount);
    const res = await org.disburser.openAndPay([opening], [r.trustAuth], { admin: org.admin, sender: org.sender });
    f.tx('open_and_pay', res.hash);
    f.details.metrics = metricsOf(res);

    f.check(
      sameSet(res.prepared.authorizers, [org.admin.publicKey(), r.publicKey]),
      'authorized by the admin and the recipient\'s offline trust signature only',
      `unexpected authorizers: ${res.prepared.authorizers.join(', ')}`,
    );
    const htx = await waitFor(() => horizonTransaction(res.hash), (t) => !!t.hash);
    f.check(
      htx.successful && htx.source_account === org.sender.publicKey() && org.sender.publicKey() !== org.admin.publicKey(),
      `submitted and paid for by a separate sender account (${org.sender.publicKey().slice(0, 6)}…)`,
    );
    await verifyOpening(f, res.hash, r.publicKey, amount);
    const txs = await waitFor(() => accountTransactionHashes(r.publicKey), (h) => h.length > 0);
    f.check(txs.length === 1 && txs[0] === res.hash, 'it is the only transaction of the new account', `account transactions: ${txs.join(', ')}`);
    const claim = await org.disburser.claim(r.claimId);
    f.check(
      !!claim && claim.bound && claim.recipient === r.publicKey && claim.tranchesPaid === 1 && claim.totalPaid === amount,
      'claim is bound to the recipient, tranche 1 recorded',
    );
    return { result: f.result(), claim: { recipient: r, paid: amount } };
  } catch (e) {
    f.fail(e);
    return { result: f.result() };
  }
}

async function nextTranche(ctx: Ctx, claim: OpenedClaim | undefined): Promise<FlowResult> {
  const f = new FlowRecorder('3', 'Next tranche');
  const { org } = ctx;
  if (!claim) {
    f.fail('skipped: needs the claim opened in flow 2');
    return f.result();
  }
  try {
    const amount = toStroops('1.75');
    const res = await org.disburser.payTranche([{ claimId: claim.recipient.claimId, tranche: 2, amount }], {
      admin: org.admin,
      sender: org.sender,
    });
    f.tx('pay_tranche', res.hash);
    f.details.metrics = metricsOf(res);
    f.check(
      sameSet(res.prepared.authorizers, [org.admin.publicKey()]),
      'no signature from the recipient: only the admin authorized it',
      `unexpected authorizers: ${res.prepared.authorizers.join(', ')}`,
    );
    const want = fromStroops(amount);
    const effects = await waitFor(
      () => transactionEffects(res.hash),
      (e) => e.some((x) => x.type === 'account_credited' && x.account === claim.recipient.publicKey),
    );
    const credited = effects.find(
      (x) => x.type === 'account_credited' && x.account === claim.recipient.publicKey && x.asset_code === USDC.code,
    );
    f.check(credited?.amount === want, `account_credited ${want} USDC`);
    const total = fromStroops(claim.paid + amount);
    const balance = await waitFor(() => usdcBalance(claim.recipient.publicKey), (b) => b === total);
    f.check(balance === total, `recipient balance is ${total} USDC`, `recipient balance ${balance} != ${total}`);
    const c = await org.disburser.claim(claim.recipient.claimId);
    f.check(!!c && c.tranchesPaid === 2 && c.totalPaid === claim.paid + amount, 'claim shows 2 tranches paid');
  } catch (e) {
    f.fail(e);
  }
  return f.result();
}

async function batchOpening(ctx: Ctx): Promise<FlowResult> {
  const f = new FlowRecorder('4', `Batch opening (${BATCH_SIZE} accounts)`);
  const { org } = ctx;
  try {
    const before = await org.disburser.stats();
    const lastKnownLedger = await latestLedger();
    const amount = toStroops('0.5');
    const recipients: OfflineRecipient[] = [];
    for (let i = 0; i < BATCH_SIZE; i++) recipients.push(await signOffline(`${ctx.runId}/flow4/${i}`, lastKnownLedger));
    f.check(recipients.every((r) => r.blockedNetworkCalls === 0), `${BATCH_SIZE} recipients signed offline`);
    const openings = [];
    for (const r of recipients) openings.push(await attest(org.disburser, org.officer, r, amount));
    const res = await org.disburser.openAndPay(
      openings,
      recipients.map((r) => r.trustAuth),
      { admin: org.admin, sender: org.sender },
    );
    f.tx('open_and_pay', res.hash);
    f.details.recipients = recipients.map((r) => r.publicKey);
    f.details.metrics = metricsOf(res);

    const want = fromStroops(amount);
    const effects = await waitFor(
      () => transactionEffects(res.hash),
      (e) => recipients.every((r) => checkPayoutEffects(e, r.publicKey, want).ok),
    );
    const created = effects.filter((e) => e.type === 'account_created' && recipients.some((r) => r.publicKey === e.account));
    f.check(created.length === BATCH_SIZE, `${BATCH_SIZE} account_created effects in one transaction`, `account_created: ${created.length}`);
    const allOk = recipients.every((r) => checkPayoutEffects(effects, r.publicKey, want, OPENING_XLM).ok);
    f.check(allOk, `each account: account_created, USDC trustline_created, account_credited ${want} USDC`);
    const after = await org.disburser.stats();
    f.check(after.accountsOpened - before.accountsOpened === BATCH_SIZE, `contract stats: +${BATCH_SIZE} accounts opened`);
  } catch (e) {
    f.fail(e);
  }
  return f.result();
}

async function todaysPath(ctx: Ctx): Promise<FlowResult> {
  const f = new FlowRecorder('+', "Today's path vs Airplane Mode");
  const { org } = ctx;
  try {
    const r = await signOffline(`${ctx.runId}/today`, await latestLedger());
    f.details.recipient = r.publicKey;
    f.check(!(await accountExists(r.publicKey)), 'the recipient address has never been opened');

    // Today's path: a plain classic USDC payment to that address.
    const amount = '1';
    const classic = await classicUsdcPayment(org.admin, r.publicKey, amount);
    f.tx('classic payment', classic.hash, 'FAILED');
    const htx = await waitFor(() => horizonTransaction(classic.hash), (t) => !!t.hash);
    const codes = operationResultCodes(htx.result_xdr);
    f.check(htx.successful === false, `classic payment is recorded on the ledger as FAILED (ledger ${htx.ledger}, fee ${htx.fee_charged} stroops)`);
    f.check(
      codes.length === 1 && codes[0] === 'op_no_destination',
      'result code op_no_destination',
      `result codes ${JSON.stringify(codes)}`,
    );
    f.check(!(await accountExists(r.publicKey)), 'the address is still not an account');

    // Airplane Mode: same address, one transaction.
    const stroops = toStroops(amount);
    const opening = await attest(org.disburser, org.officer, r, stroops);
    const res = await org.disburser.openAndPay([opening], [r.trustAuth], { admin: org.admin, sender: org.sender });
    f.tx('open_and_pay', res.hash);
    f.details.metrics = metricsOf(res);
    await verifyOpening(f, res.hash, r.publicKey, stroops);
    f.details.comparison = {
      todaysPath: { hash: classic.hash, ledgerStatus: 'FAILED', resultCode: codes[0], recipientOnline: 'needed to open account and add trustline first' },
      airplaneMode: { hash: res.hash, ledgerStatus: 'SUCCESS', effects: ['account_created', 'trustline_created', 'account_credited'], recipientOnline: 'never' },
    };
  } catch (e) {
    f.fail(e);
  }
  return f.result();
}

async function main(): Promise<number> {
  const fresh = process.argv.includes('--fresh');
  const startedAt = new Date().toISOString();
  console.log('Airplane Mode demo on Stellar TESTNET\n');
  const org = await ensureOrganization({ fresh });
  const ctx: Ctx = { org, runId: `demo/${startedAt}` };

  const results: FlowResult[] = [];
  const run = async (p: Promise<FlowResult>) => {
    const r = await p;
    printFlow(r);
    results.push(r);
  };
  const flow2 = await singleOpening(ctx);
  printFlow(flow2.result);
  results.push(flow2.result);
  await run(nextTranche(ctx, flow2.claim));
  await run(batchOpening(ctx));
  await run(todaysPath(ctx));

  printSummary(results);
  const pass = results.every((r) => r.status === 'PASS');
  const file = saveRun(STATE_DIR, {
    network: 'testnet',
    startedAt,
    finishedAt: new Date().toISOString(),
    contractId: org.contractId,
    wasmSha256: org.wasmSha256,
    admin: org.admin.publicKey(),
    sender: org.sender.publicKey(),
    officer: org.officer.publicKey(),
    reusedOrganization: org.reused,
    pass,
    flows: results,
  });
  console.log(`\n${pass ? 'PASS' : 'FAIL'}: ${results.filter((r) => r.status === 'PASS').length}/${results.length} flows verified on Horizon`);
  console.log(`Run saved to ${file}`);
  return pass ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error('demo failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
