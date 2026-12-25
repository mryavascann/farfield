/**
 * Static demo site in site/: index.html (the story), details.html (everything behind it), org.html
 * (organisation panel), recipient.html, report.html (an example payment report with its CSV file), disburser.wasm, the pages' images, and the offline app files.
 * Relative links only. Pages carry a CSP meta tag that allows the test-network services they call.
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { embedConfig } from '../server/kiosk-server';
import { PRODUCT_NAME, RECORDED_PAGE, REPO_URL, SITE_URL } from '../src/core/brand';
import { TEST_ANCHOR, TESTNET, USDC, testnetConnectSources } from '../src/core/network';
import { wasmSha256Hex } from '../src/core/org-setup';
import { testnetPanelConfig } from '../src/org/config';
import { siteDetailsHtml } from '../src/site/details';
import { DETAILS_PAGE, REPORT_PAGE } from '../src/site/html';
import { DETAILS_IMAGES, LARGE_IMAGES, PHONE_IMAGES, siteIndexCsp, siteIndexHtml, type SiteInput } from '../src/site/page';
import { recordedRunHtml, type RecordedRun } from '../src/site/recorded';
import { reportHtml } from '../src/site/report';
import { reportFacts, type ExampleProgramme, type ReportFacts } from '../src/site/report-facts';
import { storyFacts } from '../src/site/story';
import { checkFrozen, readFrozen } from './lib/frozen';
import { ICON_BACKGROUND, pngIcon, withTabIcon } from './lib/icon';
import { assertOutputFolder } from './lib/output-folder';
import { bundlePage, inlineStyles, ROOT } from './lib/page';

const OUT = resolve(ROOT, 'site');
const WASM = resolve(ROOT, 'contracts/disburser/artifacts/disburser.wasm');
const SITE_SRC = resolve(ROOT, 'src/site');
const THEME_COLOR = ICON_BACKGROUND;
const BACKGROUND_COLOR = '#e4edf3';
const ICON_SIZES = [192, 512];
/** What a shared link shows: the README's picture, cut to 1200 × 630. No page loads it. */
const SHARE_IMAGE = 'share.jpg';
const SHARE_TEXT = 'Cash support sign-up that works with no signal. One Stellar transaction opens the account and makes the first payment.';

type SiteFile = string | Uint8Array;
type LedgerReference = { ledger: number; unixSeconds: number };

/** `installable`: the recipient page as an app. `frames`: the panel, which holds the practice phone. */
export function siteCsp({ installable = false, frames = false } = {}): string {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    installable ? "img-src 'self' data: blob:" : 'img-src data: blob:',
    'font-src data:',
    `connect-src 'self' ${testnetConnectSources().join(' ')}`,
    ...(installable ? ["worker-src 'self'", "manifest-src 'self'"] : []),
    ...(frames ? ["frame-src 'self'"] : []),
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

/** For the sites and apps that show a card for a link to this page. */
function withShareCard(html: string, path: string): string {
  const tags = {
    'og:type': 'website', 'og:url': `${SITE_URL}/${path}`, 'og:title': PRODUCT_NAME, 'og:description': SHARE_TEXT,
    'og:image': `${SITE_URL}/${SHARE_IMAGE}`, 'og:image:width': '1200', 'og:image:height': '630',
  };
  const lines = Object.entries(tags).map(([property, content]) => `  <meta property="${property}" content="${content}">\n  `);
  return html.replace('</head>', `${lines.join('')}  <meta name="twitter:card" content="summary_large_image">\n  </head>`);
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

/** Every transaction the pages show is checked against its ledger record; one that does not hold stops the build. */
const outcome = (hash: string) => checkFrozen(hash, readFrozen(hash));
const source = (name: string) => readFile(resolve(SITE_SRC, name), 'utf8');
const styleSheets = async (...names: string[]) => (await Promise.all(names.map((name) => inlineStyles(resolve(SITE_SRC, name))))).join('\n');
const recordedRun = async () => JSON.parse(await source('recorded-run.json')) as RecordedRun;

/** A page's own script with the modules it uses, for its inline script element. */
async function bundledScript(name: string): Promise<string> {
  const result = await build({
    entryPoints: [resolve(SITE_SRC, name)], bundle: true, write: false, platform: 'browser', format: 'iife',
    target: ['es2020'], minify: true, legalComments: 'none',
  });
  return result.outputFiles[0]!.text.replace(/<\/(script)/gi, '<\\/$1');
}

async function storyPage(html: (input: SiteInput) => string, style: string, entry: string): Promise<string> {
  const [styles, script, run] = await Promise.all([styleSheets('base.css', 'common.css', style), bundledScript(entry), recordedRun()]);
  return withTabIcon(html({ styles, script, repoUrl: REPO_URL, story: storyFacts(run, outcome) }));
}
async function indexHtml(): Promise<string> {
  const html = await storyPage(siteIndexHtml, 'styles.css', 'main.ts');
  const policy = siteIndexCsp();
  return withShareCard(withManifest(html.replace(`content="${policy}"`, `content="${policy}; manifest-src 'self'"`)), '');
}

async function recordedHtml(): Promise<string> {
  const [styles, script, run] = await Promise.all([styleSheets('base.css', 'recorded.css'), source('recorded-page.js'), recordedRun()]);
  return withTabIcon(recordedRunHtml({ run, outcome, styles, script, repoUrl: REPO_URL }));
}

async function exampleReport(): Promise<{ report: ReportFacts; html: string }> {
  const [styles, programme] = await Promise.all([styleSheets('base.css', 'common.css', 'report.css'), source('example-programme.json')]);
  const report = await reportFacts(JSON.parse(programme) as ExampleProgramme, outcome);
  return { report, html: withTabIcon(reportHtml({ styles, repoUrl: REPO_URL, report })) };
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

/** What an earlier build wrote and this one does not use would be published too. */
async function removeOld(output: string, files: ReadonlyMap<string, SiteFile>): Promise<void> {
  for (const folder of ['', 'img/']) {
    for (const entry of await readdir(resolve(output, folder), { withFileTypes: true })) {
      const name = folder + entry.name;
      if (entry.isFile() && !entry.name.startsWith('.') && !files.has(name)) await rm(resolve(output, name));
    }
  }
}

/** Writes the site into its own folder, `output`: afterwards it holds the files of this build and no older ones. */
export async function buildSite(output: string, ledger: LedgerReference | null = null): Promise<void> {
  await assertOutputFolder(output);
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
    ['org.html', withShareCard(withCsp(embedConfig(org, testnetPanelConfig('hosted', sha, 'recipient.html')), siteCsp({ frames: true })), 'org.html')],
    ['recipient.html', withManifest(withCsp(embedConfig(recipient, recipientConfig), siteCsp({ installable: true })))],
    ['disburser.wasm', wasm],
    ['manifest.webmanifest', `${JSON.stringify(manifest, null, 2)}\n`],
  ]);
  for (const size of ICON_SIZES) files.set(`icon-${size}.png`, pngIcon(size));
  const addImages = async (names: readonly string[]) => {
    for (const name of names) files.set(`img/${name}`, await readFile(resolve(SITE_SRC, 'img', name)));
  };
  await addImages(PHONE_IMAGES);
  files.set('sw.js', await serviceWorker(files));
  // After the service worker, so a phone does not store them for offline use.
  files.set(RECORDED_PAGE, await recordedHtml());
  files.set(DETAILS_PAGE, await storyPage(siteDetailsHtml, 'details.css', 'details-page.ts'));
  const { report, html } = await exampleReport();
  files.set(REPORT_PAGE, html);
  files.set(report.fileName, report.csv);
  files.set(SHARE_IMAGE, await readFile(resolve(SITE_SRC, SHARE_IMAGE)));
  await addImages(LARGE_IMAGES);
  await addImages(DETAILS_IMAGES);
  await mkdir(resolve(output, 'img'), { recursive: true });
  for (const [name, body] of files) {
    await writeFile(resolve(output, name), body);
    if (output === OUT && !name.startsWith('img/')) {
      console.log(`site/${name}: ${typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength} bytes`);
    }
  }
  await removeOld(output, files);
  if (output === OUT) {
    const images = [...files].flatMap(([name, body]) => (name.startsWith('img/') ? [body.length] : []));
    console.log(`site/img: ${images.length} images, ${images.reduce((sum, size) => sum + size, 0)} bytes`);
    if (!ledger) console.log('No ledger reference: Horizon unreachable at build time');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildSite(OUT, await latestLedger());
}
