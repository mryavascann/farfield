import { Account, Keypair, Memo, Networks, Operation, Transaction, TransactionBuilder } from '@stellar/stellar-sdk/base';
import { describe, expect, it } from 'vitest';
import {
  AnchorError,
  AnchorUnreachableError,
  anchorMemo,
  buildAnchorPayment,
  decodeJwtPayload,
  fetchAnchorConfig,
  getWithdraw,
  parseStellarToml,
  sep10Login,
  startWithdraw,
  verifyChallenge,
  type AnchorConfig,
  type FetchLike,
  type WithdrawStatus,
} from '../src/core/anchor';

const PASS = Networks.TESTNET;
const HOME = 'anchor.example';
const server = Keypair.random();
const client = Keypair.random();
const config: AnchorConfig = {
  homeDomain: HOME,
  webAuthEndpoint: `https://${HOME}/auth`,
  transferServerSep24: `https://${HOME}/sep24`,
  signingKey: server.publicKey(),
};

function challenge(opts: { home?: string; passphrase?: string; signer?: Keypair; webAuth?: string; client?: string } = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const tx = new TransactionBuilder(new Account(server.publicKey(), '-1'), {
    fee: '100',
    networkPassphrase: opts.passphrase ?? PASS,
    timebounds: { minTime: now - 10, maxTime: now + 900 },
  })
    .addOperation(
      Operation.manageData({ name: `${opts.home ?? HOME} auth`, value: 'x'.repeat(64), source: opts.client ?? client.publicKey() }),
    )
    .addOperation(Operation.manageData({ name: 'web_auth_domain', value: opts.webAuth ?? HOME, source: server.publicKey() }))
    .build();
  tx.sign(opts.signer ?? server);
  return tx.toXDR();
}

const jwtFor = (sub: string) =>
  ['e30', Buffer.from(JSON.stringify({ sub, iss: `https://${HOME}/auth` })).toString('base64url'), 'sig'].join('.');

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const expectations = { serverKey: server.publicKey(), clientAccount: client.publicKey(), homeDomain: HOME, webAuthDomain: HOME, networkPassphrase: PASS };

describe('stellar.toml', () => {
  it('reads top-level string keys and stops at the first table', () => {
    const t = parseStellarToml(
      [
        'NETWORK_PASSPHRASE="Test SDF Network ; September 2015"',
        'WEB_AUTH_ENDPOINT = "https://a.example/auth" # comment',
        'SIGNING_KEY="GABC"',
        '[[CURRENCIES]]',
        'code="USDC"',
      ].join('\n'),
    );
    expect(t).toEqual({ NETWORK_PASSPHRASE: 'Test SDF Network ; September 2015', WEB_AUTH_ENDPOINT: 'https://a.example/auth', SIGNING_KEY: 'GABC' });
  });

  it('builds the config from the toml', async () => {
    const f: FetchLike = async (url) => {
      expect(url).toBe(`https://${HOME}/.well-known/stellar.toml`);
      return new Response(
        `WEB_AUTH_ENDPOINT="https://${HOME}/auth"\nTRANSFER_SERVER_SEP0024="https://${HOME}/sep24/"\nSIGNING_KEY="${server.publicKey()}"\n`,
      );
    };
    expect(await fetchAnchorConfig(HOME, { fetch: f })).toEqual(config);
  });

  it('rejects a toml without SEP-24', async () => {
    const f: FetchLike = async () => new Response(`SIGNING_KEY="${server.publicKey()}"\n`);
    await expect(fetchAnchorConfig(HOME, { fetch: f })).rejects.toBeInstanceOf(AnchorError);
  });
});

describe('reachability', () => {
  it('a network error is AnchorUnreachableError', async () => {
    const f: FetchLike = async () => {
      throw new TypeError('fetch failed');
    };
    await expect(fetchAnchorConfig('invalid.example', { fetch: f })).rejects.toBeInstanceOf(AnchorUnreachableError);
  });

  it('a 5xx is AnchorUnreachableError, a 4xx is AnchorError', async () => {
    await expect(fetchAnchorConfig(HOME, { fetch: async () => new Response('', { status: 503 }) })).rejects.toBeInstanceOf(
      AnchorUnreachableError,
    );
    await expect(getWithdraw(config, 'jwt', 'id', { fetch: async () => json({ error: 'no' }, 403) })).rejects.toBeInstanceOf(AnchorError);
  });

  it('a timeout is AnchorUnreachableError', async () => {
    const f: FetchLike = (_u, init) =>
      new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError'))));
    await expect(fetchAnchorConfig(HOME, { fetch: f, timeoutMs: 20 })).rejects.toBeInstanceOf(AnchorUnreachableError);
  });
});

describe('SEP-10 challenge', () => {
  it('accepts a well-formed challenge', () => {
    expect(verifyChallenge(challenge(), expectations)).toBeInstanceOf(Transaction);
  });

  it('rejects another server key, home domain, client, web auth domain and network', () => {
    expect(() => verifyChallenge(challenge({ signer: Keypair.random() }), expectations)).toThrow(/not signed by the anchor/);
    expect(() => verifyChallenge(challenge({ home: 'evil.example' }), expectations)).toThrow(/home domain/);
    expect(() => verifyChallenge(challenge({ client: Keypair.random().publicKey() }), expectations)).toThrow(/not for this account/);
    expect(() => verifyChallenge(challenge({ webAuth: 'evil.example' }), expectations)).toThrow(/web_auth_domain/);
    expect(() => verifyChallenge(challenge({ passphrase: Networks.PUBLIC }), expectations)).toThrow(/not signed by the anchor/);
    expect(() => verifyChallenge(challenge(), { ...expectations, serverKey: Keypair.random().publicKey() })).toThrow(/source/);
  });

  it('logs in: signs the challenge with the client key and returns the JWT subject', async () => {
    let posted: Transaction | undefined;
    const f: FetchLike = async (url, init) => {
      if (init?.method === 'GET') {
        expect(url).toContain(`account=${client.publicKey()}`);
        expect(url).toContain(`home_domain=${HOME}`);
        return json({ transaction: challenge(), network_passphrase: PASS });
      }
      posted = new Transaction(JSON.parse(String(init?.body)).transaction, PASS);
      return json({ token: jwtFor(client.publicKey()) });
    };
    const s = await sep10Login(config, client, PASS, { fetch: f });
    expect(s.sub).toBe(client.publicKey());
    expect(posted!.signatures.some((sig) => client.verify(posted!.hash(), sig.signature.value))).toBe(true);
  });

  it('decodes a JWT payload', () => {
    expect(decodeJwtPayload(jwtFor('GXYZ')).sub).toBe('GXYZ');
  });
});

describe('SEP-24 withdraw', () => {
  it('starts an interactive withdrawal', async () => {
    const f: FetchLike = async (url, init) => {
      expect(url).toBe(`https://${HOME}/sep24/transactions/withdraw/interactive`);
      expect((init?.headers as Record<string, string>).authorization).toBe('Bearer jwt');
      expect(JSON.parse(String(init?.body))).toMatchObject({ asset_code: 'USDC', account: client.publicKey(), amount: '5' });
      return json({ type: 'interactive_customer_info_needed', id: 'tx-1', url: 'https://ui.example/?token=t' });
    };
    const r = await startWithdraw(config, 'jwt', { assetCode: 'USDC', assetIssuer: server.publicKey(), account: client.publicKey(), amount: '5' }, { fetch: f });
    expect(r).toEqual({ id: 'tx-1', interactiveUrl: 'https://ui.example/?token=t' });
  });

  it('parses the payment instructions', async () => {
    const f: FetchLike = async (url) => {
      expect(url).toBe(`https://${HOME}/sep24/transaction?id=tx-1`);
      return json({
        transaction: {
          id: 'tx-1',
          kind: 'withdrawal',
          status: 'pending_user_transfer_start',
          amount_in: '5',
          amount_out: '4.5',
          amount_fee: '0.5',
          withdraw_anchor_account: server.publicKey(),
          withdraw_memo: '123',
          withdraw_memo_type: 'id',
        },
      });
    };
    expect(await getWithdraw(config, 'jwt', 'tx-1', { fetch: f })).toEqual({
      id: 'tx-1',
      kind: 'withdrawal',
      status: 'pending_user_transfer_start',
      amountIn: '5',
      amountOut: '4.5',
      amountFee: '0.5',
      withdrawAnchorAccount: server.publicKey(),
      withdrawMemo: '123',
      withdrawMemoType: 'id',
    });
  });

  it('rejects an unknown memo type', async () => {
    const f: FetchLike = async () => json({ transaction: { id: 'x', status: 'pending_user_transfer_start', withdraw_memo_type: 'weird' } });
    await expect(getWithdraw(config, 'jwt', 'x', { fetch: f })).rejects.toThrow(/memo type/);
  });
});

describe('memo and payment', () => {
  it('maps the three memo types', () => {
    expect(anchorMemo('id', '5809437140022224588').value).toBe('5809437140022224588');
    expect(anchorMemo('text', 'hello').type).toBe('text');
    const raw = new Uint8Array(32).map((_, i) => i);
    const m = anchorMemo('hash', Buffer.from(raw).toString('base64'));
    expect(m.type).toBe('hash');
    expect(Buffer.from(m.value as Buffer)).toEqual(Buffer.from(raw));
    expect(anchorMemo(undefined, undefined).type).toBe('none');
    expect(() => anchorMemo('hash', Buffer.from('short').toString('base64'))).toThrow(/32 bytes/);
    expect(() => anchorMemo('id', 'abc')).toThrow(/digits/);
  });

  const status: WithdrawStatus = {
    id: 'tx-1',
    kind: 'withdrawal',
    status: 'pending_user_transfer_start',
    amountIn: '5',
    withdrawAnchorAccount: server.publicKey(),
    withdrawMemo: '42',
    withdrawMemoType: 'id',
  };
  const usdc = { code: 'USDC', issuer: server.publicKey() };

  it('builds a classic payment of amount_in with the memo, from the recipient', () => {
    const tx = buildAnchorPayment({ source: new Account(client.publicKey(), '10'), status, asset: usdc, networkPassphrase: PASS });
    expect(tx.source).toBe(client.publicKey());
    expect(tx.fee).toBe('100');
    expect(tx.memo.type).toBe(Memo.id('42').type);
    expect(tx.memo.value).toBe('42');
    expect(tx.operations).toHaveLength(1);
    const op = tx.operations[0] as Operation.Payment;
    expect(op.type).toBe('payment');
    expect(op.destination).toBe(server.publicKey());
    expect(op.amount).toBe('5.0000000');
    expect(op.asset.getCode()).toBe('USDC');
  });

  it('refuses to pay when the anchor is not waiting for it', () => {
    expect(() =>
      buildAnchorPayment({ source: new Account(client.publicKey(), '1'), status: { ...status, status: 'incomplete' }, asset: usdc, networkPassphrase: PASS }),
    ).toThrow(/not waiting/);
  });
});
