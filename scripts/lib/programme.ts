/** Checks the example programme against the envelopes its manager signed, as they are kept in docs/ledger. */
import { Address, FeeBumpTransaction, TransactionBuilder, scValToNative } from '@stellar/stellar-sdk';
import { claimId } from '../../src/core/claim';
import { TESTNET, toStroops } from '../../src/core/network';
import type { ExampleProgramme } from '../../src/site/report-facts';
import { checkFrozen, creditsMatchPayments, type FrozenTransaction } from './frozen';

/** Whom a call of the contract pays: claim, amount and which payment it is, in one line each. */
function signedPayments(contract: string, record: FrozenTransaction): string[] {
  const tx = TransactionBuilder.fromXDR(record.transaction.envelope_xdr, TESTNET.networkPassphrase);
  const operation = (tx instanceof FeeBumpTransaction ? tx.innerTransaction : tx).operations[0];
  if (operation?.type !== 'invokeHostFunction' || operation.func.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a contract call');
  const { contractAddress, functionName, args } = operation.func.invokeContract;
  if (Address.fromScAddress(contractAddress).toString() !== contract) throw new Error('a call of another contract');
  const opening = String(functionName) === 'open_and_pay';
  if (!opening && String(functionName) !== 'pay_tranche') throw new Error(`not a payment: ${String(functionName)}`);
  return (scValToNative(args[0]!) as Array<{ claim_id: Uint8Array; amount: bigint; tranche?: number }>)
    .map((item) => [Buffer.from(item.claim_id).toString('hex'), item.amount, opening ? 1 : item.tranche].join(' '));
}

/**
 * Every payment of the programme was signed as a call of its one contract, for the claim that its programme
 * number stands for, and reached the address in the list. Throws where that does not hold; returns one line.
 */
export function verifyProgramme({ contract, salt, registrations }: ExampleProgramme, read: (hash: string) => FrozenTransaction): string {
  const listed = registrations.flatMap(({ ref, recipient, payments }) => payments.map(({ hash, amount, tranche }) => ({
    hash, to: `${recipient} ${toStroops(amount)}`, signed: [Buffer.from(claimId(salt, ref)).toString('hex'), toStroops(amount), tranche].join(' '),
  })));
  const same = (what: string, a: string[], b: string[]) => { if (a.sort().join() !== b.sort().join()) throw new Error(`${what} are not those in the list`); };
  for (const hash of new Set(listed.map((payment) => payment.hash))) {
    const record = read(hash);
    const tx = checkFrozen(hash, record);
    const mine = listed.filter((payment) => payment.hash === hash);
    if (!tx.successful || !creditsMatchPayments(tx)) throw new Error(`${hash} did not pay`);
    same('the signed payments', signedPayments(contract, record), mine.map(({ signed }) => signed));
    same('the people who were paid', tx.payments.map(({ to, amount }) => `${to} ${toStroops(amount)}`), mine.map(({ to }) => to));
  }
  // The contract pays in order, so a gap between two payments of a person shows that one is missing here.
  for (const { ref, payments } of registrations) {
    if (!payments.length || payments.some(({ tranche }, index) => tranche !== index + 1)) throw new Error(`the payments of ${ref} are not complete`);
  }
  return `${registrations.length} people, ${listed.length} payments, all signed as calls of ${contract}`;
}
