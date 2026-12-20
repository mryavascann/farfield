import { StrKey } from '@stellar/stellar-sdk/base';
import { AnchorError, FINAL_STATUSES } from '../core/anchor';
import { toStroops } from '../core/network';
import { webUrl } from './config';
import { MAX_STROOPS } from './move';
import type { CashOutPort } from './ports';
import type { CopyKey } from './strings';

export const CASH_OUT_TIMEOUT = 5 * 60_000;
const POLL_INTERVAL = 5_000;

type Started = Awaited<ReturnType<CashOutPort['start']>>;
type AnchorStatus = Awaited<ReturnType<CashOutPort['status']>>;
export type AnchorPayment = NonNullable<AnchorStatus['payment']>;
type CashOutError = 'timeout' | 'error' | 'expired' | 'refunded' | 'anchor' | 'payment';
type Session = Started & { deadline: number; requested: bigint; maximum: bigint; hash?: string };

export type CashOutState =
  | { step: 'entry'; invalid?: boolean }
  | { step: 'starting'; deadline: number; amount: string; maximum: bigint }
  | ({ step: 'waiting'; nextPoll: number; retrying?: boolean } & Session)
  | ({ step: 'polling'; retrying?: boolean } & Session)
  | ({ step: 'confirm' | 'sending'; payment: AnchorPayment } & Session)
  | { step: 'completed'; amountOut?: string; amountOutAsset?: string; hash?: string }
  | { step: 'failed'; error: CashOutError; hash?: string; message?: CopyKey }
  | { step: 'cancelled'; hash?: string };

export type CashOutAction =
  | { type: 'start'; now: number; amount: string; minimum: bigint; maximum: bigint }
  | { type: 'started'; now: number; result: Started }
  | { type: 'tick'; now: number }
  | { type: 'status'; now: number; result: AnchorStatus }
  | { type: 'cancel' }
  | { type: 'send'; now: number }
  | { type: 'submitted'; hash: string; now: number }
  | { type: 'port-failed'; now: number; fatal?: boolean }
  | { type: 'payment-failed'; message: CopyKey };

export const initialCashOut: CashOutState = { step: 'entry' };

function validAmount(amount: unknown, minimum: bigint, maximum: bigint): amount is string {
  if (typeof amount !== 'string') return false;
  try {
    const value = toStroops(amount);
    return value >= minimum && value <= maximum;
  } catch {
    return false;
  }
}

function validPayment(payment: AnchorPayment): boolean {
  return typeof payment.destination === 'string' && StrKey.isValidEd25519PublicKey(payment.destination)
    && validAmount(payment.amount, 1n, MAX_STROOPS)
    && (payment.memoType === undefined || ['text', 'id', 'hash'].includes(payment.memoType))
    && (payment.memoType === undefined || payment.memoType === 'text' || Boolean(payment.memo))
    && (payment.memo === undefined || typeof payment.memo === 'string');
}

function failed(error: CashOutError, hash?: string): CashOutState {
  return hash ? { step: 'failed', error, hash } : { step: 'failed', error };
}

function wait(session: Session, now: number, retrying?: boolean): CashOutState {
  const { id, interactiveUrl, deadline, requested, maximum, hash } = session;
  return { id, interactiveUrl, deadline, requested, maximum, hash, step: 'waiting', nextPoll: now + POLL_INTERVAL, retrying };
}

export function nextCashOut(state: CashOutState, action: CashOutAction): CashOutState {
  if (state.step === 'entry' && action.type === 'start') {
    const amount = action.amount.trim();
    return validAmount(amount, action.minimum, action.maximum)
      ? { step: 'starting', amount, maximum: action.maximum, deadline: action.now + CASH_OUT_TIMEOUT }
      : { step: 'entry', invalid: true };
  }
  if (action.type === 'cancel' && (state.step === 'entry' || ('deadline' in state && state.step !== 'sending'))) {
    return 'hash' in state && state.hash ? { step: 'cancelled', hash: state.hash } : { step: 'cancelled' };
  }
  if (!('deadline' in state)) return state;
  const hash = 'hash' in state ? state.hash : undefined;
  if (state.step !== 'sending' && 'now' in action && action.now >= state.deadline) return failed('timeout', hash);

  if (state.step === 'starting' && action.type === 'started') {
    const url = webUrl(action.result?.interactiveUrl);
    if (!url || typeof action.result.id !== 'string' || !action.result.id.trim()) return failed('anchor');
    return wait({ id: action.result.id, interactiveUrl: url.href, deadline: state.deadline, requested: toStroops(state.amount), maximum: state.maximum }, action.now);
  }
  if (state.step === 'waiting' && action.type === 'tick' && action.now >= state.nextPoll) return { ...state, step: 'polling' };
  if (state.step === 'starting' && action.type === 'port-failed') return failed('anchor');
  if (state.step === 'polling' && action.type === 'port-failed') return action.fatal ? failed('anchor', hash) : wait(state, action.now, true);
  if (state.step === 'polling' && action.type === 'status') {
    const result = action.result;
    if (!result || typeof result.status !== 'string' || !result.status) return failed('anchor', hash);
    if (FINAL_STATUSES.has(result.status)) {
      if (result.status === 'completed') {
        const amountOut = typeof result.amountOut === 'string' && /^\d+(\.\d+)?$/.test(result.amountOut) ? result.amountOut : undefined;
        return { step: 'completed', amountOut, amountOutAsset: result.amountOutAsset, hash };
      }
      return failed(result.status === 'expired' || result.status === 'refunded' ? result.status : 'error', hash);
    }
    if (!hash && result.payment) {
      const payment = result.payment;
      return result.status === 'pending_user_transfer_start' && validPayment(payment)
        && validAmount(payment.amount, state.requested, state.requested) && state.requested <= state.maximum
        ? { ...state, step: 'confirm', payment } : failed('anchor');
    }
    return wait(state, action.now);
  }
  if (state.step === 'confirm' && action.type === 'send') return { ...state, step: 'sending' };
  if (state.step === 'sending' && action.type === 'submitted') {
    return action.now >= state.deadline ? failed('timeout', action.hash) : wait({ ...state, hash: action.hash }, action.now);
  }
  if (state.step === 'sending' && action.type === 'payment-failed') return { step: 'failed', error: 'payment', message: action.message };
  return state;
}

export async function cashOutCommand(port: CashOutPort, state: CashOutState, secretKey: () => string, now: () => number): Promise<CashOutAction | undefined> {
  try {
    if (state.step === 'starting') {
      const result = await port.start({ secretKey: secretKey(), amount: state.amount });
      return { type: 'started', result, now: now() };
    }
    if (state.step === 'polling') {
      const result = await port.status(state.id);
      return { type: 'status', result, now: now() };
    }
  } catch (error) {
    return { type: 'port-failed', now: now(), fatal: error instanceof AnchorError };
  }
}
