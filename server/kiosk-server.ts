import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import { join } from 'node:path';
import { addressCode } from '../src/core/address-code';
import { decodeRegistrationToken, TokenError } from '../src/core/token';
import type { PanelConfig } from '../src/org/config';
import type { RecipientConfig } from '../src/recipient/registration';

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * Content Security Policy for one request. Pages reach the local network with `connect-src 'self'`
 * only. Requests from this machine (loopback) get the organisation panel and the recipient's
 * online face, which must call the test network: their `connect-src` adds exactly `sources`.
 */
export function contentSecurityPolicy(loopback: boolean, sources: readonly string[] = []): string {
  if (!loopback || sources.length === 0) return CSP;
  return CSP.replace("connect-src 'self'", `connect-src 'self' ${sources.join(' ')}`);
}

/**
 * The practice phone in the panel is this machine's own recipient page. The panel may hold a page of its
 * own origin and that page may be held by one; everything else stays out of any frame.
 */
const holdingPhone = (policy: string) => policy.replace("base-uri 'none'", "frame-src 'self'; base-uri 'none'");
const heldAsPhone = (policy: string) => policy.replace("frame-ancestors 'none'", "frame-ancestors 'self'");

const BODY_LIMIT = 2048;
const RATE_WINDOW_MS = 60_000;
const INBOX_CAPACITY = 2000;
const REGISTRATIONS_PER_MINUTE = 30;
const MAX_REGISTRATION_AGE_MS = 7 * 24 * 3600_000;
const CONFIG_SCRIPT = /(<script type="application\/json" id="farfield-config">)[\s\S]*?(<\/script>)/;

type NetworkInterfaces = Record<string, readonly Pick<NetworkInterfaceInfo, 'address' | 'family' | 'internal'>[] | undefined>;

export function kioskRecipientUrls(port: number, interfaces: NetworkInterfaces = networkInterfaces()): string[] {
  const preferred = new Set<string>();
  const other = new Set<string>();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      const addresses = entry.address.startsWith('192.168.') || entry.address.startsWith('10.') ? preferred : other;
      addresses.add(`http://${entry.address}:${port}/`);
    }
  }
  return [...preferred, ...other];
}

export interface LedgerReference {
  ledger: number;
  unixSeconds: number;
}

export interface KioskOptions {
  html: string;
  stateDir: string;
  networkPassphrase: string;
  usdcSac: string;
  programName: string;
  onlineUrl?: string;
  /** Online face of the recipient page (used when it is opened on this machine). */
  online?: Pick<RecipientConfig, 'horizonUrl' | 'usdcIssuer' | 'explorerTxUrl' | 'anchorHomeDomain' | 'anchorAllowedDomains' | 'cashOutMin' | 'cashOutMax'>;
  /** Organisation panel, served at /org to loopback only, with `orgConfig` embedded. */
  orgHtml?: string;
  orgConfig?: PanelConfig;
  getNetworkInterfaces?: () => NetworkInterfaces;
  /** Contract bytes for the panel's setup, served at /disburser.wasm to loopback only. */
  wasm?: Uint8Array;
  /** Test-network origins that pages opened on this machine may call (CSP `connect-src`). */
  connectSources?: readonly string[];
  fetchLatestLedger: () => Promise<LedgerReference>;
  inboxCapacity?: number;
  maxRegistrationAgeMs?: number;
  registrationsPerMinute?: number;
  now?: () => number;
  getRemoteAddress?: (request: IncomingMessage) => string | undefined;
}

interface Registration {
  token: string;
  recipient: string;
  addressCode: string;
  validUntilLedger: number;
  receivedAt: string;
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

async function writeJson(path: string, value: unknown): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value) + '\n', { mode: 0o600 });
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

function checkReference(value: LedgerReference): LedgerReference {
  if (!Number.isSafeInteger(value?.ledger) || value.ledger <= 0 || value.ledger > 0xffff_ffff
    || !Number.isSafeInteger(value.unixSeconds) || value.unixSeconds <= 0) {
    throw new Error('Invalid ledger reference');
  }
  return { ledger: value.ledger, unixSeconds: value.unixSeconds };
}

async function loadReference(options: KioskOptions): Promise<LedgerReference> {
  const path = join(options.stateDir, 'ledger-ref.json');
  let reference: LedgerReference;
  try {
    reference = checkReference(await options.fetchLatestLedger());
  } catch {
    try {
      return checkReference(JSON.parse(await readFile(path, 'utf8')) as LedgerReference);
    } catch (error) {
      const detail = isMissing(error) ? 'No cached ledger reference' : 'Cannot use the cached ledger reference';
      throw new Error(`${detail}; run once with internet to sync the ledger reference`, { cause: error });
    }
  }
  await writeJson(path, reference);
  return reference;
}

async function loadInbox(path: string): Promise<Map<string, Registration>> {
  try {
    const records = JSON.parse(await readFile(path, 'utf8')) as Registration[];
    if (!Array.isArray(records) || records.some((record) => !record || typeof record.recipient !== 'string'
      || typeof record.addressCode !== 'string' || typeof record.token !== 'string'
      || !Number.isInteger(record.validUntilLedger) || typeof record.receivedAt !== 'string' || !Number.isFinite(Date.parse(record.receivedAt)))) {
      throw new Error('Invalid inbox.json');
    }
    return new Map(records.map((record) => [record.recipient, record]));
  } catch (error) {
    if (isMissing(error)) return new Map();
    throw error;
  }
}

/** Put `config` into the page's `farfield-config` script, safe against `</script>`. */
export function embedConfig(html: string, config: unknown): string {
  if (!CONFIG_SCRIPT.test(html)) throw new Error('HTML has no farfield-config script');
  const json = JSON.stringify(config).replace(/</g, '\\u003c');
  return html.replace(CONFIG_SCRIPT, (_match, open: string, close: string) => open + json + close);
}

function configuredHtml(options: KioskOptions, reference: LedgerReference): string {
  const config: RecipientConfig = {
    networkPassphrase: options.networkPassphrase,
    usdcSac: options.usdcSac,
    referenceLedger: reference.ledger,
    referenceUnixSeconds: reference.unixSeconds,
    programName: options.programName,
    onlineUrl: options.onlineUrl,
    ...options.online,
    served: 'kiosk',
  };
  return embedConfig(options.html, config);
}

function reply(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

class BodyError extends Error {
  constructor(readonly status: 400 | 413, readonly code: string) { super(code); }
}

async function readToken(req: IncomingMessage): Promise<string> {
  if (Number(req.headers['content-length']) > BODY_LIMIT) throw new BodyError(413, 'BODY_TOO_LARGE');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new BodyError(413, 'BODY_TOO_LARGE');
    chunks.push(chunk);
  }

  let body: { token?: unknown } | null;
  try {
    body = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
  } catch {
    throw new BodyError(400, 'INVALID_JSON');
  }
  if (typeof body?.token !== 'string') throw new BodyError(400, 'INVALID_BODY');
  return body.token.trim();
}

function isLoopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function allowedManagementHost(req: IncomingMessage): boolean {
  const host = req.headers.host?.toLowerCase();
  const port = req.socket.localPort;
  if (port === undefined) return false;
  return ['localhost', '127.0.0.1', '[::1]'].some((name) => host === `${name}:${port}` || (port === 80 && host === name));
}

function parseSince(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return NaN;
  return Date.parse(value);
}

export function createKioskServer(options: KioskOptions) {
  const inboxPath = join(options.stateDir, 'inbox.json');
  const remoteAddress = options.getRemoteAddress ?? ((req) => req.socket.remoteAddress);
  const now = options.now ?? Date.now;
  const capacity = options.inboxCapacity ?? INBOX_CAPACITY;
  const maxAge = options.maxRegistrationAgeMs ?? MAX_REGISTRATION_AGE_MS;
  const limit = options.registrationsPerMinute ?? REGISTRATIONS_PER_MINUTE;
  const policyFor = (req: IncomingMessage) => contentSecurityPolicy(isLoopback(remoteAddress(req)), options.connectSources);
  const rates = new Map<string, { until: number; count: number }>();
  let nextRateCleanup = 0;
  let lastReceipt = 0;

  function activeRecords(records: Map<string, Registration>, time: number) {
    return [...records.values()].filter((record) => Date.parse(record.receivedAt) > time - maxAge);
  }

  const startup = (async () => {
    await mkdir(options.stateDir, { recursive: true });
    const reference = await loadReference(options);
    const records = await loadInbox(inboxPath);
    const active = activeRecords(records, now()).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)).slice(-capacity);
    if (active.length !== records.size) await writeJson(inboxPath, active);
    lastReceipt = active.length ? Date.parse(active.at(-1)!.receivedAt) : 0;
    return { html: configuredHtml(options, reference), records: new Map(active.map((record) => [record.recipient, record])) };
  })();

  let writes = Promise.resolve();

  function queue<T>(operation: () => Promise<T>): Promise<T> {
    const result = writes.then(operation);
    writes = result.then(() => {}, () => {});
    return result;
  }

  async function saveRecords(records: Map<string, Registration>, next: Map<string, Registration>) {
    await writeJson(inboxPath, [...next.values()]);
    records.clear();
    for (const [recipient, record] of next) records.set(recipient, record);
  }

  function acceptAttempt(source: string, time: number): boolean {
    if (time >= nextRateCleanup) {
      for (const [address, rate] of rates) if (rate.until <= time) rates.delete(address);
      nextRateCleanup = time + RATE_WINDOW_MS;
    }
    let rate = rates.get(source);
    if (!rate || rate.until <= time) {
      rate = { until: time + RATE_WINDOW_MS, count: 0 };
      rates.set(source, rate);
    }
    if (rate.count >= limit) return false;
    rate.count++;
    return true;
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const [path, query] = req.url?.split(/\?(.*)/s, 2) ?? [];
    const remote = remoteAddress(req);
    const management = req.method === 'GET' && ['/org', '/disburser.wasm', '/api/registrations'].includes(path ?? '');
    if (management && (!isLoopback(remote) || !allowedManagementHost(req))) {
      return reply(res, 403, { error: 'FORBIDDEN' });
    }
    if (req.method === 'GET' && path === '/healthz') return reply(res, 200, { ok: true });
    if (req.method === 'GET' && (path === '/org' || path === '/disburser.wasm')) {
      if (path === '/org' && options.orgHtml !== undefined) {
        const config = options.orgConfig;
        const port = req.socket.localPort;
        const recipientUrls = config?.served === 'kiosk' && port !== undefined
          ? kioskRecipientUrls(port, options.getNetworkInterfaces?.()) : [];
        const html = embedConfig(options.orgHtml, config ? { ...config, recipientUrls } : null);
        res.setHeader('Content-Security-Policy', holdingPhone(policyFor(req)));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }
      if (path === '/disburser.wasm' && options.wasm) {
        res.writeHead(200, { 'Content-Type': 'application/wasm', 'Content-Length': options.wasm.byteLength, 'Cache-Control': 'no-store' });
        res.end(options.wasm);
        return;
      }
    }
    if (req.method === 'GET' && path === '/') {
      const { html } = await startup;
      if (isLoopback(remote)) {
        res.setHeader('Content-Security-Policy', heldAsPhone(policyFor(req)));
        res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }
    if (path === '/api/registrations') {
      if (req.method === 'GET') {
        const since = new URLSearchParams(query).get('since');
        const cutoff = since === null ? -Infinity : parseSince(since);
        if (Number.isNaN(cutoff)) return reply(res, 400, { error: 'INVALID_SINCE' });
        const { records } = await startup;
        const active = await queue(async () => {
          const retained = activeRecords(records, now());
          if (retained.length !== records.size) await saveRecords(records, new Map(retained.map((record) => [record.recipient, record])));
          return retained;
        });
        res.setHeader('Cache-Control', 'no-store');
        return reply(res, 200, active.filter((record) => Date.parse(record.receivedAt) > cutoff));
      }
      if (req.method === 'POST') {
        if (!acceptAttempt(remote ?? '', now())) {
          res.setHeader('Connection', 'close');
          res.setHeader('Retry-After', '60');
          req.resume();
          return reply(res, 429, { error: 'REGISTRATION_RATE_LIMIT' });
        }
        const token = await readToken(req);
        const { recipient, validUntilLedger, usdcSac } = decodeRegistrationToken(token, options.networkPassphrase);
        if (usdcSac !== options.usdcSac) return reply(res, 400, { error: 'WRONG_CONTRACT' });
        const { records } = await startup;
        const code = addressCode(recipient);
        const accepted = await queue(async () => {
          const time = now();
          const next = new Map(activeRecords(records, time).map((record) => [record.recipient, record]));
          if (next.size >= capacity && !next.has(recipient)) return false;
          // Keep the since cursor exclusive even when writes arrive within the same millisecond.
          const receipt = Math.max(time, lastReceipt + 1);
          const record = { token, recipient, addressCode: code, validUntilLedger, receivedAt: new Date(receipt).toISOString() };
          await saveRecords(records, next.set(recipient, record));
          lastReceipt = receipt;
          return true;
        });
        if (!accepted) return reply(res, 507, { error: 'INBOX_FULL' });
        return reply(res, 200, { ok: true, addressCode: code });
      }
    }
    return reply(res, 404, { error: 'NOT_FOUND' });
  }

  const server = createServer((req, res) => {
    res.setHeader('Content-Security-Policy', policyFor(req));
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    void handle(req, res).catch((error: unknown) => {
      if (res.destroyed) return;
      if (error instanceof BodyError) {
        if (error.status === 413) {
          res.setHeader('Connection', 'close');
          req.resume();
        }
        return reply(res, error.status, { error: error.code });
      }
      if (error instanceof TokenError) return reply(res, 400, { error: error.code });
      return reply(res, 500, { error: 'INTERNAL_ERROR' });
    });
  });

  // The entry point awaits readiness before it starts listening.
  const ready = startup.then(() => {});
  void ready.catch(() => {});
  return Object.assign(server, { ready });
}
