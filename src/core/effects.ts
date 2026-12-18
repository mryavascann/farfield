/**
 * Check Horizon effects of a payout transaction for one recipient.
 * Pure function: takes already-fetched records.
 */
import { USDC } from './network';

export interface EffectRecord {
  type: string;
  account: string;
  amount?: string;
  starting_balance?: string;
  asset_code?: string;
  asset_issuer?: string;
}

export interface PayoutCheck {
  ok: boolean;
  problems: string[];
  accountCreated?: EffectRecord;
  trustlineCreated?: EffectRecord;
  accountCredited?: EffectRecord;
}

/**
 * Expect, for `recipient` in this one transaction: `account_created`, a USDC
 * `trustline_created` and an `account_credited` of exactly `amount` USDC.
 */
export function checkPayoutEffects(
  effects: readonly EffectRecord[],
  recipient: string,
  amount: string,
  openingXlm?: string,
): PayoutCheck {
  const mine = effects.filter((e) => e.account === recipient);
  const isUsdc = (e: EffectRecord) => e.asset_code === USDC.code && e.asset_issuer === USDC.issuer;
  const accountCreated = mine.find((e) => e.type === 'account_created');
  const trustlineCreated = mine.find((e) => e.type === 'trustline_created' && isUsdc(e));
  const accountCredited = mine.find((e) => e.type === 'account_credited' && isUsdc(e));

  const problems: string[] = [];
  if (!accountCreated) problems.push('no account_created effect for recipient');
  else if (openingXlm !== undefined && accountCreated.starting_balance !== openingXlm)
    problems.push(`starting_balance ${accountCreated.starting_balance} != ${openingXlm}`);
  if (!trustlineCreated) problems.push('no USDC trustline_created effect for recipient');
  if (!accountCredited) problems.push('no USDC account_credited effect for recipient');
  else if (accountCredited.amount !== amount) problems.push(`credited ${accountCredited.amount} != ${amount}`);

  return {
    ok: problems.length === 0,
    problems,
    ...(accountCreated ? { accountCreated } : {}),
    ...(trustlineCreated ? { trustlineCreated } : {}),
    ...(accountCredited ? { accountCredited } : {}),
  };
}
