import { Account, Keypair, Memo, Networks, Operation, Transaction, TransactionBuilder } from '@stellar/stellar-sdk/base';
import { WebAuth } from '@stellar/stellar-sdk';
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
  type WithdrawalIntent,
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

function challenge(opts: { home?: string; passphrase?: string; signer?: Keypair; webAuth?: string; client?: string; infinite?: boolean; nonce?: string; memo?: Memo; omitDomain?: boolean; window?: number } = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const builder = new TransactionBuilder(new Account(server.publicKey(), '-1'), {
    fee: '100',
    networkPassphrase: opts.passphrase ?? PASS,
    timebounds: { minTime: now - 10, maxTime: opts.infinite ? 0 : now + (opts.window ?? 900) },
    memo: opts.memo,
  })
    .addOperation(
      Operation.manageData({ name: `${opts.home ?? HOME} auth`, value: opts.nonce ?? 'x'.repeat(64), source: opts.client ?? client.publicKey() }),
    )
  if (!opts.omitDomain) builder.addOperation(Operation.manageData({ name: 'web_auth_domain', value: opts.webAuth ?? HOME, source: server.publicKey() }));
  const tx = builder.build();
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

  it.each([
    ['infinite time bounds', { infinite: true }],
    ['invalid nonce', { nonce: '!'.repeat(64) }],
    ['text memo', { memo: Memo.text('unexpected') }],
  ] as const)('rejects %s just as the SDK does', (_label, input) => {
    const envelope = challenge(input);
    expect(() => WebAuth.readChallengeTx(envelope, server.publicKey(), PASS, HOME, HOME)).toThrow();
    expect(() => verifyChallenge(envelope, expectations)).toThrow(AnchorError);
  });

  it('requires the auth domain and bounds the challenge lifetime', () => {
    expect(() => verifyChallenge(challenge({ omitDomain: true }), expectations)).toThrow(/web_auth_domain/);
    expect(() => verifyChallenge(challenge({ window: 24 * 3600 }), expectations)).toThrow(/time bounds/);
    expect(() => verifyChallenge(challenge({ memo: Memo.id('17') }), expectations)).toThrow(/memo/);
    expect(verifyChallenge(challenge({ memo: Memo.id('17') }), { ...expectations, memo: '17' }).memo.value).toBe('17');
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
      return json({ type: 'interactive_customer_info_needed', id: 'tx-1', url: 'https://ui.anchor.example/?token=t' });
    };
    const r = await startWithdraw(config, 'jwt', { assetCode: 'USDC', assetIssuer: server.publicKey(), account: client.publicKey(), amount: '5' }, { fetch: f });
    expect(r).toEqual({ id: 'tx-1', interactiveUrl: 'https://ui.anchor.example/?token=t' });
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

  const intent: WithdrawalIntent = {
    id: 'tx-1', kind: 'withdrawal', account: client.publicKey(),
    assetCode: 'USDC', assetIssuer: server.publicKey(), amount: '5', maximum: 100_000_000n,
  };
  const status: WithdrawStatus = {
    id: 'tx-1',
    kind: 'withdrawal',
    status: 'pending_user_transfer_start',
    amountIn: '5', from: client.publicKey(), amountInAsset: `stellar:USDC:${server.publicKey()}`,
    withdrawAnchorAccount: server.publicKey(),
    withdrawMemo: '42',
    withdrawMemoType: 'id',
  };

  it('builds a classic payment of amount_in with the memo, from the recipient', () => {
    const tx = buildAnchorPayment({ source: new Account(client.publicKey(), '10'), status, intent, networkPassphrase: PASS });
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

  it.each([
    { id: 'another' }, { kind: 'deposit' }, { amountIn: '6' }, { from: server.publicKey() },
    { amountInAsset: 'stellar:native' }, { amountInAsset: undefined },
  ])('refuses mismatched payment details %j', (changes) => {
    expect(() => buildAnchorPayment({
      source: new Account(client.publicKey(), '1'), status: { ...status, ...changes },
      intent, networkPassphrase: PASS,
    })).toThrow(AnchorError);
  });

  it('enforces the configured ceiling and source before building a payment', () => {
    expect(() => buildAnchorPayment({
      source: new Account(client.publicKey(), '1'), status, intent: { ...intent, maximum: 40_000_000n }, networkPassphrase: PASS,
    })).toThrow(AnchorError);
    expect(() => buildAnchorPayment({
      source: new Account(server.publicKey(), '1'), status, intent, networkPassphrase: PASS,
    })).toThrow(AnchorError);
  });

  it('refuses to pay when the anchor is not waiting for it', () => {
    expect(() =>
      buildAnchorPayment({ source: new Account(client.publicKey(), '1'), status: { ...status, status: 'incomplete' }, intent, networkPassphrase: PASS }),
    ).toThrow(/not waiting/);
  });
});

describe('anchor service URLs and errors', () => {
  const toml = (url: string) => new Response(
    `WEB_AUTH_ENDPOINT="https://${HOME}/auth"
TRANSFER_SERVER_SEP0024="${url}"
SIGNING_KEY="${server.publicKey()}"`,
  );
  it.each(['http://anchor.example/sep24', 'https://unlisted.example/sep24'])('rejects service %s', async (url) => {
    await expect(fetchAnchorConfig(HOME, { fetch: async () => toml(url) })).rejects.toBeInstanceOf(AnchorError);
  });
  it('allows subdomains and explicitly trusted service domains', async () => {
    for (const host of ['api.anchor.example', 'api.trusted.example']) {
      const url = `https://${host}/sep24`;
      await expect(fetchAnchorConfig(HOME, { allowedDomains: ['trusted.example'], fetch: async () => toml(url) }))
        .resolves.toMatchObject({ transferServerSep24: url });
    }
  });
  it('rejects credential redirects and redacts token-like server errors', async () => {
    const secret = 'eyJ' + 'A'.repeat(30) + '.' + 'B'.repeat(30) + '.' + 'C'.repeat(30);
    await expect(getWithdraw(config, 'jwt', 'w1', { fetch: async (_url, init) => {
      expect(init?.redirect).toBe('error');
      return json({ error: `invalid token ${secret} ${'more '.repeat(80)}` }, 400);
    } })).rejects.toThrow(/^SEP-24 transaction: HTTP 400 invalid token \[redacted\].{0,180}$/);
  });
});
