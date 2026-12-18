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
      :root {
        --c1: #f5f3ee; --c2: #12393d; --c3: #f28c28;
        --muted: #3f5e60; --line: #c3cac7; --band-muted: #c3cac7;
        --font-body: system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif;
        --font-head: "Avenir Next Condensed", "Bahnschrift SemiCondensed", "Roboto Condensed", "sans-serif-condensed", "Arial Narrow", system-ui, sans-serif;
        --font-code: ui-monospace, "SF Mono", "Cascadia Mono", "Roboto Mono", Menlo, Consolas, monospace;
        --gutter: max(1.25rem, calc((100% - 52rem) / 2));
        font: 100%/1.5 var(--font-body); color: var(--c2); background: var(--c1);
      }
      @supports (color: color-mix(in oklab, red, blue)) {
        :root {
          --muted: color-mix(in oklab, var(--c2) 80%, var(--c1));
          --line: color-mix(in oklab, var(--c2) 22%, var(--c1));
          --band-muted: color-mix(in oklab, var(--c1) 78%, var(--c2));
        }
      }
      *, *::before, *::after { box-sizing: border-box; }
      body { margin: 0; }
      header { padding: clamp(3rem, 12vh, 7rem) var(--gutter) clamp(2rem, 6vh, 3.5rem); background: var(--c2); color: var(--c1); }
      h1 { margin: 0; font: 700 clamp(3.5rem, 13vw, 7rem)/0.95 var(--font-head); font-stretch: condensed; letter-spacing: -0.01em; }
      header p { max-width: 34rem; margin: 1rem 0 0; color: var(--band-muted); font-size: clamp(1.1875rem, 3.2vw, 1.5rem); line-height: 1.35; }
      main { padding: 2.5rem var(--gutter) 4rem; }
      ul { list-style: none; margin: 0; padding: 0; border-top: 2px solid var(--c2); }
      li { border-bottom: 1px solid var(--line); }
      a { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 4.5rem; padding: 0.75rem 0; color: var(--c2); font: 700 clamp(1.25rem, 3.6vw, 1.625rem)/1.2 var(--font-body); text-decoration: none; }
      a span { flex: none; display: inline-grid; place-items: center; width: 3rem; height: 3rem; border: 2px solid var(--c2); border-radius: 4px; background: var(--c3); font-size: 1.375rem; }
      a:hover { text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 4px; }
      a:focus-visible { outline: 3px solid var(--c2); outline-offset: 3px; }
      .note { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.75rem; margin: 2rem 0 0; color: var(--muted); }
      .badge { display: inline-block; padding: 0.3rem 0.5rem 0.25rem 0.6rem; border: 2px solid var(--c2); border-radius: 4px; color: var(--c2); font: 700 0.8125rem/1 var(--font-code); letter-spacing: 0.14em; }
    </style>
  </head>
  <body>
    <header>
      <h1>${escape(PRODUCT_NAME)}</h1>
      <p>${escape(PRODUCT_TAGLINE)}</p>
    </header>
    <main>
      <ul>
        <li><a href="org.html">Organisation panel <span aria-hidden="true">&rarr;</span></a></li>
        <li><a href="recipient.html">Recipient page <span aria-hidden="true">&rarr;</span></a></li>
      </ul>
      <p class="note"><span class="badge">TESTNET</span> Stellar test network only. Keys are made in your browser; no real money.</p>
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
