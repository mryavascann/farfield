/**
 * Static demo site in site/: index.html, org.html (organisation panel), recipient.html and
 * disburser.wasm. Relative links only, no server side: any static host works. Pages carry a
 * CSP meta tag that allows only the test-network services they call.
 */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { embedConfig } from '../server/kiosk-server';
import { PRODUCT_NAME, PRODUCT_TAGLINE } from '../src/core/brand';
import { TEST_ANCHOR, TESTNET, USDC, testnetConnectSources } from '../src/core/network';
import { wasmSha256Hex } from '../src/core/org-setup';
import { testnetPanelConfig } from '../src/org/config';
import { bundlePage, ROOT } from './lib/page';

const OUT = resolve(ROOT, 'site');
const WASM = resolve(ROOT, 'contracts/disburser/artifacts/disburser.wasm');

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

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function indexHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="icon" href="data:,">
    <title>${escape(PRODUCT_NAME)}</title>
    <style>
      :root { font: 100%/1.5 system-ui, sans-serif; color: #171717; background: #fff; }
      main { max-width: 40rem; margin: 0 auto; padding: 1rem; }
      .badge { display: inline-block; padding: 0.1rem 0.5rem; border: 2px solid #8a4b00; border-radius: 0.25rem; color: #8a4b00; font-size: 0.8rem; letter-spacing: 0.08em; }
      ul { padding-left: 1.25rem; }
      li { margin: 0.5rem 0; }
      a { display: inline-block; min-height: 44px; line-height: 44px; }
    </style>
  </head>
  <body>
    <main>
      <h1>${escape(PRODUCT_NAME)}</h1>
      <p>${escape(PRODUCT_TAGLINE)}</p>
      <ul>
        <li><a href="org.html">Organisation panel</a></li>
        <li><a href="recipient.html">Recipient page</a></li>
      </ul>
      <p><span class="badge">TESTNET</span> Stellar test network only. Keys are made in your browser; no real money.</p>
    </main>
  </body>
</html>
`;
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
    ['index.html', indexHtml()],
    ['org.html', withCsp(embedConfig(org, testnetPanelConfig('hosted', sha, 'recipient.html')))],
    ['recipient.html', withCsp(embedConfig(recipient, recipientConfig))],
  ];
  for (const [name, body] of files) await writeFile(resolve(OUT, name), body);
  await copyFile(WASM, resolve(OUT, 'disburser.wasm'));
  for (const [name, body] of files) console.log(`site/${name}: ${typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength} bytes`);
  console.log(`site/disburser.wasm: ${wasm.byteLength} bytes${ledger ? '' : ' (no ledger reference: Horizon unreachable at build time)'}`);
}

await main();
