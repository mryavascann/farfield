/**
 * `CashOutPort` backed by a real SEP-24 anchor (core/anchor.ts): SEP-10 login with the
 * recipient's own key, an interactive withdrawal, then status polling that turns the
 * anchor's payment instructions into the page's payment shape.
 *
 * The JWT lives only in this closure (memory). It is never logged, stored or shown.
 */
import { Keypair } from '@stellar/stellar-sdk/base';
import {
  fetchAnchorConfig,
  getWithdraw,
  sep10Login,
  startWithdraw,
  type AnchorConfig,
  type AnchorOptions,
  type WithdrawStatus,
} from '../core/anchor';
import type { CashOutPort } from './ports';

export interface AnchorPortOptions extends AnchorOptions {
  homeDomain: string;
  networkPassphrase: string;
  asset: { code: string; issuer: string };
}

type PortStatus = Awaited<ReturnType<CashOutPort['status']>>;

/** The page's view of a SEP-24 transaction; `payment` only while the anchor waits for it. */
export function toPortStatus(s: WithdrawStatus): PortStatus {
  const out: PortStatus = { status: s.status };
  if (s.amountOut) out.amountOut = s.amountOut;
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
  /** Withdrawal id -> bearer token. Memory only. */
  const sessions = new Map<string, string>();
  const opts: AnchorOptions = {};
  if (o.fetch) opts.fetch = o.fetch;
  if (o.timeoutMs) opts.timeoutMs = o.timeoutMs;

  async function anchor(): Promise<AnchorConfig> {
    config ??= await fetchAnchorConfig(o.homeDomain, opts);
    return config;
  }

  return {
    async start({ secretKey, amount }) {
      const cfg = await anchor();
      const key = Keypair.fromSecret(secretKey);
      const session = await sep10Login(cfg, key, o.networkPassphrase, opts);
      if (session.sub !== key.publicKey()) throw new Error('anchor logged in another account');
      const started = await startWithdraw(cfg, session.jwt, { assetCode: o.asset.code, assetIssuer: o.asset.issuer, account: key.publicKey(), amount }, opts);
      sessions.set(started.id, session.jwt);
      return { id: started.id, interactiveUrl: started.interactiveUrl };
    },
    async status(id) {
      const jwt = sessions.get(id);
      if (!jwt) throw new Error('unknown withdrawal');
      const s = toPortStatus(await getWithdraw(await anchor(), jwt, id, opts));
      if (['completed', 'refunded', 'expired', 'error'].includes(s.status)) sessions.delete(id);
      return s;
    },
  };
}
