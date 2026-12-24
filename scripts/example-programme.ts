/**
 * Runs one small programme with fictional people on Stellar TESTNET, for the example payment report:
 * a contract of its own, eight households opened and paid in two batches, and a second payment for three of them.
 *
 *   npm run example:programme          run it and replace src/site/example-programme.json
 *   npm run evidence:freeze            then keep the ledger records of its transactions
 *
 * The keys are made here, live in memory and end with the run. The file holds public values only.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { MAX_OPENINGS_PER_TX } from '../src/core/limits';
import { fromStroops, toStroops } from '../src/core/network';
import { SETUP_STEPS, contractFloat, disburserAt, runSetupStep } from '../src/core/org-setup';
import { latestLedger } from '../src/core/testnet';
import type { ExampleProgramme } from '../src/site/report-facts';
import { DEMO_PROGRAM_SALT, attest, scanToken, signOffline, type OfflineRecipient } from './lib/recipients';
import { ROOT, loadWasm } from './lib/setup';

const FILE = resolve(ROOT, 'src/site/example-programme.json');
/** What the programme puts into its contract, in USDC. */
const DEPOSIT = '900';
/** Two visits: the people of one visit are opened and paid together. */
const VISITS = [
  { 'HH-0101': '45', 'HH-0102': '62.5', 'HH-0103': '78', 'HH-0104': '55', 'HH-0105': '96' },
  { 'HH-0106': '70.5', 'HH-0107': '84', 'HH-0108': '51' },
] as const;
const SECOND_PAYMENT = ['HH-0101', 'HH-0103', 'HH-0106'];

const keys = { admin: Keypair.random(), sender: Keypair.random(), officer: Keypair.random() };
const setup: ExampleProgramme['setup'] = [];
let contract: string | undefined;
for (const step of SETUP_STEPS) {
  const done = await runSetupStep(step, {
    keys, contractId: contract, loadWasm: async () => loadWasm().wasm,
    funding: { contractXlm: '60', contractUsdc: DEPOSIT, adminUsdc: '0' },
  });
  contract = done.contractId ?? contract;
  for (const [name, hash] of Object.entries(done.txs)) setup.push({ name, hash });
  console.log(`${step} ${Object.values(done.txs).join(' ')}`);
}
const disburser = disburserAt(contract!);
const signers = { admin: keys.admin, sender: keys.sender };

const registrations: ExampleProgramme['registrations'] = [];
const people = new Map<string, OfflineRecipient>();
for (const visit of VISITS) {
  const amounts = Object.entries(visit);
  if (amounts.length > MAX_OPENINGS_PER_TX) throw new Error('too many people for one transaction');
  const ledger = await latestLedger();
  const signed = [];
  for (const [ref, amount] of amounts) {
    const person = await signOffline(ref, ledger);
    people.set(ref, person);
    // The office works from the token on the phone's screen, as the panel does.
    const { decoded } = scanToken(person.token);
    signed.push({ trust: decoded.entry, opening: await attest(disburser, keys.officer, { claimId: person.claimId, publicKey: decoded.recipient }, toStroops(amount)) });
  }
  const { hash } = await disburser.openAndPay(signed.map(({ opening }) => opening), signed.map(({ trust }) => trust), signers);
  console.log(`opened and paid ${amounts.length} people ${hash}`);
  for (const [ref, amount] of amounts) {
    registrations.push({ ref, recipient: people.get(ref)!.publicKey, payments: [{ hash, amount: fromStroops(toStroops(amount)), tranche: 1 }] });
  }
}
for (const ref of SECOND_PAYMENT) {
  const { payments } = registrations.find((person) => person.ref === ref)!;
  const { amount } = payments[0]!;
  const { hash } = await disburser.payTranche([{ claimId: people.get(ref)!.claimId, tranche: 2, amount: toStroops(amount) }], signers);
  console.log(`paid ${ref} again ${hash}`);
  payments.push({ hash, amount, tranche: 2 });
}

const { usdc } = await contractFloat(contract!);
const { totalPaid, accountsOpened } = await disburser.stats();
console.log(`contract ${contract}: ${accountsOpened} people, ${fromStroops(totalPaid)} USDC paid, ${fromStroops(usdc)} USDC left`);
if (usdc + totalPaid !== toStroops(DEPOSIT)) throw new Error('what is left and what was paid do not add up to the deposit');
const programme: ExampleProgramme = { ranAt: new Date().toISOString(), contract: contract!, salt: DEMO_PROGRAM_SALT, setup, registrations };
writeFileSync(FILE, `${JSON.stringify(programme)}\n`);
