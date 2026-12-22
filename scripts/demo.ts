/**
 * Farfield demo on Stellar TESTNET. One command, no prior setup:
 *
 *   npm run demo                      reuse the organization in .farfield/ if it still works
 *   npm run demo -- --fresh           new keys, new contract
 *   npm run demo -- --write-evidence  publish both evidence files and sync documentation links
 *
 * Flows:
 *   1  Offline signature and QR token
 *   2  Single-transaction opening (from the token text only)
 *   3  Next tranche
 *   4  Batch opening
 *   +  Today's path vs Farfield
 *   +2 Classic transaction signed in advance, the closest route without CAP-73
 *   5  Cash out (SEP-10 + SEP-24 test anchor) and move to another wallet
 *   6  Rejections, recorded on the ledger as FAILED transactions
 * Flow 1 is verified locally. The payment and rejection flows check ledger results. The two
 * refusals in +2 happen at submission and are not recorded on the ledger.
 * The exit code is non-zero if any check fails. A flow
 * SKIPPED because the anchor is unreachable does not fail the run.
 * Environment: FARFIELD_ANCHOR_DOMAIN (default testanchor.stellar.org).
 * Results: .farfield/runs/<time>.json and .farfield/runs/latest.json (no secret keys,
 * no JWT, no recovery words).
 */
import { PRODUCT_NAME, RECORDED_PAGE, SITE_URL } from '../src/core/brand';
import { Account, Asset, Keypair, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { createHorizon } from '../src/recipient/horizon';
import { FEE_SHARE_XLM, MIN_KEEP_XLM, buildMovePayment, validateMove } from '../src/recipient/move';
import {
  AnchorUnreachableError,
  FINAL_STATUSES,
  buildAnchorPayment,
  fetchAnchorConfig,
  getWithdraw,
  sep10Login,
  startWithdraw,
  verifyWithdrawalIdentity,
  type WithdrawalIntent,
  type WithdrawStatus,
} from '../src/core/anchor';
import { base32Decode, base32Encode } from '../src/core/base32';
import { claimId } from '../src/core/claim';
import { checkPayoutEffects } from '../src/core/effects';
import { openingToScVal, trancheToScVal, type CallResult, type Opening } from '../src/core/disburser';
import { failureMentions } from '../src/core/host-errors';
import { openingRent, readPrice } from '../src/core/rent';
import { ACCOUNT_OPENING_STROOPS, TESTNET, USDC, fromStroops, toStroops } from '../src/core/network';
import {
  accountExists,
  accountTransactionHashes,
  classicUsdcPayment,
  fundWithFriendbot,
  horizonServer,
  horizonTransaction,
  latestLedger,
  operationResultCodes,
  rpcServer,
  submitClassic,
  transactionEffects,
  usdcAsset,
  usdcBalance,
  waitFor,
} from '../src/core/testnet';
import { TokenError, decodeRegistrationToken } from '../src/core/token';
import { xdr } from '@stellar/stellar-sdk';
import { completeInteractiveWithFakeData, FAKE_KYC } from './lib/anchor-interactive';
import { writeEvidence } from './lib/evidence';
import { claimKey, donorData, forceSubmit, officerKey, type ForcedCall } from './lib/force';
import { completeClassic, offerTransaction, signClassicOffline } from './lib/presigned';
import { FlowRecorder, REJECTION_IDS, rejectionEvidenceStatus, summarizeFlowChecks, printFlow, printSummary, saveRun, type FlowResult } from './lib/report';
import { DEMO_PROGRAM_SALT, attest, attestationMatchesContract, scanToken, signOffline, type OfflineRecipient, type ScannedToken } from './lib/recipients';
import { STATE_DIR, ensureOrganization, type Organization } from './lib/setup';

const BATCH_SIZE = 8;
const OPENING_XLM = fromStroops(ACCOUNT_OPENING_STROOPS);
const ANCHOR_DOMAIN = (process.env.FARFIELD_ANCHOR_DOMAIN ?? 'testanchor.stellar.org').toLowerCase();
const ANCHOR_OPTIONS = { allowedDomains: process.env.FARFIELD_ANCHOR_ALLOWED_DOMAINS?.split(',').map((domain) => domain.trim()) };
const WITHDRAW_MAXIMUM = toStroops('10');
const FLOW2_AMOUNT = toStroops('4.5');
const FLOW3_AMOUNT = toStroops('1.75');
const BATCH_AMOUNT = toStroops('0.5');
const COMPARISON_AMOUNT = '1';
const PRESIGNED_AMOUNT = '5';
const PRESIGNED_CHANGED_AMOUNT = '6';
const CAP_PREPARATION_AMOUNT = toStroops('0.1');
const REJECTION_SIMULATION_FLOAT = toStroops('1');
const WITHDRAW_AMOUNT = '5';
const MOVE_AMOUNT = '0.5';
/** Minimum balance of an account with one trustline: (2 + 1) x 0.5 XLM base reserve. */
const MIN_WALLET_XLM = '1.5';
const ANCHOR_WAIT_MS = 3 * 60_000;

interface Ctx {
  org: Organization;
  runId: string;
}

interface OpenedClaim {
  recipient: OfflineRecipient;
  scanned: ScannedToken;
  paid: bigint;
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

// ---------------------------------------------------------------- flow 1

interface Flow1 {
  f: FlowRecorder;
  recipient?: OfflineRecipient;
  scanned?: ScannedToken;
}

async function offlineToken(ctx: Ctx): Promise<Flow1> {
  const f = new FlowRecorder('1', 'Offline signature and QR token');
  try {
    // What the field kiosk put on the page at its last sync.
    const lastKnownLedger = await latestLedger();
    const r = await signOffline(`${ctx.runId}/flow1`, lastKnownLedger);
    f.check(r.mnemonicWords === 12, "12-word recovery phrase, SEP-5 key m/44'/148'/0'");
    f.check(
      r.blockedNetworkCalls === 0,
      'key made, trust signed and token encoded with the network locked (0 network calls)',
      `${r.blockedNetworkCalls} network calls attempted while signing`,
    );
    f.check(r.token.startsWith('FF1.') && r.token.length === 236, `FF1 token, ${r.token.length} characters`, `token length ${r.token.length}`);
    f.details.recipient = r.publicKey;
    f.details.token = r.token;
    f.details.validUntilLedger = r.validUntilLedger;

    // Organization side: it starts from the token text and nothing else.
    const scanned = scanToken(r.token);
    const d = scanned.description;
    f.note(
      `describeToken: signs: ${d.signs}; contract: ${d.contract}; recipient: ${d.recipient}; amount: ${d.amount ?? 'none'}; sender: ${d.sender ?? 'none'}; address code ${scanned.addressCode}`,
    );
    f.check(
      d.signs === 'trust' && d.amount === null && d.sender === null && d.organisationContract === null && d.contract === USDC.sac,
      'decoded scope: signs: trust (USDC SAC); amount: none; sender: none; organization contract: none',
    );
    f.check(scanned.decoded.recipient === r.publicKey, `recipient recovered from the token; address code ${scanned.addressCode}`);
    f.details.addressCode = scanned.addressCode;
    f.details.describe = { ...d, nonce: d.nonce.toString() };
    f.check(
      sameBytes(scanned.decoded.entry.toXdr(), r.trustAuth.toXdr()),
      'authorization rebuilt from the token is byte-identical to the signed one',
    );
    return { f, recipient: r, scanned };
  } catch (e) {
    f.fail(e);
    return { f };
  }
}

// ---------------------------------------------------------------- flow 2

async function singleOpening(ctx: Ctx, f1: Flow1): Promise<{ result: FlowResult; claim?: OpenedClaim }> {
  const f = new FlowRecorder('2', 'Single-transaction opening');
  const { org } = ctx;
  if (!f1.recipient || !f1.scanned) {
    f.fail('skipped: needs the token of flow 1');
    return { result: f.result() };
  }
  try {
    const r = f1.recipient;
    const scanned = f1.scanned;
    // From here on only the token's content is used for the recipient.
    const who = { claimId: r.claimId, publicKey: scanned.decoded.recipient };
    f.details.recipient = who.publicKey;
    f.details.signedScope = r.signedScope;
    f.details.authEntryBytes = r.authEntryBytes;

    f.check(
      await attestationMatchesContract(org.disburser, who),
      "officer attestation bytes built locally equal the contract's attestation_payload",
    );
    const amount = FLOW2_AMOUNT; // chosen after the signature; the signature carries no amount
    f.details.amountChosenAfterSignature = { signedAt: r.signedAt, amountChosenAt: new Date().toISOString(), amount: fromStroops(amount) };
    const opening = await attest(org.disburser, org.officer, who, amount);
    const res = await org.disburser.openAndPay([opening], [scanned.decoded.entry], { admin: org.admin, sender: org.sender });
    f.tx('open_and_pay', res.hash);
    f.details.metrics = metricsOf(res);

    f.check(
      sameSet(res.prepared.authorizers, [org.admin.publicKey(), who.publicKey]),
      "authorized by the admin and the recipient's offline trust signature only",
      `unexpected authorizers: ${res.prepared.authorizers.join(', ')}`,
    );
    const htx = await waitFor(() => horizonTransaction(res.hash), (t) => !!t.hash);
    f.check(
      htx.successful && htx.source_account === org.sender.publicKey() && org.sender.publicKey() !== org.admin.publicKey(),
      `submitted and paid for by a separate sender account (${org.sender.publicKey().slice(0, 6)}…)`,
    );
    await verifyOpening(f, res.hash, who.publicKey, amount);
    const txs = await waitFor(() => accountTransactionHashes(who.publicKey), (h) => h.length > 0);
    f.check(txs.length === 1 && txs[0] === res.hash, 'it is the only transaction of the new account', `account transactions: ${txs.join(', ')}`);
    const claim = await org.disburser.claim(r.claimId);
    f.check(
      !!claim && claim.bound && claim.recipient === who.publicKey && claim.tranchesPaid === 1 && claim.totalPaid === amount,
      'claim is bound to the recipient, tranche 1 recorded',
    );
    f.check(htx.successful, 'an opening built from the token text alone succeeded on the ledger');
    return { result: f.result(), claim: { recipient: r, scanned, paid: amount } };
  } catch (e) {
    f.fail(e);
    return { result: f.result() };
  }
}

// ---------------------------------------------------------------- flow 3

async function nextTranche(ctx: Ctx, claim: OpenedClaim | undefined): Promise<FlowResult> {
  const f = new FlowRecorder('3', 'Next tranche');
  const { org } = ctx;
  if (!claim) {
    f.fail('skipped: needs the claim opened in flow 2');
    return f.result();
  }
  try {
    const amount = FLOW3_AMOUNT;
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
    claim.paid += amount;
  } catch (e) {
    f.fail(e);
  }
  return f.result();
}

// ---------------------------------------------------------------- flow 4

async function batchOpening(ctx: Ctx): Promise<FlowResult> {
  const f = new FlowRecorder('4', `Batch opening (${BATCH_SIZE} accounts)`);
  const { org } = ctx;
  try {
    const before = await org.disburser.stats();
    const lastKnownLedger = await latestLedger();
    const amount = BATCH_AMOUNT;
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

// ---------------------------------------------------------------- flow +

async function todaysPath(ctx: Ctx): Promise<FlowResult> {
  const f = new FlowRecorder('+', `Today's path vs ${PRODUCT_NAME}`);
  const { org } = ctx;
  try {
    const r = await signOffline(`${ctx.runId}/today`, await latestLedger());
    f.details.recipient = r.publicKey;
    f.check(!(await accountExists(r.publicKey)), 'the recipient address has never been opened');

    // Today's path: a plain classic USDC payment to that address.
    const amount = COMPARISON_AMOUNT;
    const classic = await classicUsdcPayment(org.admin, r.publicKey, amount);
    const htx = await waitFor(() => horizonTransaction(classic.hash), (t) => t.hash === classic.hash);
    const codes = operationResultCodes(htx.result_xdr);
    const classicStatus = rejectionEvidenceStatus('FAILED', classic.hash, htx);
    if (classicStatus === 'FAILED') {
      f.tx('classic payment', classic.hash, 'FAILED');
      f.details.classicFeeStroops = htx.fee_charged;
    }
    f.check(classicStatus === 'FAILED', `classic payment is recorded on the ledger as FAILED (ledger ${htx.ledger}, fee ${htx.fee_charged} stroops)`);
    if (classicStatus !== 'FAILED') return f.result();
    f.check(
      codes.length === 1 && codes[0] === 'op_no_destination',
      'result code op_no_destination',
      `result codes ${JSON.stringify(codes)}`,
    );
    f.check(!(await accountExists(r.publicKey)), 'the address is still not an account');

    // Farfield: same address, one transaction.
    const stroops = toStroops(amount);
    const opening = await attest(org.disburser, org.officer, r, stroops);
    const res = await org.disburser.openAndPay([opening], [r.trustAuth], { admin: org.admin, sender: org.sender });
    f.tx('open_and_pay', res.hash);
    f.details.metrics = metricsOf(res);
    await verifyOpening(f, res.hash, r.publicKey, stroops);
    f.details.comparison = {
      todaysPath: { hash: classic.hash, ledgerStatus: 'FAILED', resultCode: codes[0], recipientOnline: 'needed to open account and add trustline first' },
      farfield: { hash: res.hash, ledgerStatus: 'SUCCESS', effects: ['account_created', 'trustline_created', 'account_credited'], recipientOnline: 'never' },
    };
  } catch (e) {
    f.fail(e);
  }
  return f.result();
}

// ---------------------------------------------------------------- flow +2

/** The closest route without CAP-73, using the same admin account as payer and source. */
async function presignedClassic(ctx: Ctx): Promise<FlowResult> {
  const f = new FlowRecorder('+2', 'Classic transaction signed in advance');
  const { admin } = ctx.org;
  const REFUSED = 'rejected at submission, not recorded on the ledger';
  try {
    const sequence = (await rpcServer.getAccount(admin.publicKey())).sequenceNumber();
    const draft = { source: admin.publicKey(), sequence, amount: PRESIGNED_AMOUNT };
    const [first, second] = [await signClassicOffline(draft), await signClassicOffline(draft)];
    f.details.recipients = [first.recipient, second.recipient];
    f.check(
      first.blockedNetworkCalls + second.blockedNetworkCalls === 0,
      `two recipients each signed a complete transaction offline: open the account, add the USDC trustline, pay ${PRESIGNED_AMOUNT} USDC, same source account and sequence number`,
    );

    // The amount changes after the signature. This hash was never accepted, so nothing is spent.
    const changed = await offerTransaction(rpcServer, completeClassic({ ...draft, amount: PRESIGNED_CHANGED_AMOUNT }, first, admin));
    f.check(
      changed.refused?.join(' ') === 'tx_failed op_bad_auth',
      `${PRESIGNED_AMOUNT} USDC changed to ${PRESIGNED_CHANGED_AMOUNT} USDC after the signature: ${changed.refused?.join(', ')}, ${REFUSED}`,
      `changed amount: ${changed.refused?.join(', ') ?? `ACCEPTED as ${changed.hash}`}`,
    );

    // Unchanged, the same signature works.
    const paid = await offerTransaction(rpcServer, completeClassic(draft, first, admin));
    if (paid.refused) throw new Error(`the unchanged transaction was refused: ${paid.refused.join(', ')}`);
    const htx = await waitFor(() => horizonTransaction(paid.hash), (t) => t.hash === paid.hash);
    if (htx.successful) f.tx('classic transaction, unchanged', paid.hash);
    f.details.classicFeeStroops = htx.fee_charged;
    const want = fromStroops(toStroops(PRESIGNED_AMOUNT));
    const effects = await waitFor(() => transactionEffects(paid.hash), (e) => checkPayoutEffects(e, first.recipient, want).ok);
    f.check(
      htx.successful && checkPayoutEffects(effects, first.recipient, want, OPENING_XLM).ok,
      `submitted unchanged, the first transaction opened the account and paid ${want} USDC (fee ${htx.fee_charged} stroops)`,
    );

    // That used the sequence number the second recipient signed.
    const stale = await offerTransaction(rpcServer, completeClassic(draft, second, admin));
    f.check(
      stale.refused?.join(' ') === 'tx_bad_seq',
      `the second recipient's transaction, after the source account moved on: ${stale.refused?.join(', ')}, ${REFUSED}`,
      `used sequence number: ${stale.refused?.join(', ') ?? `ACCEPTED as ${stale.hash}`}`,
    );

    // Two ledgers later neither refused hash exists, and the second address was not opened.
    const refusedAt = await latestLedger();
    const checkedAt = await waitFor(latestLedger, (ledger) => ledger >= refusedAt + 2);
    const found = await Promise.all([changed, stale].map(({ hash }) => rpcServer.getTransaction(hash)));
    f.check(
      checkedAt >= refusedAt + 2 && found.every(({ status }) => status === 'NOT_FOUND') && !(await accountExists(second.recipient)),
      'two ledgers later the network has no record of either refused transaction, and the second address is still not an account',
      `refused transactions ${checkedAt - refusedAt} ledgers later: ${found.map(({ status }) => status).join(', ')}`,
    );
    f.details.refusals = { changedAmount: changed.refused, usedSequence: stale.refused };
  } catch (e) {
    f.fail(e);
  }
  return f.result();
}

// ---------------------------------------------------------------- flow 5

async function pollWithdraw(
  get: () => Promise<WithdrawStatus>,
  done: (s: WithdrawStatus) => boolean,
  timeoutMs: number,
  everyMs: number,
  seen: Array<{ second: number; status: string }>,
  t0: number,
): Promise<WithdrawStatus> {
  const deadline = Date.now() + timeoutMs;
  let s = await get();
  for (;;) {
    if (seen.at(-1)?.status !== s.status) seen.push({ second: Math.round((Date.now() - t0) / 1000), status: s.status });
    if (done(s) || Date.now() > deadline) return s;
    await sleep(everyMs);
    s = await get();
  }
}

async function cashOut(claim: OpenedClaim | undefined): Promise<FlowResult> {
  const f = new FlowRecorder('5a', `Cash out through a test anchor (${ANCHOR_DOMAIN}, SEP-10 + SEP-24)`);
  if (!claim) {
    f.fail('skipped: needs the account opened in flow 2');
    return f.result();
  }
  const kp = claim.recipient.keypair;
  const me = kp.publicKey();
  const t0 = Date.now();
  try {
    f.check(claim.paid >= toStroops('6'), `the recipient holds at least 6 USDC from flows 2 and 3 (${fromStroops(claim.paid)})`);
    const cfg = await fetchAnchorConfig(ANCHOR_DOMAIN, ANCHOR_OPTIONS);
    f.details.anchor = { homeDomain: cfg.homeDomain, webAuthEndpoint: cfg.webAuthEndpoint, sep24: cfg.transferServerSep24, signingKey: cfg.signingKey };
    const session = await sep10Login(cfg, kp, TESTNET.networkPassphrase, ANCHOR_OPTIONS);
    f.check(session.sub === me, "SEP-10 login with the recipient's own key: the JWT's sub is the recipient's address", `JWT sub ${session.sub}`);

    const request = { assetCode: USDC.code, assetIssuer: USDC.issuer, account: me, amount: WITHDRAW_AMOUNT };
    const start = await startWithdraw(cfg, session.jwt, request, ANCHOR_OPTIONS);
    const intent: WithdrawalIntent = { ...request, id: start.id, kind: 'withdrawal', maximum: WITHDRAW_MAXIMUM };
    f.details.anchorTransactionId = start.id;
    const sim = await completeInteractiveWithFakeData(ANCHOR_DOMAIN, start.interactiveUrl, WITHDRAW_AMOUNT, ANCHOR_OPTIONS.allowedDomains);
    f.note(
      `simulated interactive step: fake test data (${FAKE_KYC.name} ${FAKE_KYC.surname}, ${FAKE_KYC.email}, ${FAKE_KYC.bank}, ${FAKE_KYC.account}); anchor status ${sim.statusBefore} -> ${sim.statusAfter}`,
    );

    const seen: Array<{ second: number; status: string }> = [];
    const get = async () => {
      const status = await getWithdraw(cfg, session.jwt, start.id, ANCHOR_OPTIONS);
      verifyWithdrawalIdentity(status, intent);
      return status;
    };
    const ready = await pollWithdraw(get, (s) => s.status === 'pending_user_transfer_start' || FINAL_STATUSES.has(s.status), 60_000, 3000, seen, t0);
    f.details.paymentInstructions = {
      status: ready.status,
      amountIn: ready.amountIn,
      amountOut: ready.amountOut,
      amountFee: ready.amountFee,
      withdrawAnchorAccount: ready.withdrawAnchorAccount,
      withdrawMemoType: ready.withdrawMemoType,
      withdrawMemo: ready.withdrawMemo,
    };
    const loaded = await horizonServer.loadAccount(me);
    const tx = buildAnchorPayment({
      source: new Account(me, loaded.sequenceNumber()),
      status: ready,
      intent,
      networkPassphrase: TESTNET.networkPassphrase,
      fee: '100',
    });
    tx.sign(kp);
    const paidAt = Date.now();
    const sent = await horizonServer.submitTransaction(tx);
    f.tx('payment to the anchor', sent.hash);
    const htx = await waitFor(() => horizonTransaction(sent.hash), (t) => !!t.hash);
    f.details.paymentFeeStroops = htx.fee_charged;
    f.check(
      htx.successful && htx.source_account === me && htx.fee_account === me,
      `payment of ${ready.amountIn} USDC to the anchor (memo ${ready.withdrawMemoType}) sent by the recipient, fee ${htx.fee_charged} stroops paid from the recipient's own XLM`,
      `payment source ${htx.source_account}, fee account ${htx.fee_account}, successful ${htx.successful}`,
    );

    const final = await pollWithdraw(get, (s) => FINAL_STATUSES.has(s.status), ANCHOR_WAIT_MS, 5000, seen, t0);
    f.details.statusTimeline = seen;
    f.details.secondsFromPaymentToFinal = Math.round((Date.now() - paidAt) / 1000);
    f.check(final.status === 'completed', `anchor status completed ${f.details.secondsFromPaymentToFinal} s after the payment`, `anchor status ${final.status}`);
    f.check(!!final.amountOut, `amount_out ${final.amountOut} for amount_in ${final.amountIn}${final.amountFee ? `, anchor fee ${final.amountFee}` : ''}`, 'no amount_out');
    if (final.stellarTransactionId) f.check(final.stellarTransactionId === sent.hash, "the anchor's record points at the recipient's payment");
  } catch (e) {
    if (e instanceof AnchorUnreachableError) {
      f.skip('anchor unreachable');
      f.note(`anchor unreachable: ${e.message}`);
    } else f.fail(e);
  }
  f.details.durationSeconds = Math.round((Date.now() - t0) / 1000);
  return f.result();
}

async function move(claim: OpenedClaim | undefined): Promise<FlowResult> {
  const f = new FlowRecorder('5b', 'Move USDC to another wallet');
  if (!claim) {
    f.fail('skipped: needs the account opened in flow 2');
    return f.result();
  }
  const kp = claim.recipient.keypair;
  const me = kp.publicKey();
  // The recipient page's own Horizon client, validation and transaction builder.
  const horizon = createHorizon(TESTNET.horizonUrl, USDC);
  const xlmShare = toStroops(FEE_SHARE_XLM);
  try {
    // A plain Stellar wallet somewhere else: USDC trustline, but no spendable XLM. A separate
    // funder opens it with exactly the minimum balance (account + trustline reserve) and pays
    // the fee, so the wallet itself could not send anything.
    const wallet = Keypair.random();
    const funder = Keypair.random();
    await fundWithFriendbot(funder.publicKey());
    const funderAccount = await horizonServer.loadAccount(funder.publicKey());
    const setup = new TransactionBuilder(funderAccount, { fee: '1000', networkPassphrase: TESTNET.networkPassphrase })
      .addOperation(Operation.createAccount({ destination: wallet.publicKey(), startingBalance: MIN_WALLET_XLM }))
      .addOperation(Operation.changeTrust({ asset: usdcAsset(), source: wallet.publicKey() }))
      .setTimeout(120)
      .build();
    setup.sign(funder, wallet);
    const opened = await horizonServer.submitTransaction(setup);
    f.details.wallet = wallet.publicKey();
    f.details.walletSetupTx = opened.hash;
    const target0 = await waitFor(() => horizon.account(wallet.publicKey()), (a) => !!a?.canReceive);
    f.check(
      !!target0 && target0.canReceive && target0.spendableXlm === 0n,
      `wallet ${wallet.publicKey().slice(0, 6)}… has a USDC trustline and 0 spendable XLM (${MIN_WALLET_XLM} XLM, all reserve)`,
      `wallet: canReceive ${target0?.canReceive}, spendable ${target0 ? fromStroops(target0.spendableXlm) : '?'} XLM`,
    );

    const moveOnce = async (label: string) => {
      const [source, target] = await Promise.all([horizon.account(me), horizon.account(wallet.publicKey())]);
      if (!source) throw new Error('recipient account not found');
      const draft = { ...source, source: me, destination: wallet.publicKey(), amount: MOVE_AMOUNT };
      const plan = validateMove({ ...draft, target }, 'move');
      if (typeof plan === 'string') throw new Error(`validateMove refused the move: ${plan}`);
      const tx = buildMovePayment({ ...draft, shareFees: plan.shareFees, usdc: USDC, networkPassphrase: TESTNET.networkPassphrase });
      tx.sign(kp);
      const hash = await horizon.submit(tx.toXDR());
      f.tx(label, hash);
      const htx = await waitFor(() => horizonTransaction(hash), (t) => !!t.hash);
      const ops = await transactionOperations(hash);
      return { plan, htx, ops, hash };
    };
    const isUsdc = (o: HorizonOperation) => o.type === 'payment' && o.asset_code === USDC.code && o.asset_issuer === USDC.issuer;
    const isXlm = (o: HorizonOperation) => o.type === 'payment' && o.asset_type === 'native';
    const want = fromStroops(toStroops(MOVE_AMOUNT));

    // First move: the wallet has no spendable XLM, so a small XLM fee share goes with the USDC.
    const first = await moveOnce('move to a wallet with no XLM');
    f.details.paymentFeeStroops = first.htx.fee_charged;
    f.check(first.plan.shareFees, 'validateMove: the destination has no spendable XLM, so the fee share is added');
    f.check(
      first.htx.successful && first.htx.source_account === me && first.htx.fee_account === me,
      `sent by the recipient, fee ${first.htx.fee_charged} stroops paid by the recipient`,
      `source ${first.htx.source_account}, fee account ${first.htx.fee_account}`,
    );
    const usdcOp = first.ops.find(isUsdc);
    const xlmOp = first.ops.find(isXlm);
    f.check(
      first.ops.length === 2 && usdcOp?.amount === want && xlmOp?.amount === fromStroops(xlmShare)
        && usdcOp.to === wallet.publicKey() && xlmOp.to === wallet.publicKey(),
      `one transaction, two operations: ${want} USDC and ${fromStroops(xlmShare)} XLM to the wallet`,
      `operations: ${first.ops.map((o) => `${o.type} ${o.amount} ${o.asset_code ?? o.asset_type}`).join(', ')}`,
    );
    const target1 = await waitFor(() => horizon.account(wallet.publicKey()), (a) => a?.spendableXlm === xlmShare);
    f.check(
      target1?.spendableXlm === xlmShare,
      `the wallet's spendable XLM went from 0 to ${fromStroops(xlmShare)}`,
      `wallet spendable XLM ${target1 ? fromStroops(target1.spendableXlm) : '?'}`,
    );
    const source1 = await horizon.account(me);
    f.check(
      !!source1 && source1.spendableXlm >= toStroops(MIN_KEEP_XLM),
      `the recipient keeps ${source1 ? fromStroops(source1.spendableXlm) : '?'} XLM above its reserve (at least ${MIN_KEEP_XLM}) for later tranches`,
    );

    // Second move to the same wallet: it now holds spendable XLM, so no fee share.
    const second = await moveOnce('second move, no fee share');
    f.check(
      !second.plan.shareFees && second.htx.successful && second.ops.length === 1 && second.ops.every(isUsdc),
      `second move to the same wallet: one operation (${want} USDC), no XLM sent, fee ${second.htx.fee_charged} stroops`,
      `second move: shareFees ${second.plan.shareFees}, operations ${second.ops.length}`,
    );
    const total = fromStroops(toStroops(MOVE_AMOUNT) * 2n);
    const got = await waitFor(() => usdcBalance(wallet.publicKey()), (b) => b === total);
    const target2 = await horizon.account(wallet.publicKey());
    f.check(
      got === total && target2?.spendableXlm === xlmShare,
      `wallet holds ${total} USDC and still ${fromStroops(xlmShare)} spendable XLM`,
      `wallet balance ${got} USDC, spendable ${target2 ? fromStroops(target2.spendableXlm) : '?'} XLM`,
    );
    f.details.secondPaymentFeeStroops = second.htx.fee_charged;
    f.details.recipientSpendableXlm = source1 ? fromStroops(source1.spendableXlm) : undefined;
  } catch (e) {
    f.fail(e);
  }
  return f.result();
}

interface HorizonOperation {
  type: string;
  amount?: string;
  to?: string;
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
}

async function transactionOperations(hash: string): Promise<HorizonOperation[]> {
  const res = await fetch(`${TESTNET.horizonUrl}/transactions/${hash}/operations?limit=20`);
  if (!res.ok) throw new Error(`Horizon ${res.status} for the operations of ${hash}`);
  const body = (await res.json()) as { _embedded: { records: HorizonOperation[] } };
  return body._embedded.records;
}

// ---------------------------------------------------------------- flow 6

interface RejectionRow {
  id: string;
  what: string;
  where: ReturnType<typeof rejectionEvidenceStatus> | 'NOT_RUN';
  expected: string;
  error: string;
  hash?: string;
  feeCharged?: string;
}

const vec = (items: Opening[]) => [xdr.ScVal.scvVec(items.map(openingToScVal))];

async function rejections(ctx: Ctx, claim: OpenedClaim | undefined): Promise<FlowResult> {
  const f = new FlowRecorder('6', 'Rejections');
  const { org } = ctx;
  const d = org.disburser;
  const rows: RejectionRow[] = [];
  f.details.rejections = rows;
  const admin = { admin: org.admin, sender: org.sender };
  const ONE = REJECTION_SIMULATION_FLOAT;

  const fresh = async (tag: string, opts: { validUntilLedger?: number } = {}) =>
    signOffline(`${ctx.runId}/flow6/${tag}`, await latestLedger(), { useMnemonic: false, ...opts });
  const donorFor = (o: Opening) => donorData(d, 'open_and_pay', vec([o]), org.sender.publicKey());

  async function run(
    id: string,
    what: string,
    expected: { contractError?: string; message?: string },
    call: ForcedCall,
  ): Promise<RejectionRow> {
    const label = expected.contractError ?? `"${expected.message}"`;
    const row: RejectionRow = { id, what, where: 'NOT_RUN', expected: label, error: '' };
    rows.push(row);
    try {
      const { simulation, chain } = await forceSubmit(d, call);
      const matches = (fl: typeof chain.failure) =>
        expected.contractError ? fl.contractError === expected.contractError : failureMentions(fl, expected.message!);
      f.check(simulation.rejected && matches(simulation.failure), `6${id} simulation refuses it: ${label}`, `6${id} simulation: ${simulation.error ?? 'accepted'}`);
      if (chain.status === 'FAILED') {
        row.where = 'SIMULATION_ONLY';
        const htx = await waitFor(() => horizonTransaction(chain.hash), (t) => t.hash === chain.hash);
        row.where = rejectionEvidenceStatus(chain.status, chain.hash, htx);
        if (row.where === 'FAILED') {
          row.hash = chain.hash;
          row.feeCharged = chain.feeCharged;
          f.tx(`6${id} ${what}`, chain.hash, 'FAILED');
        }
        const ok = row.where === 'FAILED' && matches(chain.failure);
        row.error = chain.failure.contractError ?? chain.failure.messages.find((m) => expected.message && m.toLowerCase().includes(expected.message.toLowerCase())) ?? chain.failure.errors.join(' ');
        f.check(
          ok,
          `6${id} ${what}: FAILED on the ledger with ${label} (${chain.failure.errors.join(', ')}; fee ${chain.feeCharged} stroops)`,
          `6${id} on-chain: successful=${htx.successful}, errors ${chain.failure.errors.join(', ')}, messages ${chain.failure.messages.slice(0, 2).join(' | ')}`,
        );
      } else if (chain.status === 'NOT_SUBMITTED') {
        row.where = rejectionEvidenceStatus(chain.status);
        row.error = simulation.failure.contractError ?? simulation.error ?? '';
        f.check(false, '', `6${id} has no verified failed transaction (${row.where})`);
      } else {
        row.where = rejectionEvidenceStatus(chain.status);
        row.hash = chain.hash;
        f.tx(`6${id} ${what}`, chain.hash, 'SUCCESS');
        f.check(false, '', `6${id} ${what}: the network ACCEPTED it`);
      }
    } catch (e) {
      f.check(false, '', `6${id} ${what}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return row;
  }

  try {
    // ---- preparation: officers with a daily cap of 2 and a closed officer
    const capOfficer = Keypair.random();
    const closedOfficer = Keypair.random();
    const prep: string[] = [];
    prep.push((await d.setOfficer(capOfficer.rawPublicKey(), 2, true, admin)).hash);
    prep.push((await d.setOfficer(closedOfficer.rawPublicKey(), 10, true, admin)).hash);
    prep.push((await d.setOfficer(closedOfficer.rawPublicKey(), 10, false, admin)).hash);
    f.details.preparation = { capOfficer: capOfficer.publicKey(), closedOfficer: closedOfficer.publicKey(), txs: prep };
    f.check((await d.officer(closedOfficer.rawPublicKey()))?.active === false, 'preparation: an officer registered, then closed');

    // a. the same tranche paid twice
    if (claim) {
      const c0 = await d.claim(claim.recipient.claimId);
      const bal0 = await usdcBalance(claim.recipient.publicKey);
      const paidTranche = c0!.tranchesPaid;
      const args = (t: number) => [xdr.ScVal.scvVec([trancheToScVal({ claimId: claim.recipient.claimId, tranche: t, amount: ONE })])];
      await run('a', `tranche ${paidTranche} paid again`, { contractError: 'WrongTranche' }, {
        fn: 'pay_tranche',
        args: args(paidTranche),
        caller: org.admin,
        sender: org.sender,
        donor: await donorData(d, 'pay_tranche', args(paidTranche + 1), org.sender.publicKey()),
      });
      const c1 = await d.claim(claim.recipient.claimId);
      const bal1 = await usdcBalance(claim.recipient.publicKey);
      f.check(
        c1!.tranchesPaid === c0!.tranchesPaid && c1!.totalPaid === c0!.totalPaid && bal1 === bal0,
        `6a state unchanged: claim still at tranche ${c1!.tranchesPaid}, total ${fromStroops(c1!.totalPaid)} USDC, recipient balance ${bal1}`,
      );

      // b. a second open_and_pay on a bound claim
      const other = await fresh('b');
      const o = await attest(d, org.officer, { claimId: claim.recipient.claimId, publicKey: other.publicKey }, ONE);
      const donor = await attest(d, org.officer, { claimId: other.claimId, publicKey: other.publicKey }, ONE);
      await run('b', 'open_and_pay on a claim that is already bound', { contractError: 'ClaimAlreadyBound' }, {
        fn: 'open_and_pay',
        args: vec([o]),
        caller: org.admin,
        sender: org.sender,
        extraAuth: [other.trustAuth],
        donor: await donorFor(donor),
        addKeys: [claimKey(d.contractId, claim.recipient.claimId)],
      });
      const c2 = await d.claim(claim.recipient.claimId);
      f.check(
        c2!.recipient === claim.recipient.publicKey && !(await accountExists(other.publicKey)),
        '6b state unchanged: the claim still points at the first recipient; the second address was not opened',
      );
    } else f.note('6a and 6b need the claim of flow 2');

    // d. A's signature, B in the opening
    {
      const a = await fresh('d-signer');
      const b = Keypair.random();
      const o = await attest(d, org.officer, { claimId: a.claimId, publicKey: b.publicKey() }, ONE);
      await run('d', "A's token used to open B's address", { message: 'Unauthorized function call for address' }, {
        fn: 'open_and_pay',
        args: vec([o]),
        caller: org.admin,
        sender: org.sender,
        extraAuth: [a.trustAuth],
        donor: await donorFor(o),
      });
      f.check(!(await accountExists(b.publicKey())), "6d state unchanged: B's address was not opened");
    }

    // e. one byte of the signature changed
    {
      const r = await fresh('e');
      const body = base32Decode(r.token.slice(4));
      body[100] = body[100]! ^ 0x01; // inside the 64-byte signature (offset 81..144)
      const tampered = 'FF1.' + base32Encode(body);
      try {
        decodeRegistrationToken(tampered, TESTNET.networkPassphrase);
        f.check(false, '', '6e decodeRegistrationToken accepted a tampered token');
      } catch (err) {
        f.check(err instanceof TokenError && err.code === 'BAD_SIGNATURE', '6e the organization side refuses the tampered token: BAD_SIGNATURE');
      }
      // For the ledger test the entry is built by hand with the same changed byte.
      const raw = r.trustAuth.toXdr();
      const sig = base32Decode(r.token.slice(4)).subarray(81);
      const at = indexOf(raw, sig);
      if (at < 0) throw new Error('signature bytes not found in the entry');
      raw[at + 19] = raw[at + 19]! ^ 0x01;
      const entry = xdr.SorobanAuthorizationEntry.fromXdr(raw);
      const o = await attest(d, org.officer, r, ONE);
      await run('e', 'tampered recipient signature', { message: 'failed ED25519 verification' }, {
        fn: 'open_and_pay',
        args: vec([o]),
        caller: org.admin,
        sender: org.sender,
        extraAuth: [entry],
        donor: await donorFor(o),
      });
    }

    // f. expired signature
    {
      const now = await latestLedger();
      const r = await fresh('f', { validUntilLedger: now - 5 });
      const o = await attest(d, org.officer, r, ONE);
      await run('f', `signature expired at ledger ${now - 5}`, { message: 'signature has expired' }, {
        fn: 'open_and_pay',
        args: vec([o]),
        caller: org.admin,
        sender: org.sender,
        extraAuth: [r.trustAuth],
        donor: await donorFor(o),
      });
    }

    // g. unregistered officer, h. closed officer, i. attestation signed by another key
    for (const [id, what, officer, signer, error] of [
      ['g', 'attestation by an unregistered officer', Keypair.random(), undefined, 'UnknownOfficer'],
      ['h', 'attestation by a closed officer', closedOfficer, undefined, 'OfficerInactive'],
      ['i', "attestation signed by a key that is not the officer's", org.officer, Keypair.random(), undefined],
    ] as const) {
      const r = await fresh(id);
      const o = await attest(d, officer, r, ONE, signer ?? officer);
      const valid = await attest(d, org.officer, r, ONE);
      await run(id, what, error ? { contractError: error } : { message: 'failed ED25519 verification' }, {
        fn: 'open_and_pay',
        args: vec([o]),
        caller: org.admin,
        sender: org.sender,
        extraAuth: [r.trustAuth],
        donor: await donorFor(valid),
        addKeys: officer === org.officer ? [] : [officerKey(d.contractId, officer.rawPublicKey())],
      });
    }

    // j. officer daily cap (2): third opening of the day
    {
      const [r1, r2, r3] = [await fresh('j1'), await fresh('j2'), await fresh('j3')];
      const amount = CAP_PREPARATION_AMOUNT;
      const third = await attest(d, capOfficer, r3, amount);
      const donor = await donorFor(third); // recorded while the officer still has openings left today
      const two = await d.openAndPay(
        [await attest(d, capOfficer, r1, amount), await attest(d, capOfficer, r2, amount)],
        [r1.trustAuth, r2.trustAuth],
        admin,
      );
      (f.details.preparation as { txs: string[] }).txs.push(two.hash);
      f.check(true, `preparation: the cap-2 officer opened 2 accounts today (${two.hash.slice(0, 10)}…)`);
      await run('j', 'third opening by an officer whose daily cap is 2', { contractError: 'OfficerDailyCapExceeded' }, {
        fn: 'open_and_pay',
        args: vec([third]),
        caller: org.admin,
        sender: org.sender,
        extraAuth: [r3.trustAuth],
        donor,
      });
    }

    // k. above the first-tranche cap
    {
      const r = await fresh('k');
      const cfg = await d.config();
      const over = cfg.firstTrancheCap + ONE;
      const o = await attest(d, org.officer, r, over);
      await run('k', `first tranche of ${fromStroops(over)} USDC (cap ${fromStroops(cfg.firstTrancheCap)})`, { contractError: 'FirstTrancheCapExceeded' }, {
        fn: 'open_and_pay',
        args: vec([o]),
        caller: org.admin,
        sender: org.sender,
        extraAuth: [r.trustAuth],
        donor: await donorFor(await attest(d, org.officer, r, ONE)),
      });
      f.check(!(await accountExists(r.publicKey)), '6k state unchanged: the address was not opened');
    }

    // l. someone who is not the admin calls open_and_pay
    {
      const r = await fresh('l');
      const o = await attest(d, org.officer, r, ONE);
      await run('l', 'open_and_pay called by a key that is not the admin', { message: 'Unauthorized function call for address' }, {
        fn: 'open_and_pay',
        args: vec([o]),
        caller: Keypair.random(),
        sender: org.sender,
        extraAuth: [r.trustAuth],
        donor: await donorFor(o),
      });
    }

    // c. reuse of the recipient's signature: the flow-2 recipient sends its USDC back and
    //    removes the trustline, then the SAME token is used for a new claim.
    if (claim && (await accountExists(claim.recipient.publicKey))) {
      const kp = claim.recipient.keypair;
      const bal = (await usdcBalance(kp.publicKey())) ?? '0';
      const ops: xdr.Operation[] = [];
      if (toStroops(bal) > 0n) ops.push(Operation.payment({ destination: org.admin.publicKey(), asset: usdcAsset(), amount: bal }));
      ops.push(Operation.changeTrust({ asset: new Asset(USDC.code, USDC.issuer), limit: '0' }));
      const removed = await submitClassic(kp, ops, { fee: '100' });
      (f.details.preparation as { txs: string[] }).txs.push(removed.hash);
      f.check(
        (await waitFor(() => usdcBalance(kp.publicKey()), (b) => b === null)) === null,
        `preparation: the flow-2 recipient sent ${bal} USDC back and removed its USDC trustline (${removed.hash.slice(0, 10)}…)`,
      );
      const again = scanToken(claim.recipient.token);
      const newClaim = { claimId: claimId(DEMO_PROGRAM_SALT, `${ctx.runId}/flow6/c`), publicKey: again.decoded.recipient };
      const o = await attest(d, org.officer, newClaim, ONE);
      await run('c', 'the same token reused for a new claim', { message: 'nonce already exists' }, {
        fn: 'open_and_pay',
        args: vec([o]),
        caller: org.admin,
        sender: org.sender,
        extraAuth: [again.decoded.entry],
        donor: await donorFor(o),
      });
      f.check((await usdcBalance(kp.publicKey())) === null, '6c state unchanged: still no USDC trustline on that account');
    } else f.note('6c needs the account opened in flow 2');
  } catch (e) {
    f.fail(e);
  }
  f.check(REJECTION_IDS.every((id) => rows.some((row) => row.id === id && row.where === 'FAILED')), 'every rejection has failed ledger evidence');
  rows.sort((a, b) => a.id.localeCompare(b.id));
  console.log('');
  for (const r of rows) console.log(`   6${r.id}  ${r.where.padEnd(16)} ${r.error.padEnd(39)} ${r.hash ?? '-'}`);
  return f.result();
}

function indexOf(hay: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

// ---------------------------------------------------------------- main

/** The recorded run stays checkable whatever the test network does today. */
const RECORDED = `The published run does not depend on today's test network. Check its transactions without a network:
  npm run evidence:verify
or watch it: ${SITE_URL}/${RECORDED_PAGE}`;

/** Storage rent is almost all of an opening's fee, and testnet's price moves a hundredfold with the state it holds. */
async function showPrice(): Promise<void> {
  const price = await readPrice(rpcServer).catch(() => undefined);
  if (!price) return console.log('The test network did not return its prices.\n');
  const xlm = Number(openingRent(price.settings)) / 10_000_000;
  console.log(`Opening one account costs about ${xlm.toFixed(2)} test XLM in storage rent now. If the demo accounts run out of test XLM, --fresh makes and funds new ones.\n`);
}

let stage = 'the setup';

async function main(): Promise<number> {
  const fresh = process.argv.includes('--fresh');
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  console.log(`${PRODUCT_NAME} demo on Stellar TESTNET\n`);
  await showPrice();
  const minimumUsdc = FLOW2_AMOUNT + FLOW3_AMOUNT + BigInt(BATCH_SIZE) * BATCH_AMOUNT + toStroops(COMPARISON_AMOUNT)
    + 2n * CAP_PREPARATION_AMOUNT + REJECTION_SIMULATION_FLOAT;
  const org = await ensureOrganization({ fresh, minimumUsdc });
  const setupSeconds = Math.round((Date.now() - t0) / 1000);
  stage = 'the run';
  const ctx: Ctx = { org, runId: `demo/${startedAt}` };

  const results: FlowResult[] = [];
  const timings: Record<string, number> = { setup: setupSeconds };
  const timed = async <T>(key: string, p: () => Promise<T>): Promise<T> => {
    const s = Date.now();
    const v = await p();
    timings[key] = Math.round((Date.now() - s) / 1000);
    return v;
  };
  const show = (r: FlowResult) => {
    printFlow(r);
    results.push(r);
  };

  const flow1 = await timed('1', () => offlineToken(ctx));
  const flow2 = await timed('2', () => singleOpening(ctx, flow1));
  show(flow1.f.result());
  show(flow2.result);
  show(await timed('3', () => nextTranche(ctx, flow2.claim)));
  show(await timed('4', () => batchOpening(ctx)));
  show(await timed('+', () => todaysPath(ctx)));
  show(await timed('+2', () => presignedClassic(ctx)));
  show(await timed('5a', () => cashOut(flow2.claim)));
  show(await timed('5b', () => move(flow2.claim)));
  show(await timed('6', () => rejections(ctx, flow2.claim)));

  printSummary(results);
  const pass = results.every((r) => r.status !== 'FAIL');
  const totalSeconds = Math.round((Date.now() - t0) / 1000);
  const run = {
    network: 'testnet',
    startedAt,
    finishedAt: new Date().toISOString(),
    totalSeconds,
    timings,
    contractId: org.contractId,
    wasmSha256: org.wasmSha256,
    admin: org.admin.publicKey(),
    sender: org.sender.publicKey(),
    officer: org.officer.publicKey(),
    reusedOrganization: org.reused,
    setupTxs: org.setupTxs,
    anchorDomain: ANCHOR_DOMAIN,
    pass,
    flows: results,
  };
  const file = saveRun(STATE_DIR, run);
  console.log(
    `\n${pass ? 'PASS' : 'FAIL'}: ${summarizeFlowChecks(results)} in ${totalSeconds} s (${Object.entries(timings)
      .map(([k, v]) => `${k} ${v}s`)
      .join(', ')})`,
  );
  console.log(`Run saved to ${file}`);
  if (!pass) console.log(`\n${RECORDED}`);
  stage = 'writing the evidence';
  if (process.argv.includes('--write-evidence')) console.log(`Evidence written to ${writeEvidence(file)}`);
  return pass ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`demo failed during ${stage}:`, err instanceof Error ? err.message : err);
    console.error(`\n${RECORDED}`);
    process.exit(1);
  },
);
