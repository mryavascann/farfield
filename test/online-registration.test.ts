import { Keypair, StrKey } from '@stellar/stellar-sdk/base';
import { describe, expect, it } from 'vitest';
import { addressCode } from '../src/core/address-code';
import { TESTNET, USDC } from '../src/core/network';
import { encodeRegistrationToken } from '../src/core/token';
import { signTrustAuthorization } from '../src/core/trust-auth';
import { readOnlineConfig } from '../src/recipient/config';
import { fetchLedgerReference, parseHorizonRoot, usableToken } from '../src/recipient/online-registration';

describe('online registration', () => {
  it('reads the latest ledger from the Horizon root', async () => {
    const body = { history_latest_ledger: 123, history_latest_ledger_closed_at: '2026-12-18T12:00:05Z' };
    expect(parseHorizonRoot(body)).toEqual({ ledger: 123, unixSeconds: Date.parse('2026-12-18T12:00:05Z') / 1000 });
    expect(() => parseHorizonRoot({})).toThrow();
    expect(() => parseHorizonRoot({ history_latest_ledger: 1.5, history_latest_ledger_closed_at: 'x' })).toThrow();
    const seen: string[] = [];
    const f = (async (url: string) => {
      seen.push(url);
      return new Response(JSON.stringify(body));
    }) as unknown as typeof fetch;
    expect((await fetchLedgerReference(TESTNET.horizonUrl, f)).ledger).toBe(123);
    expect(seen).toEqual([`${TESTNET.horizonUrl}/`]);
  });

  it('keeps a saved token only for the same recipient and USDC contract', async () => {
    const key = Keypair.random();
    const entry = await signTrustAuthorization({ recipient: key, nonce: 1n, usdcSac: USDC.sac, validUntilLedger: 9_000_000, networkPassphrase: TESTNET.networkPassphrase });
    const token = encodeRegistrationToken(entry, TESTNET.networkPassphrase);
    expect(usableToken(token, key.publicKey(), TESTNET.networkPassphrase, USDC.sac)).toEqual({ token, code: addressCode(key.publicKey()) });
    expect(usableToken(token, Keypair.random().publicKey(), TESTNET.networkPassphrase, USDC.sac)).toBeNull();
    expect(usableToken(token, key.publicKey(), TESTNET.networkPassphrase, StrKey.encodeContract(new Uint8Array(32)))).toBeNull();
    expect(usableToken(token, key.publicKey(), TESTNET.networkPassphrase, USDC.sac, 8_999_999)).not.toBeNull();
    expect(usableToken(token, key.publicKey(), TESTNET.networkPassphrase, USDC.sac, 9_000_000)).toBeNull();
    expect(usableToken(undefined, key.publicKey(), TESTNET.networkPassphrase, USDC.sac)).toBeNull();
    expect(usableToken('FF1.AAAA', key.publicKey(), TESTNET.networkPassphrase, USDC.sac)).toBeNull();
  });

  it('online settings carry the USDC contract, defaulting to testnet', () => {
    expect(readOnlineConfig({ served: 'hosted' }).usdcSac).toBe(USDC.sac);
    expect(() => readOnlineConfig({ usdcSac: 'nope' })).toThrow(/testnet/i);
    const other = StrKey.encodeContract(new Uint8Array(32).fill(3));
    expect(() => readOnlineConfig({ usdcSac: other })).toThrow(/testnet/i);
  });
});
