import { Account, Keypair, Networks, Operation, Transaction, TransactionBuilder } from '@stellar/stellar-sdk/base';
import { describe, expect, it } from 'vitest';
import { FINAL_STATUSES, type FetchLike } from '../src/core/anchor';
import { USDC } from '../src/core/network';
import { createAnchorCashOut, toPortStatus } from '../src/recipient/anchor-port';

const HOME = 'anchor.example';
const server = Keypair.random();
const client = Keypair.random();
const JWT = ['e30', Buffer.from(JSON.stringify({ sub: client.publicKey() })).toString('base64url'), 'sig'].join('.');

function challenge(): string {
  const now = Math.floor(Date.now() / 1000);
  const tx = new TransactionBuilder(new Account(server.publicKey(), '-1'), {
    fee: '100', networkPassphrase: Networks.TESTNET, timebounds: { minTime: now - 10, maxTime: now + 900 },
  })
    .addOperation(Operation.manageData({ name: `${HOME} auth`, value: 'x'.repeat(64), source: client.publicKey() }))
    .addOperation(Operation.manageData({ name: 'web_auth_domain', value: HOME, source: server.publicKey() }))
    .build();
  tx.sign(server);
  return tx.toXDR();
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeAnchor(statuses: Array<Record<string, unknown>>) {
  const calls: Array<{ url: string; auth?: string; body?: string }> = [];
  const f: FetchLike = async (url, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, auth: headers.authorization, body: typeof init?.body === 'string' ? init.body : undefined });
    const u = new URL(url);
    if (u.pathname === '/.well-known/stellar.toml') {
      return new Response(`WEB_AUTH_ENDPOINT = "https://${HOME}/auth"\nTRANSFER_SERVER_SEP0024 = "https://${HOME}/sep24"\nSIGNING_KEY = "${server.publicKey()}"\n`);
    }
    if (u.pathname === '/auth' && init?.method === 'GET') return json({ transaction: challenge(), network_passphrase: Networks.TESTNET });
    if (u.pathname === '/auth' && init?.method === 'POST') {
      const signed = new Transaction(JSON.parse(String(init.body)).transaction, Networks.TESTNET);
      const ok = signed.signatures.some((s) => client.verify(signed.hash(), s.signature.value));
      return ok ? json({ token: JWT }) : json({ error: 'bad signature' }, 400);
    }
    if (u.pathname === '/sep24/transactions/withdraw/interactive') {
      return json({ type: 'interactive_customer_info_needed', id: 'w1', url: 'https://anchor.example/ui?token=secret' });
    }
    if (u.pathname === '/sep24/transaction') return json({ transaction: statuses.shift() });
    return json({ error: 'not found' }, 404);
  };
  return { f, calls };
}

describe('anchor cash-out port', () => {
  it('logs in with the recipient key, starts a withdrawal and maps payment instructions', async () => {
    const anchor = fakeAnchor([
      { id: 'w1', kind: 'withdrawal', status: 'incomplete' },
      {
        id: 'w1', kind: 'withdrawal', from: client.publicKey(), amount_in_asset: `stellar:USDC:${USDC.issuer}`,
        status: 'pending_user_transfer_start', amount_in: '5', amount_out: '4.5',
        withdraw_anchor_account: server.publicKey(), withdraw_memo: 'MTIzNDU2Nzg5MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTI=', withdraw_memo_type: 'hash',
      },
      { id: 'w1', kind: 'withdrawal', status: 'completed', amount_out: '4.5', amount_out_asset: 'iso4217:EUR' },
    ]);
    const port = createAnchorCashOut({ homeDomain: HOME, networkPassphrase: Networks.TESTNET, asset: { code: USDC.code, issuer: USDC.issuer }, fetch: anchor.f });
    const started = await port.start({ secretKey: client.secret(), amount: '5' });
    expect(started).toEqual({ id: 'w1', interactiveUrl: 'https://anchor.example/ui?token=secret' });
    const withdraw = anchor.calls.find((c) => c.url.endsWith('/withdraw/interactive'))!;
    expect(withdraw.auth).toBe(`Bearer ${JWT}`);
    expect(JSON.parse(withdraw.body!)).toMatchObject({ asset_code: 'USDC', asset_issuer: USDC.issuer, account: client.publicKey(), amount: '5' });

    expect(await port.status('w1')).toEqual({ status: 'incomplete' });
    expect(await port.status('w1')).toEqual({
      status: 'pending_user_transfer_start', amountOut: '4.5',
      payment: { destination: server.publicKey(), amount: '5', memo: 'MTIzNDU2Nzg5MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTI=', memoType: 'hash' },
    });
    expect(await port.status('w1')).toEqual({ status: 'completed', amountOut: '4.5', amountOutAsset: 'iso4217:EUR' });
    await expect(port.status('w1')).rejects.toThrow('unknown withdrawal');
    expect(anchor.calls.filter((c) => c.url.endsWith('stellar.toml'))).toHaveLength(1);
  });

  it('refuses to poll a withdrawal it did not start', async () => {
    const port = createAnchorCashOut({ homeDomain: HOME, networkPassphrase: Networks.TESTNET, asset: USDC, fetch: fakeAnchor([]).f });
    await expect(port.status('nope')).rejects.toThrow();
  });

  it('leaves out the payment until the anchor waits for it', () => {
    expect(toPortStatus({ id: 'a', kind: 'withdrawal', status: 'pending_anchor', amountIn: '5', withdrawAnchorAccount: server.publicKey() })).toEqual({ status: 'pending_anchor' });
    expect(toPortStatus({ id: 'a', kind: 'withdrawal', status: 'pending_user_transfer_start', amountIn: '5' })).toEqual({ status: 'pending_user_transfer_start' });
  });
});

it.each([...FINAL_STATUSES])('forgets the JWT on terminal status %s', async (status) => {
  const port = createAnchorCashOut({
    homeDomain: HOME, networkPassphrase: Networks.TESTNET, asset: USDC,
    fetch: fakeAnchor([{ id: 'w1', kind: 'withdrawal', status }]).f,
  });
  await port.start({ secretKey: client.secret(), amount: '5' });
  await expect(port.status('w1')).resolves.toEqual({ status });
  await expect(port.status('w1')).rejects.toThrow('unknown withdrawal');
});

it('forgets the JWT on cancellation', async () => {
  const port = createAnchorCashOut({ homeDomain: HOME, networkPassphrase: Networks.TESTNET, asset: USDC, fetch: fakeAnchor([]).f });
  await port.start({ secretKey: client.secret(), amount: '5' });
  port.close?.('w1');
  await expect(port.status('w1')).rejects.toThrow('unknown withdrawal');
});

it('does not expose mismatched anchor payment instructions to the browser', async () => {
  const port = createAnchorCashOut({
    homeDomain: HOME, networkPassphrase: Networks.TESTNET, asset: USDC, maximum: 100_000_000n,
    fetch: fakeAnchor([{
      id: 'w1', kind: 'withdrawal', from: client.publicKey(), amount_in_asset: `stellar:USDC:${USDC.issuer}`,
      status: 'pending_user_transfer_start', amount_in: '11', withdraw_anchor_account: server.publicKey(),
    }]).f,
  });
  await port.start({ secretKey: client.secret(), amount: '1' });
  await expect(port.status('w1')).rejects.toThrow(/amount/);
  await expect(port.status('w1')).rejects.toThrow('unknown withdrawal');
});
