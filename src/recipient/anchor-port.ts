/**
 * `CashOutPort` backed by a real SEP-24 anchor (core/anchor.ts): SEP-10 login with the
 * recipient's own key, an interactive withdrawal, then status polling that turns the
 * anchor's payment instructions into the page's payment shape.
 *
 * The JWT lives only in this closure (memory). It is never logged, stored or shown.
 */
import { Keypair } from '@stellar/stellar-sdk/base';
import {
  AnchorError,
  FINAL_STATUSES,
  fetchAnchorConfig,
  getWithdraw,
  sep10Login,
  startWithdraw,
  verifyWithdrawalIdentity,
  verifyWithdrawalPayment,
  type WithdrawalIntent,
  type AnchorConfig,
  type AnchorOptions,
  type WithdrawStatus,
} from '../core/anchor';
import { toStroops } from '../core/network';
import type { CashOutPort } from './ports';

export interface AnchorPortOptions extends AnchorOptions {
  homeDomain: string;
  networkPassphrase: string;
  asset: { code: string; issuer: string };
  maximum?: bigint;
}

type PortStatus = Awaited<ReturnType<CashOutPort['status']>>;

/** The page's view of a SEP-24 transaction; `payment` only while the anchor waits for it. */
export function toPortStatus(s: WithdrawStatus): PortStatus {
  const out: PortStatus = { status: s.status };
  if (s.amountOut) out.amountOut = s.amountOut;
  if (s.amountOutAsset) out.amountOutAsset = s.amountOutAsset;
  if (s.message) out.message = s.message;
  if (s.status === 'pending_user_transfer_start' && s.withdrawAnchorAccount && s.amountIn) {
    out.payment = { destination: s.withdrawAnchorAccount, amount: s.amountIn };
    if (s.withdrawMemo !== undefined) out.payment.memo = s.withdrawMemo;
    if (s.withdrawMemoType) out.payment.memoType = s.withdrawMemoType;
  }
  return out;
}

export function createAnchorCashOut(o: AnchorPortOptions): CashOutPort {
  let config: AnchorConfig | undefined;
  const sessions = new Map<string, { jwt: string; intent: WithdrawalIntent }>();
  const maximum = o.maximum ?? toStroops('10');

  async function anchor(): Promise<AnchorConfig> {
    config ??= await fetchAnchorConfig(o.homeDomain, o);
    return config;
  }

  return {
    close(id) { sessions.delete(id); },
    async start({ secretKey, amount }) {
      const requested = toStroops(amount);
      if (requested <= 0n || requested > maximum) throw new AnchorError('Requested amount exceeds withdrawal limits');
      const cfg = await anchor();
      const key = Keypair.fromSecret(secretKey);
      const request = { assetCode: o.asset.code, assetIssuer: o.asset.issuer, account: key.publicKey(), amount };
      const { jwt } = await sep10Login(cfg, key, o.networkPassphrase, o);
      const started = await startWithdraw(cfg, jwt, request, o);
      if (sessions.has(started.id)) throw new AnchorError('Anchor reused an active withdrawal ID');
      sessions.set(started.id, { jwt, intent: { ...request, id: started.id, kind: 'withdrawal', maximum } });
      return started;
    },
    async status(id) {
      const session = sessions.get(id);
      if (!session) throw new AnchorError('unknown withdrawal');
      try {
        const status = await getWithdraw(await anchor(), session.jwt, id, o);
        if (sessions.get(id) !== session) throw new AnchorError('Withdrawal session was closed');
        verifyWithdrawalIdentity(status, session.intent);
        if (status.status === 'pending_user_transfer_start') verifyWithdrawalPayment(status, session.intent);
        if (FINAL_STATUSES.has(status.status)) sessions.delete(id);
        return toPortStatus(status);
      } catch (error) {
        if (error instanceof AnchorError && sessions.get(id) === session) sessions.delete(id);
        throw error;
      }
    },
  };
}
