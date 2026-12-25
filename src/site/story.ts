/**
 * What the landing page's story shows as fact: codes, amounts, times and transactions. All of it is read
 * from the recorded run and checked against the ledger records kept for it, so nothing is typed by hand
 * and a value that no longer holds stops the build.
 */
import { addressCode } from '../core/address-code';
import { TESTNET } from '../core/network';
import { decodeRegistrationToken } from '../core/token';
import { valuesLabel, type RecordedOutcome, type RecordedRun, type RecordedStep } from './recorded';

/** A kept ledger record after it was checked, with what it paid and to whom. */
export interface StoryOutcome extends RecordedOutcome {
  resultCode: string;
  feeStroops: number;
  payments: ReadonlyArray<{ to: string; amount: string }>;
}

export interface Story {
  label: string;
  address: string;
  /** The four digits that both screens show. */
  code: string;
  token: string;
  programme: string;
  claimHash: string;
  /** In USDC, as the screens write it. */
  amount: string;
  /** The fee allowance as the recipient page writes it. */
  allowance: string;
  /** The time of the payment as the recorded screen showed it, and the same moment for machines. */
  received: string;
  receivedAt: string;
  effects: string[];
  refused: { hash: string; result: string };
  /** The one transaction, with the fee the ledger took for it. */
  paid: { hash: string; feeStroops: number };
}

export function storyFacts(run: RecordedRun, outcome: (hash: string) => StoryOutcome): Story {
  const screen = (page: RecordedStep['page'], holds: RegExp) => run.steps.find((step) => step.page === page && holds.test(step.html))?.html ?? '';
  const registration = screen('recipient', /class="registration-qr"/);
  const account = screen('recipient', /class="account-balance"/);
  const officer = screen('panel', /class="ask-code"/);
  const comparison = screen('panel', /class="effects"/);
  const read = (what: string, html: string, pattern: RegExp) => {
    const found = pattern.exec(html)?.[1];
    if (!found) throw new Error(`the recorded run does not show the ${what}`);
    return found;
  };
  // Lines are read by their class and their words: the markup between the words may change with the look of the pages.
  const inside = (html: string, name: string) => new RegExp(`<(\\w+)[^>]* class="${name}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html)?.[2] ?? '';
  const words = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const same = (what: string, shown: unknown, known: unknown) => {
    if (shown !== known) throw new Error(`the ${what} in the recorded run is ${String(shown)}, not ${String(known)}`);
  };
  const transaction = (label: string) => {
    const found = run.steps.flatMap((step) => step.transactions).find((item) => item.label === label);
    if (!found) throw new Error(`the recorded run has no transaction “${label}”`);
    return found.hash;
  };

  const token = read('registration token', registration, /aria-label="Registration token"[^>]*>(FF1\.[A-Z2-7]+)</);
  const { recipient: address } = decodeRegistrationToken(token, TESTNET.networkPassphrase);
  const code = addressCode(address);
  same('code on the phone', read('code on the phone', words(inside(registration, 'address-code')), /(\d+)/), code);
  same('code on the panel', read('code on the panel', words(inside(officer, 'ask-code')), /(\d+)/), code);
  const programme = read('programme number', officer, /<input [^>]*id="ref-[^>]* value="([^"]+)"/);
  const claimHash = read('claim hash', words(inside(officer, 'claim-hash')), /^Claim hash ([0-9a-f]+…[0-9a-f]+)/);

  const refused = transaction('Plain payment');
  const plain = outcome(refused);
  same('outcome of the plain payment', plain.successful, false);
  const result = read('result of the plain payment', words(inside(comparison, 'outcome failed')), / result (op_[a-z_]+)$/);
  same('result of the plain payment', result.replace(/^op_|_/g, ''), plain.resultCode.replace(/^payment/, '').toLowerCase());

  const paid = transaction('Opening and first payment');
  const opening = outcome(paid);
  same('outcome of the opening', opening.successful, true);
  const amount = read('amount', words(inside(account, 'account-balance')), /^([\d.]+) USDC$/);
  const [payment, ...others] = opening.payments;
  same('number of payments', others.length, 0);
  same('address that was paid', payment?.to, address);
  same('amount', Number(amount), Number(payment?.amount));
  const [, receivedAt = '', received = ''] = /<time datetime="([^"]+)">([^<]+)</.exec(account) ?? [];
  same('time of the payment', Date.parse(receivedAt), Date.parse(opening.closedAt));
  const allowance = read('fee allowance', words(inside(account, 'spendable')), /([\d.]+) XLM/);
  const effects = [...inside(comparison, 'effects').matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map(([, effect]) => words(effect!.replace(/<span class="effect-mark"[\s\S]*?<\/span>/, '')));
  if (!effects.some((effect) => effect.startsWith(`${amount} USDC`))) throw new Error(`the comparison does not show the amount ${amount}`);

  return { label: valuesLabel(run.recordedAt), address, code, token, programme, claimHash, amount, allowance, received, receivedAt, effects, refused: { hash: refused, result }, paid: { hash: paid, feeStroops: opening.feeStroops } };
}
