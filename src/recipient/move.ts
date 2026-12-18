import { Account, Asset, Memo, Operation, StrKey, TransactionBuilder } from '@stellar/stellar-sdk/base';
import { fromStroops, toStroops } from '../core/network';

export const MOVE_FEE = 100n;
export const MAX_STROOPS = 9_223_372_036_854_775_807n;

export interface ClassicAsset { code: string; issuer: string }
export type PaymentMemo = string | { type: 'text' | 'id' | 'hash'; value: string };

interface MoveDraft {
  source: string;
  destination: string;
  amount: string;
  memo?: PaymentMemo;
}

export type MoveError = 'address' | 'self' | 'amount' | 'balance' | 'memo' | 'fee' | 'missing' | 'noTrust' | 'capacity';

function buildMemo(memo: PaymentMemo | undefined): Memo {
  if (!memo) return Memo.none();
  if (typeof memo === 'string') return Memo.text(memo);
  switch (memo.type) {
    case 'text': return Memo.text(memo.value);
    case 'id': return Memo.id(memo.value);
    case 'hash': {
      if (/^[A-Fa-f0-9]{64}$/.test(memo.value)) return Memo.hash(memo.value);
      if (!/^[A-Za-z0-9+/]{43}=$/.test(memo.value)) throw new Error('Invalid hash memo');
      return Memo.hash(Uint8Array.from(atob(memo.value), (character) => character.charCodeAt(0)));
    }
  }
}

export function validateMove(draft: MoveDraft & {
  availableUsdc: bigint;
  spendableXlm: bigint;
  target?: { canReceive: boolean; receiveCapacity: bigint } | null;
}): MoveError | null {
  if (!StrKey.isValidEd25519PublicKey(draft.destination)) return 'address';
  if (draft.source === draft.destination) return 'self';
  let amount: bigint;
  try { amount = toStroops(draft.amount); } catch { return 'amount'; }
  if (amount <= 0n || amount > MAX_STROOPS) return 'amount';
  if (amount > draft.availableUsdc) return 'balance';
  try { buildMemo(draft.memo); } catch { return 'memo'; }
  if (draft.spendableXlm < MOVE_FEE) return 'fee';
  if (draft.target === null) return 'missing';
  if (draft.target && !draft.target.canReceive) return 'noTrust';
  if (draft.target && amount > draft.target.receiveCapacity) return 'capacity';
  return null;
}

export function buildMovePayment({ source, sequence, destination, amount, memo, usdc, networkPassphrase }: MoveDraft & {
  sequence: string;
  usdc: ClassicAsset;
  networkPassphrase: string;
}) {
  return new TransactionBuilder(new Account(source, sequence), { fee: MOVE_FEE.toString(), networkPassphrase })
    .addOperation(Operation.payment({ destination, amount: fromStroops(toStroops(amount)), asset: new Asset(usdc.code, usdc.issuer) }))
    .addMemo(buildMemo(memo))
    .setTimeout(120)
    .build();
}
