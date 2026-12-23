import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request, type Server } from 'node:http';
import { join } from 'node:path';
import { Keypair, StrKey } from '@stellar/stellar-sdk/base';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contentSecurityPolicy, createKioskServer, kioskRecipientUrls, type KioskOptions } from '../server/kiosk-server';
import { addressCode } from '../src/core/address-code';
import { TESTNET, USDC, testnetConnectSources } from '../src/core/network';
import { encodeRegistrationToken } from '../src/core/token';
import { signTrustAuthorization } from '../src/core/trust-auth';
import { readPanelConfig, testnetPanelConfig } from '../src/org/config';

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/** The panel may hold a page of its own origin, and only the recipient page may be held. */
const PANEL_CSP = (policy: string) => policy.replace("base-uri 'none'", "frame-src 'self'; base-uri 'none'");
const PHONE_CSP = (policy: string) => policy.replace("frame-ancestors 'none'", "frame-ancestors 'self'");
const HTML = '<!doctype html><title>Recipient</title><script type="application/json" id="farfield-config">null</script>';
const REFERENCE = { ledger: 1_000_000, unixSeconds: 1_700_000_000 };
const EXPIRY = 2_555_200;
const offline = async () => { throw new Error('Offline'); };
const interfaces = {
  ethernet: [
    { address: '172.16.0.3', family: 'IPv4', internal: false },
    { address: 'fe80::2', family: 'IPv6', internal: false },
  ],
  loopback: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
  wifi: [
    { address: '10.1.2.3', family: 'IPv4', internal: false },
    { address: '192.168.2.4', family: 'IPv4', internal: false },
  ],
  duplicate: [{ address: '192.168.2.4', family: 'IPv4', internal: false }],
} as const;

describe('recipient page addresses', () => {
  it('uses external IPv4 addresses, preferring 10.* and 192.168.* in discovery order', () => {
    expect(kioskRecipientUrls(8080, interfaces)).toEqual([
      'http://10.1.2.3:8080/', 'http://192.168.2.4:8080/', 'http://172.16.0.3:8080/',
    ]);
    expect(kioskRecipientUrls(8080, { loopback: interfaces.loopback, unused: undefined })).toEqual([]);
  });

  it('keeps URLs out of hosted config and reads older config without the list', () => {
    const hosted = testnetPanelConfig('hosted', 'a'.repeat(64), 'recipient.html');
    expect(hosted.recipientUrls).toEqual([]);
    expect(readPanelConfig(JSON.stringify({ ...hosted, recipientUrls: ['http://10.1.2.3:8080/'] })))
      .toMatchObject({ recipientUrls: [], recipientUrl: 'recipient.html' });
    const kiosk = testnetPanelConfig('kiosk', 'a'.repeat(64));
    expect(readPanelConfig(JSON.stringify({ ...kiosk, recipientUrls: undefined })).recipientUrls).toEqual([]);
    const url = 'http://10.1.2.3:8080/';
    expect(readPanelConfig(JSON.stringify({ ...kiosk, recipientUrls: [url, '/', 42] })).recipientUrls).toEqual([url]);
  });
});

async function tokenFor(recipient: Keypair, nonce = 1n, usdcSac: string = USDC.sac) {
  const entry = await signTrustAuthorization({
    recipient, nonce, usdcSac, validUntilLedger: EXPIRY, networkPassphrase: TESTNET.networkPassphrase,
  });
  return encodeRegistrationToken(entry, TESTNET.networkPassphrase);
}

describe('kiosk server', () => {
  let stateDir: string;
  const servers: Server[] = [];

  beforeEach(async () => {
    stateDir = await mkdtemp(join(process.cwd(), 'test', '.farfield-kiosk-'));
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    })));
    await rm(stateDir, { recursive: true, force: true });
  });

  function setup(overrides: Partial<KioskOptions> = {}) {
    return createKioskServer({
      html: HTML, stateDir, fetchLatestLedger: async () => REFERENCE,
      networkPassphrase: TESTNET.networkPassphrase, usdcSac: USDC.sac, programName: 'Aid Program',
      ...overrides,
    });
  }

  async function start(overrides: Partial<KioskOptions> = {}) {
    const server = setup(overrides);
    await server.ready;
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    servers.push(server);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP address');
    return `http://127.0.0.1:${address.port}`;
  }

  function post(base: string, token: string) {
    return fetch(`${base}/api/registrations`, { method: 'POST', body: JSON.stringify({ token }) });
  }

  it('serves HTML with safe embedded configuration and all required response headers', async () => {
    const programName = 'Aid </script> "&" $&';
    const onlineUrl = 'https://example.invalid/aid';
    const latest = vi.fn(async () => REFERENCE);
    const base = await start({ programName, onlineUrl, fetchLatestLedger: latest });
    const response = await fetch(`${base}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toBe(PHONE_CSP(CSP));
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    const html = await response.text();
    const config = html.match(/<script type="application\/json" id="farfield-config">(.*?)<\/script>/)?.[1];
    expect(JSON.parse(config!)).toEqual({
      networkPassphrase: TESTNET.networkPassphrase, usdcSac: USDC.sac,
      referenceLedger: REFERENCE.ledger, referenceUnixSeconds: REFERENCE.unixSeconds,
      programName, onlineUrl, served: 'kiosk',
    });
    expect(html).not.toContain('Aid </script>');
    expect(latest).toHaveBeenCalledTimes(1);
    expect(JSON.parse(await readFile(join(stateDir, 'ledger-ref.json'), 'utf8'))).toEqual(REFERENCE);
  });

  it('requires a local management Host with the listening port and denies framing of everything but the recipient page', async () => {
    const base = await start({ orgHtml: HTML, wasm: new Uint8Array([0]) });
    const port = new URL(base).port;
    const get = (path: string, host: string) => new Promise<{ status?: number; frame: unknown; csp: unknown }>((resolve, reject) => {
      request(base + path, { headers: { host } }, (res) => {
        res.resume();
        resolve({ status: res.statusCode, frame: res.headers['x-frame-options'], csp: res.headers['content-security-policy'] });
      }).on('error', reject).end();
    });
    for (const path of ['/org', '/api/registrations', '/disburser.wasm']) {
      for (const host of ['localhost', '127.0.0.1', '[::1]']) {
        expect(await get(path, `${host}:${port}`)).toEqual({ status: 200, frame: 'DENY', csp: path === '/org' ? PANEL_CSP(CSP) : CSP });
      }
      for (const host of [`unlisted.example:${port}`, 'localhost:1']) {
        expect(await get(path, host)).toEqual({ status: 403, frame: 'DENY', csp: CSP });
      }
    }
    expect(await get('/missing', 'anything')).toEqual({ status: 404, frame: 'DENY', csp: CSP });
    // The practice phone in the panel is the recipient page of this machine itself.
    for (const path of ['/', '/?practice']) {
      expect(await get(path, `localhost:${port}`)).toEqual({ status: 200, frame: 'SAMEORIGIN', csp: PHONE_CSP(CSP) });
    }
  });

  it('limits inbox capacity, expires old records and reads changes since a timestamp', async () => {
    let now = Date.parse('2026-01-01T00:00:00Z');
    const base = await start({ inboxCapacity: 2, maxRegistrationAgeMs: 60_000, now: () => now });
    const a = Keypair.random();
    const b = Keypair.random();
    const c = Keypair.random();
    expect((await post(base, await tokenFor(a))).status).toBe(200);
    const since = new Date(now).toISOString();
    now += 1000;
    expect((await post(base, await tokenFor(b))).status).toBe(200);
    const full = await post(base, await tokenFor(c));
    expect(full.status).toBe(507);
    expect(await full.json()).toEqual({ error: 'INBOX_FULL' });
    const read = (query = '') => fetch(`${base}/api/registrations${query}`);
    expect(await (await read(`?since=${encodeURIComponent(since)}`)).json()).toMatchObject([{ recipient: b.publicKey() }]);
    expect((await read('?since=invalid')).status).toBe(400);
    now += 60_000;
    expect(await (await read()).json()).toEqual([]);
    expect((await post(base, await tokenFor(c))).status).toBe(200);
  });

  it('limits registration requests per source and resets the window', async () => {
    let now = Date.parse('2026-01-01T00:00:00Z');
    let source = '192.168.2.4';
    const base = await start({ registrationsPerMinute: 1, now: () => now, getRemoteAddress: () => source });
    const token = await tokenFor(Keypair.random());
    expect((await post(base, token)).status).toBe(200);
    const limited = await post(base, token);
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: 'REGISTRATION_RATE_LIMIT' });
    source = '192.168.2.5';
    expect((await post(base, token)).status).toBe(200);
    now += 60_000;
    expect((await post(base, token)).status).toBe(200);
  });

  it('accepts valid tokens and replaces the same recipient on disk and over loopback', async () => {
    const base = await start();
    const key = Keypair.random();
    const recipient = key.publicKey();
    const code = addressCode(recipient);
    const token = await tokenFor(key, 2n);
    const first = await post(base, await tokenFor(key));
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true, addressCode: code });
    expect((await post(base, token)).status).toBe(200);

    const response = await fetch(`${base}/api/registrations`);
    expect(response.status).toBe(200);
    const records = await response.json();
    expect(records).toEqual([{
      token, recipient, addressCode: code, validUntilLedger: EXPIRY, receivedAt: expect.any(String),
    }]);
    expect(JSON.parse(await readFile(join(stateDir, 'inbox.json'), 'utf8'))).toEqual(records);

    const restarted = await start({ fetchLatestLedger: offline });
    expect(await (await fetch(`${restarted}/api/registrations`)).json()).toEqual(records);
  });

  it('preserves different recipients submitted concurrently', async () => {
    const base = await start();
    const tokens = await Promise.all([tokenFor(Keypair.random()), tokenFor(Keypair.random())]);
    const responses = await Promise.all(tokens.map((token) => post(base, token)));
    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    const records = JSON.parse(await readFile(join(stateDir, 'inbox.json'), 'utf8')) as { token: string }[];
    expect(records.map(({ token }) => token).sort()).toEqual(tokens.sort());
  });

  it('returns token errors, rejects a different SAC and handles malformed JSON', async () => {
    const base = await start();
    const bad = await post(base, 'FF1.!');
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'BAD_ENCODING' });
    const wrongAsset = await post(base, await tokenFor(Keypair.random(), 1n, StrKey.encodeContract(new Uint8Array(32))));
    expect(wrongAsset.status).toBe(400);
    expect(await wrongAsset.json()).toEqual({ error: 'WRONG_CONTRACT' });
    const malformed = await fetch(`${base}/api/registrations`, { method: 'POST', body: '{' });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: 'INVALID_JSON' });
  });

  it('limits the body to 2 KiB even without a Content-Length header', async () => {
    const base = await start();
    const token = await tokenFor(Keypair.random());
    const body = JSON.stringify({ token }).padEnd(2048);
    const atLimit = await fetch(`${base}/api/registrations`, { method: 'POST', body });
    expect(atLimit.status).toBe(200);
    const tooLarge = await fetch(`${base}/api/registrations`, { method: 'POST', body: body + ' ' });
    expect(tooLarge.status).toBe(413);
    const chunkedStatus = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${base}/api/registrations`, { method: 'POST' }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.write(body);
      req.end(' ');
    });
    expect(chunkedStatus).toBe(413);
  });

  it('refuses remote readers even with a forged forwarded address and serves health and 404', async () => {
    const base = await start({ getRemoteAddress: () => '192.168.1.40' });
    const response = await fetch(`${base}/api/registrations`, { headers: { 'x-forwarded-for': '127.0.0.1' } });
    expect(response.status).toBe(403);
    expect(response.headers.get('content-security-policy')).toBe(CSP);
    expect(await (await fetch(`${base}/healthz`)).json()).toEqual({ ok: true });
    expect((await fetch(`${base}/../inbox.json`)).status).toBe(404);
  });

  describe('organisation panel and online face', () => {
    const ORG = '<!doctype html><title>Panel</title><script type="application/json" id="farfield-config">null</script>';
    const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    const SOURCES = testnetConnectSources();
    const LOOPBACK_CSP = CSP.replace("connect-src 'self'", `connect-src 'self' ${SOURCES.join(' ')}`);
    const orgConfig = { ...testnetPanelConfig('kiosk', 'a'.repeat(64)), note: '</script>' };
    const panel = (overrides: Partial<KioskOptions> = {}) => start({
      orgHtml: ORG, orgConfig, getNetworkInterfaces: () => interfaces, wasm: WASM, connectSources: SOURCES,
      online: { horizonUrl: TESTNET.horizonUrl, usdcIssuer: USDC.issuer, explorerTxUrl: TESTNET.explorerTxBase, anchorHomeDomain: 'testanchor.stellar.org' },
      ...overrides,
    });

    it('opens the CSP to the test network for loopback only', () => {
      expect(contentSecurityPolicy(false, SOURCES)).toBe(CSP);
      expect(contentSecurityPolicy(true, [])).toBe(CSP);
      expect(contentSecurityPolicy(true, SOURCES)).toBe(LOOPBACK_CSP);
      expect(LOOPBACK_CSP).toContain("connect-src 'self' https://horizon-testnet.stellar.org https://soroban-testnet.stellar.org https://friendbot.stellar.org https://testanchor.stellar.org https://anchor-reference-server-testanchor.stellar.org;");
    });

    it('serves the panel and the contract bytes to loopback with the wider CSP', async () => {
      const base = await panel();
      const org = await fetch(`${base}/org`);
      expect(org.status).toBe(200);
      expect(org.headers.get('content-security-policy')).toBe(PANEL_CSP(LOOPBACK_CSP));
      expect(org.headers.get('cache-control')).toBe('no-store');
      const html = await org.text();
      expect(html).toContain('"note":"\\u003c/script>"');
      const port = new URL(base).port;
      const orgSettings = readPanelConfig(html.match(/id="farfield-config">(.*?)<\/script>/)![1]!);
      expect(orgSettings.recipientUrls).toEqual([
        `http://10.1.2.3:${port}/`, `http://192.168.2.4:${port}/`, `http://172.16.0.3:${port}/`,
      ]);
      const wasm = await fetch(`${base}/disburser.wasm`);
      expect(wasm.status).toBe(200);
      expect(wasm.headers.get('content-type')).toBe('application/wasm');
      expect(new Uint8Array(await wasm.arrayBuffer())).toEqual(WASM);
      const page = await fetch(`${base}/`);
      expect(page.headers.get('content-security-policy')).toBe(PHONE_CSP(LOOPBACK_CSP));
      const config = JSON.parse((await page.text()).match(/id="farfield-config">(.*?)<\/script>/)![1]!);
      expect(config).toMatchObject({
        served: 'kiosk', horizonUrl: TESTNET.horizonUrl, usdcIssuer: USDC.issuer,
        explorerTxUrl: TESTNET.explorerTxBase, anchorHomeDomain: 'testanchor.stellar.org', usdcSac: USDC.sac,
      });
    });

    it('embeds an empty address list for hosted settings', async () => {
      const base = await panel({ orgConfig: { ...orgConfig, served: 'hosted', recipientUrls: ['http://10.1.2.3:8080/'] } });
      const html = await (await fetch(`${base}/org`)).text();
      expect(JSON.parse(html.match(/id="farfield-config">(.*?)<\/script>/)![1]!).recipientUrls).toEqual([]);
    });

    it('refuses the panel to the local network and keeps the recipient page on self only', async () => {
      const base = await panel({ getRemoteAddress: () => '192.168.1.40' });
      for (const path of ['/org', '/disburser.wasm']) {
        const res = await fetch(`${base}${path}`);
        expect(res.status).toBe(403);
        expect(res.headers.get('content-security-policy')).toBe(CSP);
      }
      const page = await fetch(`${base}/`);
      expect(page.status).toBe(200);
      expect(page.headers.get('content-security-policy')).toBe(CSP);
      expect(page.headers.get('x-frame-options'), 'no panel there to hold it').toBe('DENY');
    });

    it('answers 404 for the panel when the kiosk has none', async () => {
      const base = await start();
      expect((await fetch(`${base}/org`)).status).toBe(404);
    });
  });

  it('reuses the ledger reference when offline and stops if none exists', async () => {
    await expect(setup({ fetchLatestLedger: offline }).ready).rejects.toThrow(
      'run once with internet to sync the ledger reference',
    );
    await start();
    const base = await start({ fetchLatestLedger: offline });
    const html = await (await fetch(`${base}/`)).text();
    expect(html).toContain(`"referenceLedger":${REFERENCE.ledger}`);
    expect(html).toContain(`"referenceUnixSeconds":${REFERENCE.unixSeconds}`);
  });
});
