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

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AnchorOptions {
  fetch?: FetchLike;
  /** Per-request timeout. */
  timeoutMs?: number;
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

async function anchorFetch(url: string, init: RequestInit, opts: AnchorOptions = {}): Promise<Response> {
  const f = opts.fetch ?? ((u: string, i?: RequestInit) => globalThis.fetch(u, i));
  let res: Response;
  try {
    res = await f(url, { ...init, signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS) });
  } catch (e) {
    const what = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    throw new AnchorUnreachableError(`${new URL(url).host} unreachable (${what})`);
  }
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
    const err = (body as { error?: unknown })?.error;
    throw new AnchorError(`${what}: HTTP ${res.status}${err ? ` ${String(err)}` : ''}`, res.status);
  }
  if (typeof body !== 'object' || body === null) throw new AnchorError(`${what}: expected a JSON object`, res.status);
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
  const res = await anchorFetch(`https://${homeDomain}/.well-known/stellar.toml`, { method: 'GET' }, opts);
  if (!res.ok) throw new AnchorError(`stellar.toml: HTTP ${res.status}`, res.status);
  const toml = parseStellarToml(await res.text());
  const webAuthEndpoint = toml.WEB_AUTH_ENDPOINT;
  const transferServerSep24 = toml.TRANSFER_SERVER_SEP0024;
  const signingKey = toml.SIGNING_KEY;
  if (!webAuthEndpoint || !transferServerSep24 || !signingKey) {
    throw new AnchorError('stellar.toml lacks WEB_AUTH_ENDPOINT, TRANSFER_SERVER_SEP0024 or SIGNING_KEY');
  }
  if (!StrKey.isValidEd25519PublicKey(signingKey)) throw new AnchorError('stellar.toml SIGNING_KEY is not a G... key');
  return { homeDomain, webAuthEndpoint: trimSlash(webAuthEndpoint), transferServerSep24: trimSlash(transferServerSep24), signingKey };
}

const trimSlash = (u: string) => u.replace(/\/+$/, '');

export interface ChallengeExpectations {
  serverKey: string;
  clientAccount: string;
  homeDomain: string;
  /** Host of WEB_AUTH_ENDPOINT. */
  webAuthDomain: string;
  networkPassphrase: string;
  /** Unix seconds; defaults to the local clock. */
  nowSeconds?: number;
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
  if (Number(tb!.minTime) - grace > now || (Number(tb!.maxTime) !== 0 && Number(tb!.maxTime) + grace < now)) fail('outside its time bounds');
  const ops = tx.operations;
  if (ops.length === 0) fail('no operations');
  const first = ops[0]!;
  if (first.type !== 'manageData') fail('first operation is not manageData');
  const firstOp = first as Operation.ManageData;
  if (firstOp.source !== e.clientAccount) fail('first operation is not for this account');
  if (firstOp.name !== `${e.homeDomain} auth`) fail(`home domain is not ${e.homeDomain}`);
  if (!firstOp.value || firstOp.value.length !== 64) fail('nonce value must be 64 bytes');
  for (const op of ops.slice(1)) {
    if (op.type !== 'manageData') fail('non-manageData operation');
    const md = op as Operation.ManageData;
    if (md.source !== e.serverKey) fail('extra operation not from the anchor');
    if (md.name === 'web_auth_domain' && (md.value ? new TextDecoder().decode(md.value) : '') !== e.webAuthDomain) {
      fail('web_auth_domain mismatch');
    }
  }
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
  const account = keypair.publicKey();
  const q = new URLSearchParams({ account, home_domain: config.homeDomain });
  const ch = await readJson(await anchorFetch(`${config.webAuthEndpoint}?${q}`, { method: 'GET' }, opts), 'SEP-10 challenge');
  if (typeof ch.transaction !== 'string') throw new AnchorError('SEP-10 challenge: no transaction');
  if (typeof ch.network_passphrase === 'string' && ch.network_passphrase !== networkPassphrase) {
    throw new AnchorError('SEP-10 challenge is for another network');
  }
  const tx = verifyChallenge(ch.transaction, {
    serverKey: config.signingKey,
    clientAccount: account,
    homeDomain: config.homeDomain,
    webAuthDomain: new URL(config.webAuthEndpoint).host,
    networkPassphrase,
  });
  tx.sign(keypair);
  const res = await anchorFetch(
    config.webAuthEndpoint,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ transaction: tx.toXDR() }) },
    opts,
  );
  const body = await readJson(res, 'SEP-10 token');
  if (typeof body.token !== 'string') throw new AnchorError('SEP-10 token: no token');
  const sub = decodeJwtPayload(body.token).sub;
  if (typeof sub !== 'string') throw new AnchorError('SEP-10 token: no sub claim');
  return { jwt: body.token, sub };
}

export interface WithdrawRequest {
  assetCode: string;
  assetIssuer: string;
  account: string;
  amount: string;
}

export interface WithdrawStart {
  id: string;
  /** Contains a bearer token. Do not log or store it. */
  interactiveUrl: string;
}

const bearer = (jwt: string) => ({ authorization: `Bearer ${jwt}` });

export async function startWithdraw(config: AnchorConfig, jwt: string, r: WithdrawRequest, opts: AnchorOptions = {}): Promise<WithdrawStart> {
  const res = await anchorFetch(
    `${config.transferServerSep24}/transactions/withdraw/interactive`,
    {
      method: 'POST',
      headers: { ...bearer(jwt), 'content-type': 'application/json' },
      body: JSON.stringify({ asset_code: r.assetCode, asset_issuer: r.assetIssuer, account: r.account, amount: r.amount, lang: 'en' }),
    },
    opts,
  );
  const body = await readJson(res, 'SEP-24 withdraw');
  if (body.type !== 'interactive_customer_info_needed' || typeof body.id !== 'string' || typeof body.url !== 'string') {
    throw new AnchorError(`SEP-24 withdraw: unexpected answer type ${String(body.type)}`);
  }
  return { id: body.id, interactiveUrl: body.url };
}

export type MemoType = 'id' | 'text' | 'hash';

export interface WithdrawStatus {
  id: string;
  kind: string;
  status: string;
  amountIn?: string;
  amountOut?: string;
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
    throw new AnchorError(`SEP-24 transaction: unknown memo type ${memoType}`);
  }
  const out: WithdrawStatus = { id: t.id, kind: String(t.kind ?? 'withdrawal'), status: t.status };
  const set = <K extends keyof WithdrawStatus>(k: K, v: WithdrawStatus[K] | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  set('amountIn', str(t.amount_in));
  set('amountOut', str(t.amount_out));
  set('amountFee', str(t.amount_fee));
  set('withdrawAnchorAccount', str(t.withdraw_anchor_account));
  set('withdrawMemo', str(t.withdraw_memo));
  set('withdrawMemoType', memoType as MemoType | undefined);
  set('stellarTransactionId', str(t.stellar_transaction_id));
  set('from', str(t.from));
  set('message', str(t.message));
  return out;
}

export async function getWithdraw(config: AnchorConfig, jwt: string, id: string, opts: AnchorOptions = {}): Promise<WithdrawStatus> {
  const q = new URLSearchParams({ id });
  const res = await anchorFetch(`${config.transferServerSep24}/transaction?${q}`, { method: 'GET', headers: bearer(jwt) }, opts);
  return parseWithdrawStatus(await readJson(res, 'SEP-24 transaction'));
}

/** Memo as the anchor asked for it; `hash` memos arrive base64-encoded (32 bytes). */
export function anchorMemo(type: MemoType | undefined, value: string | undefined): Memo {
  if (!type || value === undefined) return Memo.none();
  switch (type) {
    case 'id':
      if (!/^\d+$/.test(value)) throw new AnchorError(`memo id must be digits: ${value}`);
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
  asset: { code: string; issuer: string };
  networkPassphrase: string;
  /** Inclusion fee per operation in stroops, paid by the source. */
  fee?: string;
  timeoutSeconds?: number;
}

/** Unsigned classic payment of `amount_in` to the anchor's account with its memo. */
export function buildAnchorPayment(p: AnchorPaymentParams): Transaction {
  const s = p.status;
  if (s.status !== 'pending_user_transfer_start') throw new AnchorError(`anchor is not waiting for the payment (status ${s.status})`);
  if (!s.withdrawAnchorAccount || !StrKey.isValidEd25519PublicKey(s.withdrawAnchorAccount)) {
    throw new AnchorError('anchor gave no G... withdraw account');
  }
  if (!s.amountIn) throw new AnchorError('anchor gave no amount_in');
  return new TransactionBuilder(p.source, {
    fee: p.fee ?? '100',
    networkPassphrase: p.networkPassphrase,
    memo: anchorMemo(s.withdrawMemoType, s.withdrawMemo),
  })
    .setTimeout(p.timeoutSeconds ?? 120)
    .addOperation(Operation.payment({ destination: s.withdrawAnchorAccount, asset: new Asset(p.asset.code, p.asset.issuer), amount: s.amountIn }))
    .build();
}
