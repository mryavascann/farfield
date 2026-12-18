/**
 * M0 smoke test on Stellar TESTNET, end to end, no prior setup:
 *
 *   a. generate admin, sender and recipient keys; fund admin and sender with friendbot
 *      (the recipient is NOT funded: it does not exist on the network)
 *   b. admin buys 5 USDC on the DEX
 *   c. upload the organization contract wasm, deploy a new instance,
 *      kur(admin, XLM_SAC, USDC_SAC, 1.6 XLM), fund it with 5 XLM and 3 USDC
 *   d. recipient signs USDC_SAC.trust(recipient) offline (no network calls)
 *   e. odeme(recipient, 1.23 USDC) in ONE transaction, two-step simulation,
 *      submitted and paid for by the sender; the admin signs only its auth entry
 *   f. verify on Horizon: account_created, trustline_created, account_credited 1.2300000 USDC,
 *      and this is the account's only transaction
 *   g. print a one-line summary and the explorer link; non-zero exit on failure
 *
 * Usage: npm run m0 -- --wasm <path/to/contract.wasm>   (or AIRPLANE_WASM=<path>)
 * Secrets are written only to .airplane/m0.json and never printed.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Address, nativeToScVal, type Keypair } from '@stellar/stellar-sdk';
import { checkPayoutEffects } from '../src/core/effects';
import { generateMnemonic, keypairFromMnemonic } from '../src/core/mnemonic';
import {
  ACCOUNT_OPENING_STROOPS,
  LEDGERS_PER_DAY,
  TESTNET,
  USDC,
  XLM_SAC,
  explorerTxUrl,
  fromStroops,
  toStroops,
} from '../src/core/network';
import { buildAndSubmitPayout } from '../src/core/payout';
import {
  accountTransactionHashes,
  buyUsdc,
  deployContract,
  fundWithFriendbot,
  invokeContract,
  latestLedger,
  newKeypair,
  rpcServer,
  transactionEffects,
  uploadWasm,
  waitFor,
} from '../src/core/testnet';
import { encodeAuthEntry, randomNonce, signTrustAuthorization, summarizeAuthEntry } from '../src/core/trust-auth';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STATE_DIR = resolve(ROOT, '.airplane');
const STATE_FILE = resolve(STATE_DIR, 'm0.json');

const PAYOUT_AMOUNT = '1.23';
const ADMIN_USDC = '5';
const MAX_XLM_FOR_USDC = '20';
const CONTRACT_XLM = '5';
const CONTRACT_USDC = '3';
const SIGNATURE_DAYS = 30;

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const log = (step: string, msg: string) => console.log(`[${step}] ${msg}`);

const state: Record<string, unknown> = { network: 'testnet', startedAt: new Date().toISOString() };
function saveState(): void {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n');
}
const keyRecord = (kp: Keypair) => ({ publicKey: kp.publicKey(), secret: kp.secret() });

async function main(): Promise<number> {
  const wasmPath = argValue('wasm') ?? process.env.AIRPLANE_WASM;
  if (!wasmPath) {
    console.error('Missing contract wasm: pass --wasm <path> or set AIRPLANE_WASM.');
    return 2;
  }
  const wasm = new Uint8Array(readFileSync(wasmPath));

  // a. keys
  const admin = newKeypair();
  const sender = newKeypair();
  const recipientPhrase = generateMnemonic();
  const recipient = keypairFromMnemonic(recipientPhrase);
  state.admin = keyRecord(admin);
  state.sender = keyRecord(sender);
  state.recipient = { ...keyRecord(recipient), mnemonic: recipientPhrase, path: "m/44'/148'/0'" };
  saveState();
  log('a', `admin ${admin.publicKey()} | sender ${sender.publicKey()} | recipient ${recipient.publicKey()} (unfunded)`);
  await Promise.all([fundWithFriendbot(admin.publicKey()), fundWithFriendbot(sender.publicKey())]);
  log('a', 'admin and sender funded by friendbot');

  // b. USDC from the DEX
  const dexHash = await buyUsdc(admin, ADMIN_USDC, MAX_XLM_FOR_USDC);
  state.dexTx = dexHash;
  log('b', `admin bought ${ADMIN_USDC} USDC on the DEX: ${dexHash}`);

  // c. contract
  const up = await uploadWasm(admin, wasm);
  log('c', `wasm uploaded (${wasm.length} bytes), hash ${Buffer.from(up.wasmHash).toString('hex')}`);
  const dep = await deployContract(admin, up.wasmHash);
  const contractId = dep.contractId;
  state.contractId = contractId;
  saveState();
  log('c', `contract deployed: ${contractId}`);
  await invokeContract(admin, contractId, 'kur', [
    Address.fromString(admin.publicKey()).toScVal(),
    Address.fromString(XLM_SAC).toScVal(),
    Address.fromString(USDC.sac).toScVal(),
    nativeToScVal(ACCOUNT_OPENING_STROOPS, { type: 'i128' }),
  ]);
  log('c', `kur(admin, XLM_SAC, USDC_SAC, ${ACCOUNT_OPENING_STROOPS}) done`);
  const transfer = (sac: string, amount: string) =>
    invokeContract(admin, sac, 'transfer', [
      Address.fromString(admin.publicKey()).toScVal(),
      Address.fromString(contractId).toScVal(),
      nativeToScVal(toStroops(amount), { type: 'i128' }),
    ]);
  await transfer(XLM_SAC, CONTRACT_XLM);
  await transfer(USDC.sac, CONTRACT_USDC);
  log('c', `contract funded with ${CONTRACT_XLM} XLM and ${CONTRACT_USDC} USDC`);

  // d. offline signature (the ledger number is read first; signing itself is pure)
  const validUntilLedger = (await latestLedger()) + LEDGERS_PER_DAY * SIGNATURE_DAYS;
  const nonce = randomNonce();
  const recipientAuth = await signTrustAuthorization({
    recipient,
    usdcSac: USDC.sac,
    nonce,
    validUntilLedger,
    networkPassphrase: TESTNET.networkPassphrase,
  });
  const authB64 = encodeAuthEntry(recipientAuth);
  const summary = summarizeAuthEntry(recipientAuth);
  state.recipientAuth = { xdr: authB64, bytes: recipientAuth.toXdr().length, nonce, validUntilLedger };
  saveState();
  log('d', `signed ${summary.functionName}(${summary.args.join(',')}) on ${summary.contract}, sub-calls ${summary.subInvocations}, valid until ledger ${validUntilLedger}, ${recipientAuth.toXdr().length} bytes`);

  // e. the payout transaction
  const amountStroops = toStroops(PAYOUT_AMOUNT);
  const payout = await buildAndSubmitPayout({
    server: rpcServer,
    networkPassphrase: TESTNET.networkPassphrase,
    contractId,
    sender,
    admin,
    recipient: recipient.publicKey(),
    amountStroops,
    recipientAuth,
  });
  state.payout = payout;
  saveState();
  log('e', `payout tx ${payout.hash} in ledger ${payout.ledger}, fee ${payout.feeCharged} stroops, ${payout.resources.instructions} instructions`);

  // f. Horizon verification
  const expectedAmount = fromStroops(amountStroops);
  const effects = await waitFor(
    () => transactionEffects(payout.hash),
    (e) => checkPayoutEffects(e, recipient.publicKey(), expectedAmount).ok,
  );
  const check = checkPayoutEffects(effects, recipient.publicKey(), expectedAmount, fromStroops(ACCOUNT_OPENING_STROOPS));
  const txs = await waitFor(
    () => accountTransactionHashes(recipient.publicKey()),
    (h) => h.length > 0,
  );
  const onlyTx = txs.length === 1 && txs[0] === payout.hash;
  state.verification = { effects: check, accountTransactions: txs, onlyTx };
  state.finishedAt = new Date().toISOString();
  saveState();
  for (const e of [check.accountCreated, check.trustlineCreated, check.accountCredited]) {
    if (e) log('f', `${e.type} ${JSON.stringify({ starting_balance: e.starting_balance, asset: e.asset_code, amount: e.amount })}`);
  }
  log('f', `recipient account transactions: ${txs.length} (${onlyTx ? 'only the payout' : 'UNEXPECTED'})`);

  // g. summary
  const pass = check.ok && onlyTx;
  if (!pass) console.error(`problems: ${[...check.problems, ...(onlyTx ? [] : ['payout is not the only transaction'])].join('; ')}`);
  console.log(
    `M0 ${pass ? 'PASS' : 'FAIL'}: recipient ${recipient.publicKey()} opened, USDC trustline added and ${expectedAmount} USDC paid in one transaction ${payout.hash}`,
  );
  console.log(explorerTxUrl(payout.hash));
  return pass ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    state.error = err instanceof Error ? { message: err.message, ...(err as object) } : String(err);
    saveState();
    console.error('M0 FAIL:', err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
