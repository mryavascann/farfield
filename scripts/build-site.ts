/**
 * Static demo site in site/: index.html (landing page), org.html (organisation panel),
 * recipient.html, disburser.wasm and the landing page's images in img/. Relative links only,
 * no server side: any static host works. Pages carry a CSP meta tag that allows only the
 * test-network services they call.
 */
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { embedConfig } from '../server/kiosk-server';
import { PRODUCT_NAME, REPO_URL } from '../src/core/brand';
import { TEST_ANCHOR, TESTNET, USDC, testnetConnectSources } from '../src/core/network';
import { wasmSha256Hex } from '../src/core/org-setup';
import { testnetPanelConfig } from '../src/org/config';
import { SITE_IMAGES, siteIndexHtml } from '../src/site/page';
import { bundlePage, ROOT } from './lib/page';

const OUT = resolve(ROOT, 'site');
const WASM = resolve(ROOT, 'contracts/disburser/artifacts/disburser.wasm');
const SITE_SRC = resolve(ROOT, 'src/site');

export function siteCsp(): string {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    `connect-src 'self' ${testnetConnectSources().join(' ')}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

function withCsp(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${siteCsp()}">`;
  if (!html.includes('<meta charset="utf-8">')) throw new Error('page has no charset meta to anchor the CSP');
  return html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n    ${meta}`);
}

async function latestLedger(): Promise<{ ledger: number; unixSeconds: number } | null> {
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
  return siteIndexHtml({ styles, script: script.replace(/<\/(script)/gi, '<\\/$1'), repoUrl: REPO_URL });
}

async function main(): Promise<void> {
  const wasm = new Uint8Array(await readFile(WASM));
  const sha = wasmSha256Hex(wasm);
  const expected = (await readFile(`${WASM}.sha256`, 'utf8')).trim().split(/\s+/)[0];
  if (sha !== expected) throw new Error(`disburser.wasm sha256 ${sha} does not match its .sha256 file`);

  const [org, recipient, ledger] = await Promise.all([bundlePage('src/org'), bundlePage('src/recipient'), latestLedger()]);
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

  await mkdir(OUT, { recursive: true });
  const files: Array<[string, string | Uint8Array]> = [
    ['index.html', await indexHtml()],
    ['org.html', withCsp(embedConfig(org, testnetPanelConfig('hosted', sha, 'recipient.html')))],
    ['recipient.html', withCsp(embedConfig(recipient, recipientConfig))],
  ];
  for (const [name, body] of files) await writeFile(resolve(OUT, name), body);
  await copyFile(WASM, resolve(OUT, 'disburser.wasm'));
  await mkdir(resolve(OUT, 'img'), { recursive: true });
  let imageBytes = 0;
  for (const name of SITE_IMAGES) {
    await copyFile(resolve(SITE_SRC, 'img', name), resolve(OUT, 'img', name));
    imageBytes += (await stat(resolve(OUT, 'img', name))).size;
  }
  for (const [name, body] of files) console.log(`site/${name}: ${typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength} bytes`);
  console.log(`site/img: ${SITE_IMAGES.length} images, ${imageBytes} bytes`);
  console.log(`site/disburser.wasm: ${wasm.byteLength} bytes${ledger ? '' : ' (no ledger reference: Horizon unreachable at build time)'}`);
}

await main();
