import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import { join } from 'node:path';
import { addressCode } from '../src/core/address-code';
import { decodeRegistrationToken, TokenError } from '../src/core/token';
import type { PanelConfig } from '../src/org/config';
import type { RecipientConfig } from '../src/recipient/registration';

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'";

/**
 * Content Security Policy for one request. Pages reach the local network with `connect-src 'self'`
 * only. Requests from this machine (loopback) get the organisation panel and the recipient's
 * online face, which must call the test network: their `connect-src` adds exactly `sources`.
 */
export function contentSecurityPolicy(loopback: boolean, sources: readonly string[] = []): string {
  if (!loopback || sources.length === 0) return CSP;
  return CSP.replace("connect-src 'self'", `connect-src 'self' ${sources.join(' ')}`);
}

const BODY_LIMIT = 2048;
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
  online?: Pick<RecipientConfig, 'horizonUrl' | 'usdcIssuer' | 'explorerTxUrl' | 'anchorHomeDomain'>;
  /** Organisation panel, served at /org to loopback only, with `orgConfig` embedded. */
  orgHtml?: string;
  orgConfig?: PanelConfig;
  getNetworkInterfaces?: () => NetworkInterfaces;
  /** Contract bytes for the panel's setup, served at /disburser.wasm to loopback only. */
  wasm?: Uint8Array;
  /** Test-network origins that pages opened on this machine may call (CSP `connect-src`). */
  connectSources?: readonly string[];
  fetchLatestLedger: () => Promise<LedgerReference>;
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
      || !Number.isInteger(record.validUntilLedger) || typeof record.receivedAt !== 'string')) {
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

export function createKioskServer(options: KioskOptions) {
  const inboxPath = join(options.stateDir, 'inbox.json');
  const remoteAddress = options.getRemoteAddress ?? ((req) => req.socket.remoteAddress);
  const startup = (async () => {
    await mkdir(options.stateDir, { recursive: true });
    const reference = await loadReference(options);
    return { html: configuredHtml(options, reference), records: await loadInbox(inboxPath) };
  })();

  let writes = Promise.resolve();

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = req.url?.split('?', 1)[0];
    if (req.method === 'GET' && path === '/healthz') return reply(res, 200, { ok: true });
    if (req.method === 'GET' && (path === '/org' || path === '/disburser.wasm')) {
      if (!isLoopback(remoteAddress(req))) return reply(res, 403, { error: 'FORBIDDEN' });
      if (path === '/org' && options.orgHtml !== undefined) {
        const config = options.orgConfig;
        const port = req.socket.localPort;
        const recipientUrls = config?.served === 'kiosk' && port !== undefined
          ? kioskRecipientUrls(port, options.getNetworkInterfaces?.()) : [];
        const html = embedConfig(options.orgHtml, config ? { ...config, recipientUrls } : null);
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
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }
    if (path === '/api/registrations') {
      if (req.method === 'GET') {
        if (!isLoopback(remoteAddress(req))) return reply(res, 403, { error: 'FORBIDDEN' });
        const { records } = await startup;
        res.setHeader('Cache-Control', 'no-store');
        return reply(res, 200, [...records.values()]);
      }
      if (req.method === 'POST') {
        const token = await readToken(req);
        const { recipient, validUntilLedger, usdcSac } = decodeRegistrationToken(token, options.networkPassphrase);
        if (usdcSac !== options.usdcSac) return reply(res, 400, { error: 'WRONG_CONTRACT' });
        const { records } = await startup;
        const code = addressCode(recipient);
        const record = { token, recipient, addressCode: code, validUntilLedger, receivedAt: new Date().toISOString() };
        const write = writes.then(async () => {
          const next = new Map(records).set(recipient, record);
          await writeJson(inboxPath, [...next.values()]);
          records.set(recipient, record);
        });
        writes = write.catch(() => {});
        await write;
        return reply(res, 200, { ok: true, addressCode: code });
      }
    }
    return reply(res, 404, { error: 'NOT_FOUND' });
  }

  const server = createServer((req, res) => {
    res.setHeader('Content-Security-Policy', contentSecurityPolicy(isLoopback(remoteAddress(req)), options.connectSources));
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
