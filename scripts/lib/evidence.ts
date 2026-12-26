/**
 * Public evidence and transaction links from a saved demo run (.farfield/runs/*.json).
 * Only public data goes in: addresses, transaction hashes, verified facts. The run file
 * itself holds no secret keys, JWTs or recovery words; this writer also refuses to emit
 * anything that looks like a Stellar secret key or a JWT.
 */
import { StrKey } from '@stellar/stellar-sdk';
import { isValidMnemonic } from '../../src/core/mnemonic';
import { EVIDENCE_JSON, prepareEvidenceSync, type Transactions, type EvidenceTransaction } from '../evidence-sync';
import { PRODUCT_NAME } from '../../src/core/brand';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { explorerTxUrl, fromStroops } from '../../src/core/network';
import { FEE_SHARE_THRESHOLD_XLM, FEE_SHARE_XLM } from '../../src/recipient/move';
import { REJECTION_IDS, rejectionEvidenceStatus, summarizeFlowChecks, type FlowResult } from './report';
import { ROOT, STATE_DIR } from './setup';

export const EVIDENCE_FILE = resolve(ROOT, 'docs', 'EVIDENCE.md');
const BATCH_FILE = resolve(ROOT, 'docs', 'measurements', 'batch.json');

interface SavedRun {
  network: string;
  startedAt: string;
  finishedAt: string;
  totalSeconds?: number;
  contractId: string;
  wasmSha256: string;
  admin: string;
  sender: string;
  officer: string;
  anchorDomain?: string;
  pass: boolean;
  flows: FlowResult[];
}

interface Row {
  id: string;
  what: string;
  where: string;
  expected: string;
  error: string;
  hash?: string;
  feeCharged?: string;
}

const PROVES: Record<string, string> = {
  '1': 'The phone needs no network: it makes a key from 12 words and signs only `USDC_SAC.trust(recipient)`. The organization rebuilds the exact authorization from the 236-character token alone.',
  '2': 'One transaction opens the account, creates its USDC trustline and pays. The amount is chosen after the signature; a separate account submits and pays the fee.',
  '3': 'Later payments need no new signature from the recipient.',
  '4': 'Several accounts are opened in one transaction.',
  '+': 'A plain classic payment to the same kind of new address fails on the ledger (`op_no_destination`), and nothing is opened; for the same address, one ' + PRODUCT_NAME + ' transaction opens the account and pays.',
  '+2': 'The closest route without CAP-73. The recipient signs a complete classic transaction offline. Submitted unchanged, it works. The signature is lost if the amount changes or if the source account sends another transaction first. Both refusals happen at submission: they are not recorded on the ledger, so they have no explorer link and are not counted as ledger evidence.',
  '5a': "The recipient logs in to a test anchor with its own key (SEP-10), withdraws (SEP-24) and pays the anchor from its own account, fee included.",
  '5b': `The recipient moves USDC to another Stellar wallet and pays its own fee. If the wallet has less than ${FEE_SHARE_THRESHOLD_XLM} XLM spendable and the sender has enough XLM, the same transaction adds a ${FEE_SHARE_XLM} XLM fee share.`,
  '6': 'What must be refused is refused by the network itself.',
};

const link = (hash: string) => `[\`${hash.slice(0, 10)}…\`](${explorerTxUrl(hash)})`;
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const num = (s: string | number | bigint | undefined) => (s === undefined ? '?' : BigInt(s).toLocaleString('en-US'));
const xlm = (stroops: string | number | bigint | undefined) => (stroops === undefined ? '?' : fromStroops(BigInt(stroops)));

function metric(flow: FlowResult | undefined, key: string): string | undefined {
  const m = flow?.details.metrics as Record<string, unknown> | undefined;
  const v = m?.[key];
  return v === undefined ? undefined : String(v);
}

interface Measurement {
  n: number;
  hash: string;
  status: EvidenceTransaction['status'];
  feeCharged?: string;
}

interface Batch {
  wasmSha256?: string;
  largestPassingN?: number;
  firstLimit?: { name: string; detail: string };
  real?: Measurement & { feeCharged: string };
  boundary?: Measurement;
}

/**
 * Text that may be published, or an error. It is read as written and as a page shows it, because the backup card
 * writes its key in two elements and its words in twelve. `secrets` are values of this run that must not be in it;
 * the error never repeats what was found.
 */
export function publicEvidence(text: string, secrets: readonly string[] = []): string {
  const refuse = (what: string): never => { throw new Error(`refusing to write evidence: ${what}`); };
  const shown = (gap: string) => text.replace(/<[^>]*>/g, (tag) => `${gap}${/\svalue=\\?"([^"\\]*)/.exec(tag)?.[1] ?? ''}${gap}`);
  for (const reading of [text, shown('')]) {
    if (/\bS[A-Z2-7]{55}\b/.test(reading) || /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./.test(reading)
      || [...reading.matchAll(/(?=(S[A-Z2-7]{55}))/g)].some(([, key]) => StrKey.isValidEd25519SecretSeed(key!))) {
      refuse('it contains something that looks like a secret key or a JWT');
    }
    if (secrets.some((secret) => !secret || reading.includes(secret))) refuse('private data of this run');
  }
  const words = shown(' ').replace(/\\[nrt"]/g, ' ').match(/[a-z]+/gi) ?? [];
  if (words.some((_, at) => isValidMnemonic(words.slice(at, at + 12).join(' ')))) refuse('recovery words');
  return text;
}

function rejectionRows(run: SavedRun) {
  const rejection = run.flows.find((f) => f.id === '6');
  return ((rejection?.details.rejections as Row[] | undefined) ?? []).map((row) => {
    if (row.where === 'UNEXPECTED_SUCCESS' || row.where === 'UNEXPECTED SUCCESS') return { ...row, where: 'UNEXPECTED_SUCCESS' };
    if (row.where === 'NOT_RUN' || row.where === 'not run') return { ...row, where: 'NOT_RUN' };
    const linked = rejection?.txs.find((tx) => tx.hash === row.hash && tx.ledgerStatus === 'FAILED' && tx.label.startsWith(`6${row.id} `));
    const failed = row.where === 'FAILED' || row.where === 'on-chain FAILED';
    const status = failed && linked
      ? rejectionEvidenceStatus('FAILED', row.hash, { hash: linked.hash, successful: false })
      : 'SIMULATION_ONLY';
    return { ...row, where: status, hash: status === 'FAILED' ? row.hash : undefined };
  });
}

export function renderEvidenceJson(run: SavedRun, batch: Batch | null): string {
  const transactions: Transactions = {};
  function add(key: string, hash: string, status: EvidenceTransaction['status'], fee: unknown) {
    const feeStroops = fee == null ? null : Number(fee);
    if (Object.hasOwn(transactions, key) || !/^[0-9a-f]{64}$/.test(hash) ||
        !['SUCCESS', 'FAILED'].includes(status) ||
        (feeStroops !== null && (!Number.isSafeInteger(feeStroops) || feeStroops < 0))) {
      throw new Error(`Invalid or duplicate evidence for ${key}`);
    }
    transactions[key] = { hash, url: explorerTxUrl(hash), status, feeStroops };
  }

  for (const flow of run.flows) {
    const details = flow.details;
    const fee = metric(flow, 'feeCharged');
    for (const tx of flow.txs) {
      const record = (key: string, charged: unknown) => add(key, tx.hash, tx.ledgerStatus, charged);
      if (flow.id === '6') continue; // Match each verified rejection to its row below.
      switch (`${flow.id}/${tx.label}`) {
        case '2/open_and_pay': record('opening', fee); break;
        case '3/pay_tranche': record('nextTranche', fee); break;
        case '4/open_and_pay': record('batch8', fee); break;
        case '+/classic payment': record('todayFailed', details.classicFeeStroops); break;
        case '+/open_and_pay': record('todayOpened', fee); break;
        case '+2/classic transaction, unchanged': record('classicPresigned', details.classicFeeStroops); break;
        case '5a/payment to the anchor': record('cashOut', details.paymentFeeStroops); break;
        case '5b/move to a wallet with no XLM': record('moveWithFeeShare', details.paymentFeeStroops); break;
        case '5b/second move, no fee share': record('moveWithoutFeeShare', details.secondPaymentFeeStroops); break;
        default: throw new Error(`Unknown evidence transaction in flow ${flow.id}`);
      }
    }
  }
  for (const row of rejectionRows(run)) {
    if (row.where === 'FAILED' && row.hash && REJECTION_IDS.includes(row.id)) {
      add(`rejection.${row.id}`, row.hash, 'FAILED', row.feeCharged);
    }
  }
  for (const item of [batch?.real, batch?.boundary]) {
    if (item && Number.isSafeInteger(item.n)) add(`batch${item.n}`, item.hash, item.status, item.feeCharged);
  }
  const { startedAt, finishedAt, contractId, wasmSha256 } = run;
  const cashOutSkipped = run.flows.some((flow) => flow.id === '5a' && flow.status === 'SKIPPED');
  const json = publicEvidence(JSON.stringify({ startedAt, finishedAt, contractId, wasmSha256, cashOutSkipped, transactions }, null, 2) + '\n');
  if (![startedAt, finishedAt].every((value) => new Date(value).toISOString() === value) ||
      !/^C[A-Z2-7]{55}$/.test(contractId) || !/^[0-9a-f]{64}$/.test(wasmSha256)) throw new Error('Invalid evidence metadata');
  return json;
}

export function renderEvidence(run: SavedRun, batch: Batch | null): string {
  const rows = rejectionRows(run);
  const verified = rows.length === REJECTION_IDS.length && REJECTION_IDS.every((id) => rows.some((r) => r.id === id && r.where === 'FAILED'))
    && new Set(rows.map((r) => r.hash)).size === rows.length;
  const flows = run.flows.map((f): FlowResult => f.id === '6' && !verified ? {
    ...f,
    status: 'FAIL',
    txs: f.txs.filter((tx) => tx.ledgerStatus !== 'FAILED' || rows.some((row) => row.where === 'FAILED' && row.hash === tx.hash)),
  } : f);
  const flow = (id: string) => flows.find((f) => f.id === id);
  const pass = run.pass && flows.every((f) => f.status !== 'FAIL');
  const out: string[] = [];
  out.push('# Evidence');
  out.push('');
  out.push(
    'Check it without a network: `npm run evidence:verify` reads the ledger records of every linked transaction in [`docs/ledger`](ledger) and follows each one from the signed envelope to the hash of its ledger header. That hash is what to compare with any other copy of testnet\'s history. The reasons for refusals come from the RPC\'s diagnostic events, and the opened accounts and trustlines from Horizon\'s effects.',
    '',
    'Regenerate with `npm run demo -- --write-evidence` (new run on testnet), or `npm run evidence` to rewrite this file from the last saved run (`.farfield/runs/latest.json`). Then run `npm run evidence:freeze` to keep the new records.',
  );
  out.push('');
  out.push(`- Run: ${run.startedAt} to ${run.finishedAt} (UTC)${run.totalSeconds ? `, ${run.totalSeconds} s` : ''}`);
  out.push(`- Network: Stellar ${run.network}`);
  out.push(`- Contract: [\`${run.contractId}\`](https://stellar.expert/explorer/testnet/contract/${run.contractId})`);
  out.push(`- Contract wasm sha256: \`${run.wasmSha256}\` (\`contracts/disburser/artifacts/disburser.wasm\`)`);
  out.push(`- Admin \`${run.admin}\`, sender (fee payer) \`${run.sender}\`, officer \`${run.officer}\``);
  out.push(`- Result: **${pass ? 'PASS' : 'FAIL'}** - ${summarizeFlowChecks(flows)}`);
  out.push('');
  out.push('## Flows');
  out.push('');
  out.push('| # | Flow | What it checks | Result | Transactions | Verified facts |');
  out.push('|---|---|---|---|---|---|');
  for (const f of flows) {
    const txs = f.txs.map((t) => `${cell(t.label)}: ${link(t.hash)}${t.ledgerStatus === 'FAILED' ? ' (FAILED)' : ''}`).join('<br>') || '-';
    const facts = f.id === '6' ? 'see the table below' : f.facts.map(cell).join('<br>');
    const notes = f.notes.length ? `<br>_${f.notes.map(cell).join('; ')}_` : '';
    const status = f.status === 'SKIPPED' ? `SKIPPED: ${f.skipped}` : f.status;
    out.push(`| ${f.id} | ${cell(f.name)} | ${cell(PROVES[f.id] ?? '')} | ${status} | ${txs} | ${facts}${notes} |`);
  }

  const f1 = flow('1');
  if (f1?.details.token) {
    const t = String(f1.details.token);
    out.push('');
    out.push('### The token of flow 1');
    out.push('');
    out.push(`\`${t.slice(0, 24)}…${t.slice(-8)}\` (${t.length} characters, address code ${String(f1.details.addressCode)}). Decoded: signs \`trust\` on the USDC contract; amount: none; sender: none; organization contract: none. Its nonce was spent by flow 2, which is why 6c fails.`);
  }

  if (rows.length) {
    out.push('');
    out.push('## Rejections (flow 6)');
    out.push('');
    out.push('The transactions in FAILED rows were submitted with hand-built resources after the simulation refused them. The ledger recorded their failures. SIMULATION_ONLY indicates missing verified ledger evidence.');
    out.push('');
    out.push('| | Attempt | Where refused | Expected | Observed | Transaction | Fee (stroops) |');
    out.push('|---|---|---|---|---|---|---:|');
    for (const r of rows) {
      out.push(`| 6${r.id} | ${cell(r.what)} | ${r.where} | ${cell(r.expected)} | ${cell(r.error)} | ${r.hash ? link(r.hash) : '-'} | ${num(r.feeCharged)} |`);
    }
    const state = (flow('6')?.facts ?? []).filter((x) => /state unchanged|refuses the tampered/.test(x));
    if (state.length) {
      out.push('');
      for (const s of state) out.push(`- ${s}`);
    }
  }

  out.push('');
  out.push('## Batch size');
  out.push('');
  if (batch?.largestPassingN) {
    out.push(
      `Measured separately with \`npm run measure:batch\`: **${batch.largestPassingN} accounts** fit in one transaction; the first limit reached is ${batch.firstLimit?.name === 'contractEventsBytes' ? 'the contract events size (16,384 bytes)' : batch.firstLimit?.name} (${batch.firstLimit?.detail}).` +
        (batch.real ? ` Real transaction with n = ${batch.real.n}: ${link(batch.real.hash)}.` : '') +
        (batch.wasmSha256 && batch.wasmSha256 !== run.wasmSha256
          ? ` The measurement used an earlier contract build (wasm \`${batch.wasmSha256.slice(0, 12)}…\`); rerun \`npm run measure:batch\` to refresh it for this build.`
          : '') +
        ' Details: [measurements/batch.md](measurements/batch.md).',
    );
  } else out.push('See [measurements/batch.md](measurements/batch.md).');

  out.push('');
  out.push('## Fees in this run');
  out.push('');
  out.push('| Transaction | Fee charged (stroops) | XLM |');
  out.push('|---|---:|---:|');
  const single = metric(flow('2'), 'feeCharged');
  const tranche = metric(flow('3'), 'feeCharged');
  const batchFee = metric(flow('4'), 'feeCharged');
  const n = ((flow('4')?.details.recipients as unknown[]) ?? []).length || 8;
  if (single) out.push(`| Single opening (account + trustline + payment), flow 2 | ${num(single)} | ${xlm(single)} |`);
  if (tranche) out.push(`| Next tranche, flow 3 | ${num(tranche)} | ${xlm(tranche)} |`);
  if (batchFee) out.push(`| Batch opening of ${n}, per account, flow 4 | ${num(BigInt(batchFee) / BigInt(n))} | ${xlm(BigInt(batchFee) / BigInt(n))} |`);
  if (batch?.real) {
    const per = BigInt(batch.real.feeCharged) / BigInt(batch.real.n);
    const other = batch.wasmSha256 && batch.wasmSha256 !== run.wasmSha256 ? `, contract build \`${batch.wasmSha256.slice(0, 12)}…\`, not this run's` : '';
    out.push(`| Batch opening of ${batch.real.n}, per account (measurement${other}) | ${num(per)} | ${xlm(per)} |`);
  }
  const classicFee = flow('+2')?.details.classicFeeStroops as string | undefined;
  if (classicFee) out.push(`| Classic transaction signed in advance (account + trustline + payment), flow +2 | ${num(classicFee)} | ${xlm(classicFee)} |`);
  for (const id of ['5a', '5b']) {
    const fee = flow(id)?.details.paymentFeeStroops as string | undefined;
    if (fee) out.push(`| ${id === '5a' ? 'Recipient pays the anchor' : 'Recipient moves USDC with the XLM fee share (two operations)'}, paid by the recipient, flow ${id} | ${num(fee)} | ${xlm(fee)} |`);
  }
  const second = flow('5b')?.details.secondPaymentFeeStroops as string | undefined;
  if (second) out.push(`| Recipient moves USDC again (one operation), paid by the recipient, flow 5b | ${num(second)} | ${xlm(second)} |`);
  out.push('');
  out.push('Opening an account also moves 1.6 XLM from the contract to the recipient: 1.5 XLM stays locked as reserves (account and trustline), 0.1 XLM pays the recipient\'s own fees.');

  out.push('');
  out.push('## What is simulated');
  out.push('');
  out.push('- Testnet only: Circle test USDC (`GBBD47…FLA5`), SDF test anchor.');
  out.push('- Offline signing is shown with an in-process network lock (`fetch`, `http`, `https` throw while the phone code runs).');
  out.push(
    '- The anchor\'s interactive step is done headlessly with the calls its reference UI makes, and obviously fake data: "Test User", `test-user@example.com`, "FAKE TEST BANK", `0000000000`.',
  );
  out.push('- Beneficiary references are invented per run.');
  out.push("- The [phone recording](img/phone-offline.mp4) shows an Android emulator beside a desktop browser. That browser's camera is software: [the recording script](https://github.com/mryavascann/ios-safari-check/blob/main/android/film.mjs) gives it a screenshot of the phone, taken at that moment, and the app reads the QR code from that picture.");
  out.push('');

  return publicEvidence(out.join('\n'));
}

export function writeEvidence(runFile = resolve(STATE_DIR, 'runs', 'latest.json')): string {
  if (!existsSync(runFile)) throw new Error(`no saved run at ${runFile}; run \`npm run demo\` first`);
  const run = JSON.parse(readFileSync(runFile, 'utf8')) as SavedRun;
  const batch = existsSync(BATCH_FILE) ? JSON.parse(readFileSync(BATCH_FILE, 'utf8')) : null;
  const markdown = renderEvidence(run, batch);
  const json = renderEvidenceJson(run, batch);
  const sync = prepareEvidenceSync(json);
  writeFileSync(EVIDENCE_FILE, markdown);
  writeFileSync(EVIDENCE_JSON, json);
  sync();
  return EVIDENCE_FILE;
}
