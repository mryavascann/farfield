/**
 * Static demo site in site/: index.html (landing page), org.html (organisation panel),
 * recipient.html, disburser.wasm, the landing page's images, and the offline app files.
 * Relative links only. Pages carry a CSP meta tag that allows the test-network services they call.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { build } from 'esbuild';
import { embedConfig } from '../server/kiosk-server';
import { PRODUCT_NAME, RECORDED_PAGE, REPO_URL } from '../src/core/brand';
import { TEST_ANCHOR, TESTNET, USDC, testnetConnectSources } from '../src/core/network';
import { wasmSha256Hex } from '../src/core/org-setup';
import { testnetPanelConfig } from '../src/org/config';
import { SITE_IMAGES, siteIndexCsp, siteIndexHtml } from '../src/site/page';
import { recordedRunHtml, type RecordedRun } from '../src/site/recorded';
import { checkFrozen, readFrozen } from './lib/frozen';
import { bundlePage, inlineStyles, ROOT } from './lib/page';

const OUT = resolve(ROOT, 'site');
const WASM = resolve(ROOT, 'contracts/disburser/artifacts/disburser.wasm');
const SITE_SRC = resolve(ROOT, 'src/site');
const THEME_COLOR = '#12393d';
const BACKGROUND_COLOR = '#f5f3ee';
const ICON_SIZES = [192, 512];

type SiteFile = string | Uint8Array;
type LedgerReference = { ledger: number; unixSeconds: number };

export function siteCsp(installable = false): string {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    installable ? "img-src 'self' data: blob:" : 'img-src data: blob:',
    'font-src data:',
    `connect-src 'self' ${testnetConnectSources().join(' ')}`,
    ...(installable ? ["worker-src 'self'", "manifest-src 'self'"] : []),
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

function withCsp(html: string, policy = siteCsp()): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}">`;
  if (!html.includes('<meta charset="utf-8">')) throw new Error('page has no charset meta to anchor the CSP');
  return html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n    ${meta}`);
}

function withManifest(html: string): string {
  return html.replace('</head>', `  <link rel="manifest" href="manifest.webmanifest">
    <link rel="apple-touch-icon" href="icon-192.png">
    <meta name="theme-color" content="${THEME_COLOR}">
  </head>`);
}

async function latestLedger(): Promise<LedgerReference | null> {
  try {
    const res = await fetch(`${TESTNET.horizonUrl}/`, { signal: AbortSignal.timeout(5_000) });
    const body = (await res.json()) as { history_latest_ledger: number; history_latest_ledger_closed_at: string };
    return { ledger: body.history_latest_ledger, unixSeconds: Math.floor(Date.parse(body.history_latest_ledger_closed_at) / 1000) };
  } catch {
    return null;
  }
}

async function indexHtml(): Promise<string> {
  const [styles, script] = await Promise.all([
    readFile(resolve(SITE_SRC, 'styles.css'), 'utf8'),
    readFile(resolve(SITE_SRC, 'main.js'), 'utf8'),
  ]);
  const html = siteIndexHtml({ styles, script: script.replace(/<\/(script)/gi, '<\\/$1'), repoUrl: REPO_URL });
  const policy = siteIndexCsp();
  return withManifest(html.replace(`content="${policy}"`, `content="${policy}; manifest-src 'self'"`));
}

/** Every transaction the recorded run shows is checked against its ledger record; one that does not hold stops the build. */
async function recordedHtml(): Promise<string> {
  const styleSheets = async (...names: string[]) => (await Promise.all(names.map((name) => inlineStyles(resolve(SITE_SRC, name))))).join('\n');
  const [styles, script, run] = await Promise.all([
    styleSheets('base.css', 'recorded.css'),
    readFile(resolve(SITE_SRC, 'recorded-page.js'), 'utf8'),
    readFile(resolve(SITE_SRC, 'recorded-run.json'), 'utf8'),
  ]);
  return recordedRunHtml({ run: JSON.parse(run) as RecordedRun, outcome: (hash) => checkFrozen(hash, readFrozen(hash)), styles, script, repoUrl: REPO_URL });
}

function pngChunk(type: string, data: Buffer): Buffer {
  const payload = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE(crc32(payload));
  return Buffer.concat([length, payload, checksum]);
}

function pngIcon(size: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // Bits per channel.
  header[9] = 2; // RGB.

  const pixel = Buffer.from(THEME_COLOR.slice(1), 'hex');
  const row = Buffer.alloc(1 + size * pixel.length);
  row.fill(pixel, 1); // The first byte selects the unfiltered row format.
  const pixels = Buffer.alloc(row.length * size, row);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function serviceWorker(files: ReadonlyMap<string, SiteFile>): Promise<string> {
  const result = await build({
    entryPoints: [resolve(ROOT, 'src/sw/sw.ts')],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: ['es2020'],
    minify: true,
    legalComments: 'none',
    define: { FARFIELD_PRECACHE: JSON.stringify([...files.keys()]) },
  });
  const script = result.outputFiles[0]!.text;
  const digest = createHash('sha256').update(script);
  for (const [name, body] of files) {
    const size = typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength;
    digest.update(`${name}\0${size}\0`).update(body);
  }
  const cache = `farfield-${digest.digest('hex').slice(0, 8)}`;
  return `const FARFIELD_CACHE = ${JSON.stringify(cache)};\n${script}`;
}

export async function buildSite(output: string, ledger: LedgerReference | null = null): Promise<void> {
  const wasm = new Uint8Array(await readFile(WASM));
  const sha = wasmSha256Hex(wasm);
  const expected = (await readFile(`${WASM}.sha256`, 'utf8')).trim().split(/\s+/)[0];
  if (sha !== expected) throw new Error(`disburser.wasm sha256 ${sha} does not match its .sha256 file`);

  const [org, recipient, index] = await Promise.all([bundlePage('src/org'), bundlePage('src/recipient'), indexHtml()]);
  const recipientConfig: Record<string, unknown> = {
    networkPassphrase: TESTNET.networkPassphrase,
    usdcSac: USDC.sac,
    programName: PRODUCT_NAME,
    served: 'hosted',
    horizonUrl: TESTNET.horizonUrl,
    usdcIssuer: USDC.issuer,
    explorerTxUrl: TESTNET.explorerTxBase,
    anchorHomeDomain: TEST_ANCHOR.homeDomain,
  };
  if (ledger) {
    recipientConfig.referenceLedger = ledger.ledger;
    recipientConfig.referenceUnixSeconds = ledger.unixSeconds;
  }

  const manifest = {
    name: PRODUCT_NAME,
    short_name: PRODUCT_NAME,
    start_url: 'recipient.html',
    display: 'standalone',
    theme_color: THEME_COLOR,
    background_color: BACKGROUND_COLOR,
    icons: ICON_SIZES.map((size) => ({ src: `icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png' })),
  };
  const files = new Map<string, SiteFile>([
    ['index.html', index],
    ['org.html', withCsp(embedConfig(org, testnetPanelConfig('hosted', sha, 'recipient.html')))],
    ['recipient.html', withManifest(withCsp(embedConfig(recipient, recipientConfig), siteCsp(true)))],
    ['disburser.wasm', wasm],
    ['manifest.webmanifest', `${JSON.stringify(manifest, null, 2)}\n`],
  ]);
  for (const size of ICON_SIZES) files.set(`icon-${size}.png`, pngIcon(size));
  let imageBytes = 0;
  for (const name of SITE_IMAGES) {
    const image = await readFile(resolve(SITE_SRC, 'img', name));
    files.set(`img/${name}`, image);
    imageBytes += image.byteLength;
  }
  files.set('sw.js', await serviceWorker(files));
  // After the service worker, so a phone does not store it for offline use.
  files.set(RECORDED_PAGE, await recordedHtml());
  await mkdir(resolve(output, 'img'), { recursive: true });
  for (const [name, body] of files) {
    await writeFile(resolve(output, name), body);
    if (output === OUT && !name.startsWith('img/')) {
      console.log(`site/${name}: ${typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength} bytes`);
    }
  }
  if (output === OUT) {
    console.log(`site/img: ${SITE_IMAGES.length} images, ${imageBytes} bytes`);
    if (!ledger) console.log('No ledger reference: Horizon unreachable at build time');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildSite(OUT, await latestLedger());
}
