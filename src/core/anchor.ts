/**
 * Cash out through a SEP-24 anchor, for the recipient's own key.
 *
 *   fetchAnchorConfig  stellar.toml -> WEB_AUTH_ENDPOINT, TRANSFER_SERVER_SEP0024, SIGNING_KEY
 *   sep10Login         read and check the SEP-10 challenge, sign it, get a JWT
 *   startWithdraw      POST /transactions/withdraw/interactive -> { id, interactiveUrl }
 *   getWithdraw        GET  /transaction?id=... -> status and payment instructions
 *   buildAnchorPayment classic `payment` with the memo the anchor asked for
 *
 * Browser-safe: only `fetch` and `@stellar/stellar-sdk/base`. The SDK's WebAuth helpers
 * live in the root package (Horizon, axios), so the challenge checks are done here.
 * The JWT and the interactive URL are bearer credentials: callers must not log or store them.
 */
import { Account, Asset, Keypair, Memo, Operation, Transaction, TransactionBuilder, StrKey } from '@stellar/stellar-sdk/base';

import { TEST_ANCHOR, fromStroops, toStroops } from './network';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AnchorOptions {
  fetch?: FetchLike;
  /** Per-request timeout. */
  timeoutMs?: number;
  /** Additional trusted anchor hostnames, including their subdomains. */
  allowedDomains?: readonly string[];
}

export interface AnchorConfig {
  homeDomain: string;
  webAuthEndpoint: string;
  transferServerSep24: string;
  /** SEP-10 server account (G...). */
  signingKey: string;
}

/** Network failure, timeout or 5xx: the anchor cannot be used right now. */
export class AnchorUnreachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnchorUnreachableError';
  }
}

/** The anchor answered, but not with what the protocol requires. */
export class AnchorError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AnchorError';
  }
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_CHALLENGE_SECONDS = 3600;
const MAX_PAYMENT_STROOPS = (1n << 63n) - 1n;

export function anchorServiceUrl(value: string, homeDomain: string, allowedDomains: readonly string[] = []): URL {
  const domains = [homeDomain, ...allowedDomains];
  if (homeDomain === TEST_ANCHOR.homeDomain) {
    domains.push(new URL(TEST_ANCHOR.referenceServer).hostname, new URL(TEST_ANCHOR.interactiveUi).hostname);
  }
  let url: URL;
  try { url = new URL(value); } catch { throw new AnchorError('Invalid anchor service URL'); }
  const trusted = domains.some((entry) => {
    const domain = entry.toLowerCase();
    return /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(domain)
      && (url.hostname === domain || url.hostname.endsWith('.' + domain));
  });
  if (url.protocol !== 'https:' || url.username || url.password || !trusted) {
    throw new AnchorError('Anchor service URL must use HTTPS on a trusted domain');
  }
  return url;
}

function endpoint(value: string, homeDomain: string, opts: AnchorOptions): string {
  const url = anchorServiceUrl(value, homeDomain, opts.allowedDomains);
  if (url.search || url.hash) throw new AnchorError('Anchor endpoint cannot include a query or fragment');
  return url.href.replace(/\/+$/, '');
}

function safeMessage(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value
    .replace(/\b(Bearer\s+|(?:access[_-]?token|session[_-]?id|jwt|token)\s*[:=]\s*["']?)[^\s"'&,;]+/gi, '$1[redacted]')
    .replace(/\beyJ[A-Za-z0-9_=-]+\.[A-Za-z0-9_=-]+(?:\.[A-Za-z0-9_=-]*)?/g, '[redacted]')
    .replace(/[A-Za-z0-9_+\/=-]{24,}/g, '[redacted]')
    .replace(/\s+/g, ' ').trim().slice(0, 160) || undefined;
}

async function anchorFetch(url: string, init: RequestInit, opts: AnchorOptions = {}): Promise<Response> {
  const f = opts.fetch ?? ((u: string, i?: RequestInit) => globalThis.fetch(u, i));
  let res: Response;
  try {
    res = await f(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS) });
  } catch {
    throw new AnchorUnreachableError(`${new URL(url).host} unreachable`);
  }
  if (res.redirected || (res.status >= 300 && res.status < 400)) throw new AnchorError('Anchor redirects are refused', res.status);
  if (res.status >= 500) throw new AnchorUnreachableError(`${new URL(url).host} answered HTTP ${res.status}`);
  return res;
}

async function readJson(res: Response, what: string): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new AnchorError(`${what}: response is not JSON (HTTP ${res.status})`, res.status);
  }
  if (!res.ok) {
    const err = safeMessage((body as { error?: unknown })?.error);
    throw new AnchorError(`${what}: HTTP ${res.status}${err ? ` ${err}` : ''}`, res.status);
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new AnchorError(`${what}: expected a JSON object`, res.status);
  return body as Record<string, unknown>;
}

/** Top-level `KEY = "value"` pairs of a stellar.toml (tables and arrays are skipped). */
export function parseStellarToml(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) break; // the first table ends the top-level section
    const m = /^([A-Za-z0-9_]+)\s*=\s*"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/.exec(line);
    if (m) out[m[1]!] = m[2]!.replace(/\\(.)/g, '$1');
  }
  return out;
}

export async function fetchAnchorConfig(homeDomain: string, opts: AnchorOptions = {}): Promise<AnchorConfig> {
  const domain = homeDomain.toLowerCase();
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain)) throw new AnchorError('Invalid anchor home domain');
  const res = await anchorFetch(`https://${domain}/.well-known/stellar.toml`, { method: 'GET' }, opts);
  if (!res.ok) throw new AnchorError(`stellar.toml: HTTP ${res.status}`, res.status);
  const toml = parseStellarToml(await res.text());
  const webAuthEndpoint = toml.WEB_AUTH_ENDPOINT;
  const transferServerSep24 = toml.TRANSFER_SERVER_SEP0024;
  const signingKey = toml.SIGNING_KEY;
  if (!webAuthEndpoint || !transferServerSep24 || !signingKey) {
    throw new AnchorError('stellar.toml lacks WEB_AUTH_ENDPOINT, TRANSFER_SERVER_SEP0024 or SIGNING_KEY');
  }
  if (!StrKey.isValidEd25519PublicKey(signingKey)) throw new AnchorError('stellar.toml SIGNING_KEY is not a G... key');
  return {
    homeDomain: domain,
    webAuthEndpoint: endpoint(webAuthEndpoint, domain, opts),
    transferServerSep24: endpoint(transferServerSep24, domain, opts),
    signingKey,
  };
}

export interface ChallengeExpectations {
  serverKey: string;
  clientAccount: string;
  homeDomain: string;
  /** Host of WEB_AUTH_ENDPOINT. */
  webAuthDomain: string;
  networkPassphrase: string;
  /** Unix seconds; defaults to the local clock. */
  nowSeconds?: number;
  /** Memo ID requested for a shared account. */
  memo?: string;
}

/**
 * SEP-10 challenge checks: server account as source with sequence 0, a valid time window,
 * first operation `<home domain> auth` for the client, other operations from the server,
 * `web_auth_domain` equal to the endpoint's host, and the server's signature over the hash
 * for THIS network (a challenge made for another network fails the signature check).
 */
export function verifyChallenge(challengeXdr: string, e: ChallengeExpectations): Transaction {
  let tx: Transaction;
  try {
    tx = new Transaction(challengeXdr, e.networkPassphrase);
  } catch {
    throw new AnchorError('challenge is not a transaction envelope');
  }
  const fail = (why: string): never => {
    throw new AnchorError(`invalid SEP-10 challenge: ${why}`);
  };
  if (tx.source !== e.serverKey) fail('source is not the anchor signing key');
  if (tx.sequence !== '0') fail('sequence number is not 0');
  const now = e.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tb = tx.timeBounds;
  if (!tb) fail('no time bounds');
  const grace = 300;
  const min = Number(tb!.minTime);
  const max = Number(tb!.maxTime);
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min <= 0
    || max <= min || max - min > MAX_CHALLENGE_SECONDS) fail('invalid time bounds');
  if (min - grace > now || max + grace < now) fail('outside its time bounds');
  if (e.memo === undefined ? tx.memo.type !== 'none'
    : tx.memo.type !== 'id' || tx.memo.value !== e.memo || !StrKey.isValidEd25519PublicKey(e.clientAccount)) {
    fail('memo does not match the requested account');
  }
  const ops = tx.operations;
  if (ops.length === 0) fail('no operations');
  const first = ops[0]!;
  if (first.type !== 'manageData') fail('first operation is not manageData');
  const firstOp = first as Operation.ManageData;
  if (firstOp.source !== e.clientAccount) fail('first operation is not for this account');
  if (firstOp.name !== `${e.homeDomain} auth`) fail(`home domain is not ${e.homeDomain}`);
  const nonce = firstOp.value ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(firstOp.value) : '';
  if (!/^[A-Za-z0-9+/]{64}$/.test(nonce) || atob(nonce).length !== 48) fail('nonce must be Base64 for 48 bytes');
  let hasWebAuthDomain = false;
  for (const op of ops.slice(1)) {
    if (op.type !== 'manageData') fail('non-manageData operation');
    const md = op as Operation.ManageData;
    if (md.source !== e.serverKey) fail('extra operation not from the anchor');
    if (md.name === 'web_auth_domain') {
      if (hasWebAuthDomain || !md.value || new TextDecoder('utf-8', { ignoreBOM: true }).decode(md.value) !== e.webAuthDomain) {
        fail('web_auth_domain mismatch');
      }
      hasWebAuthDomain = true;
    }
  }
  if (!hasWebAuthDomain) fail('missing web_auth_domain');
  const server = Keypair.fromPublicKey(e.serverKey);
  const hash = tx.hash();
  const signed = tx.signatures.some((s) => {
    try {
      return server.verify(hash, s.signature.value);
    } catch {
      return false;
    }
  });
  if (!signed) fail('not signed by the anchor for this network');
  return tx;
}

/** Payload of a JWT, without checking its signature (the anchor checks it). */
export function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const part = jwt.split('.')[1];
  if (!part) throw new AnchorError('token is not a JWT');
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}

export interface Sep10Session {
  /** Bearer token. Do not log or store it. */
  jwt: string;
  /** `sub` claim: the authenticated account. */
  sub: string;
}

export async function sep10Login(
  config: AnchorConfig,
  keypair: Keypair,
  networkPassphrase: string,
  opts: AnchorOptions = {},
): Promise<Sep10Session> {
  const authEndpoint = endpoint(config.webAuthEndpoint, config.homeDomain, opts);
  const account = keypair.publicKey();
  const q = new URLSearchParams({ account, home_domain: config.homeDomain });
  const ch = await readJson(await anchorFetch(`${authEndpoint}?${q}`, { method: 'GET' }, opts), 'SEP-10 challenge');
  if (typeof ch.transaction !== 'string') throw new AnchorError('SEP-10 challenge: no transaction');
  if (typeof ch.network_passphrase === 'string' && ch.network_passphrase !== networkPassphrase) {
    throw new AnchorError('SEP-10 challenge is for another network');
  }
  const tx = verifyChallenge(ch.transaction, {
    serverKey: config.signingKey,
    clientAccount: account,
    homeDomain: config.homeDomain,
    webAuthDomain: new URL(authEndpoint).host,
    networkPassphrase,
  });
  tx.sign(keypair);
  const res = await anchorFetch(
    authEndpoint,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ transaction: tx.toXDR() }) },
    opts,
  );
  const body = await readJson(res, 'SEP-10 token');
  if (typeof body.token !== 'string') throw new AnchorError('SEP-10 token: no token');
  let sub: unknown;
  try { sub = decodeJwtPayload(body.token).sub; } catch { throw new AnchorError('SEP-10 token: invalid JWT'); }
  if (sub !== account) throw new AnchorError('SEP-10 token: subject does not match the account');
  return { jwt: body.token, sub };
}

export interface WithdrawRequest {
  assetCode: string;
  assetIssuer: string;
  account: string;
  amount: string;
}

export interface WithdrawalIntent extends WithdrawRequest {
  id: string;
  kind: 'withdrawal';
  maximum: bigint;
}

export interface WithdrawStart {
  id: string;
  /** Contains a bearer token. Do not log or store it. */
  interactiveUrl: string;
}

const bearer = (jwt: string) => ({ authorization: `Bearer ${jwt}` });

export async function startWithdraw(config: AnchorConfig, jwt: string, r: WithdrawRequest, opts: AnchorOptions = {}): Promise<WithdrawStart> {
  const base = endpoint(config.transferServerSep24, config.homeDomain, opts);
  const res = await anchorFetch(
    `${base}/transactions/withdraw/interactive`,
    {
      method: 'POST',
      headers: { ...bearer(jwt), 'content-type': 'application/json' },
      body: JSON.stringify({ asset_code: r.assetCode, asset_issuer: r.assetIssuer, account: r.account, amount: r.amount, lang: 'en' }),
    },
    opts,
  );
  const body = await readJson(res, 'SEP-24 withdraw');
  if (body.type !== 'interactive_customer_info_needed' || typeof body.id !== 'string' || !body.id.trim() || typeof body.url !== 'string') {
    throw new AnchorError('SEP-24 withdraw: unexpected response');
  }
  const interactiveUrl = anchorServiceUrl(body.url, config.homeDomain, opts.allowedDomains);
  return { id: body.id, interactiveUrl: interactiveUrl.href };
}

export type MemoType = 'id' | 'text' | 'hash';

export interface WithdrawStatus {
  id: string;
  kind: string;
  status: string;
  amountIn?: string;
  amountInAsset?: string;
  amountOut?: string;
  amountOutAsset?: string;
  amountFee?: string;
  withdrawAnchorAccount?: string;
  withdrawMemo?: string;
  withdrawMemoType?: MemoType;
  stellarTransactionId?: string;
  from?: string;
  message?: string;
}

/** Final SEP-24 states: polling stops here. */
export const FINAL_STATUSES: ReadonlySet<string> = new Set(['completed', 'refunded', 'expired', 'error', 'no_market', 'too_small', 'too_large']);

const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : undefined);

export function parseWithdrawStatus(body: Record<string, unknown>): WithdrawStatus {
  const t = body.transaction as Record<string, unknown> | undefined;
  if (!t || typeof t.id !== 'string' || typeof t.status !== 'string') throw new AnchorError('SEP-24 transaction: missing id or status');
  const memoType = str(t.withdraw_memo_type);
  if (memoType !== undefined && memoType !== 'id' && memoType !== 'text' && memoType !== 'hash') {
    throw new AnchorError('SEP-24 transaction: unknown memo type');
  }
  if (!/^[a-z][a-z_]{0,39}$/.test(t.status)) throw new AnchorError('SEP-24 transaction: invalid status');
  const out: WithdrawStatus = { id: t.id, kind: str(t.kind) ?? '', status: t.status };
  const set = <K extends keyof WithdrawStatus>(k: K, v: WithdrawStatus[K] | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  set('amountIn', str(t.amount_in));
  set('amountInAsset', str(t.amount_in_asset));
  set('amountOut', str(t.amount_out));
  set('amountOutAsset', str(t.amount_out_asset));
  set('amountFee', str(t.amount_fee));
  set('withdrawAnchorAccount', str(t.withdraw_anchor_account));
  set('withdrawMemo', str(t.withdraw_memo));
  set('withdrawMemoType', memoType as MemoType | undefined);
  set('stellarTransactionId', str(t.stellar_transaction_id));
  set('from', str(t.from));
  set('message', safeMessage(t.message));
  return out;
}

export async function getWithdraw(config: AnchorConfig, jwt: string, id: string, opts: AnchorOptions = {}): Promise<WithdrawStatus> {
  const q = new URLSearchParams({ id });
  const base = endpoint(config.transferServerSep24, config.homeDomain, opts);
  const res = await anchorFetch(`${base}/transaction?${q}`, { method: 'GET', headers: bearer(jwt) }, opts);
  return parseWithdrawStatus(await readJson(res, 'SEP-24 transaction'));
}

/** Memo as the anchor asked for it; `hash` memos arrive base64-encoded (32 bytes). */
export function anchorMemo(type: MemoType | undefined, value: string | undefined): Memo {
  if (!type && value === undefined) return Memo.none();
  if (!type || value === undefined) throw new AnchorError('Anchor memo requires a type and value');
  switch (type) {
    case 'id':
      if (!/^\d+$/.test(value)) throw new AnchorError('memo id must be digits');
      return Memo.id(value);
    case 'text':
      return Memo.text(value);
    case 'hash': {
      const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
      if (bytes.length !== 32) throw new AnchorError(`hash memo must be 32 bytes, got ${bytes.length}`);
      return Memo.hash(Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''));
    }
  }
}

export interface AnchorPaymentParams {
  /** The recipient's account as loaded from the network (current sequence). */
  source: Account;
  status: WithdrawStatus;
  intent: WithdrawalIntent;
  networkPassphrase: string;
  /** Inclusion fee per operation in stroops, paid by the source. */
  fee?: string;
  timeoutSeconds?: number;
}

export function verifyWithdrawalIdentity(s: WithdrawStatus, intent: WithdrawalIntent): void {
  if (s.id !== intent.id || s.kind !== intent.kind) throw new AnchorError('Anchor transaction does not match the withdrawal');
}

export function verifyWithdrawalPayment(s: WithdrawStatus, intent: WithdrawalIntent) {
  verifyWithdrawalIdentity(s, intent);
  if (s.status !== 'pending_user_transfer_start') throw new AnchorError('Anchor is not waiting for the payment');
  if (s.from !== intent.account) throw new AnchorError('Anchor payment account does not match the withdrawal');
  if (s.amountInAsset !== `stellar:${intent.assetCode}:${intent.assetIssuer}`) {
    throw new AnchorError('Anchor payment asset does not match the withdrawal');
  }
  if (!s.withdrawAnchorAccount || !StrKey.isValidEd25519PublicKey(s.withdrawAnchorAccount)) {
    throw new AnchorError('Anchor gave no G... withdraw account');
  }
  let amount: bigint;
  let requested: bigint;
  try {
    amount = toStroops(s.amountIn ?? '');
    requested = toStroops(intent.amount);
  } catch {
    throw new AnchorError('Anchor payment amount is invalid');
  }
  if (amount !== requested || amount <= 0n || amount > intent.maximum || amount > MAX_PAYMENT_STROOPS) {
    throw new AnchorError('Anchor payment amount does not match the withdrawal or exceeds its limit');
  }
  let memo: Memo;
  try { memo = anchorMemo(s.withdrawMemoType, s.withdrawMemo); } catch {
    throw new AnchorError('Anchor payment memo is invalid');
  }
  return { amount: fromStroops(amount), destination: s.withdrawAnchorAccount, memo };
}

/** Unsigned classic payment to the anchor, after verifying the withdrawal instructions. */
export function buildAnchorPayment(p: AnchorPaymentParams): Transaction {
  if (p.source.accountId() !== p.intent.account) throw new AnchorError('Payment source does not match the withdrawal');
  const { amount, destination, memo } = verifyWithdrawalPayment(p.status, p.intent);
  const asset = new Asset(p.intent.assetCode, p.intent.assetIssuer);
  return new TransactionBuilder(p.source, {
    fee: p.fee ?? '100',
    networkPassphrase: p.networkPassphrase,
    memo,
  })
    .setTimeout(p.timeoutSeconds ?? 120)
    .addOperation(Operation.payment({ destination, asset, amount }))
    .build();
}
