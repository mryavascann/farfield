/**
 * site/recorded.html: one real run of the two-tab route, screen by screen, for when the live test
 * network cannot complete one. Static: the screens hold no scripts and the page calls no network.
 */
import { PRODUCT_NAME } from '../core/brand';
import { TESTNET } from '../core/network';

export interface RecordedStep {
  page: 'panel' | 'recipient';
  title: string;
  text: string;
  html: string;
  /** The parts of the screen this step is about, the last one above all. */
  focus?: string[];
  transactions: Array<{ hash: string; label: string }>;
}
export interface RecordedRun {
  recordedAt: string;
  site: string;
  contract: string;
  styles: Record<RecordedStep['page'], string>;
  steps: RecordedStep[];
}
/** What the kept ledger record of a transaction says, after it was checked. */
export interface RecordedOutcome { ledger: number; closedAt: string; successful: boolean }

const day = (recordedAt: string) => new Date(recordedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** Above the screens of the run. */
export const recordedLabel = (recordedAt: string) => `Recorded run, ${day(recordedAt)}. Real testnet transactions, not live.`;
/** Above a report of invented people. */
export const exampleLabel = (ranAt: string) => `Example programme, ${day(ranAt)}. Fictional people, real testnet transactions, not live.`;
/** Next to screens that are drawn again with the values of the run. */
export const valuesLabel = (recordedAt: string) => `Replay of a real test network run, ${day(recordedAt)}.`;

/** How far the clock on the screens is from UTC, read from a payment that a screen shows: its time as written and as data. */
function clockNote(steps: RecordedStep[]): string {
  const [, moment = '', shown = ''] = steps.map(({ html }) => /<time datetime="([^"]+)">([^<]+)</.exec(html)).find(Boolean) ?? [];
  const minutes = Math.round((Date.parse(`${shown} UTC`) - Date.parse(moment)) / 60_000);
  if (!minutes) return '';
  const [hours, rest] = [Math.floor(Math.abs(minutes) / 60), Math.abs(minutes) % 60];
  return `The screens show local time, UTC${minutes < 0 ? '−' : '+'}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''}. Ledger times are UTC.`;
}

export const recordedPolicy = () => "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
/** Nothing on a recorded screen can be reached with the keyboard; the page's style does the same for a pointer. */
const still = (html: string) => html.replace(/<(a|button|input|select|summary|textarea)(?=[\s>])/g, '<$1 tabindex="-1"');

export function recordedRunHtml(input: {
  run: RecordedRun; outcome: (hash: string) => RecordedOutcome; styles: string; script: string; repoUrl: string;
}): string {
  const { run, outcome, styles, script } = input;
  const repo = input.repoUrl.replace(/\/+$/, '');
  const steps = run.steps.map(({ page, title, text, html, focus, transactions }) => ({
    // The step that has an address of its own: recorded.html#approve.
    ...(html.includes('class="ask-code"') && { id: 'approve' }), page, title, text, focus, html: still(html),
    transactions: transactions.map(({ hash, label }) => {
      const { ledger, closedAt, successful } = outcome(hash);
      return {
        label, failed: !successful, ledger, time: `${closedAt.slice(11, 19)} UTC`,
        explorer: `${TESTNET.explorerTxBase}${hash}`, ...(repo ? { record: `${repo}/blob/main/docs/ledger/${hash}.json` } : {}), hash: `${hash.slice(0, 8)}…${hash.slice(-4)}`,
      };
    }),
  }));
  const note = clockNote(run.steps);
  const data = JSON.stringify({ styles: run.styles, steps }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${recordedPolicy()}">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="referrer" content="no-referrer">
    <meta name="theme-color" content="#f5ba4d">
    <link rel="icon" href="data:,">
    <title>Recorded run · ${escape(PRODUCT_NAME)}</title>
    <style>${styles}</style>
  </head>
  <body class="recorded">
    <p class="recorded-label" id="recorded-label">${escape(recordedLabel(run.recordedAt))}</p>
    <header class="recorded-top">
      <a class="wordmark" href="index.html">${escape(PRODUCT_NAME)}</a>
      <a href="org.html">Open the app</a>
    </header>
    <main>
      <section class="recorded-text" aria-labelledby="step-title">
        <p class="recorded-count" id="step-count"></p>
        <div aria-live="polite">
          <h1 id="step-title"></h1>
          <p id="step-text"></p>
        </div>
        <p class="recorded-nav">
          <button type="button" id="previous">Back</button>
          <button type="button" id="next">Next</button>
        </p>
        <ul class="recorded-txs" id="step-txs"></ul>${note && `
        <p class="recorded-note">${note}</p>`}
      </section>
      <figure class="recorded-screen">
        <figcaption id="screen-name"></figcaption>
        <iframe id="screen" sandbox="allow-same-origin" title="Recorded screen"></iframe>
      </figure>
    </main>
    <noscript><p>This page needs JavaScript to show the recorded screens.</p></noscript>
    <script type="application/json" id="run">${data}</script>
    <script>${script}</script>
  </body>
</html>
`;
}
