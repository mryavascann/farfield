/**
 * The example report (site/report.html): what the app's payment export holds, for a programme with invented
 * people and real testnet transactions. Static and without a script: nothing is read from the address, and
 * the file is the one the build made with the app's own export.
 */
import { PRODUCT_NAME, RECORDED_PAGE } from '../core/brand';
import { TESTNET } from '../core/network';
import { displayUsdc } from '../org/model';
import { APP_PAGE, DETAILS_PAGE, escape, ext, txLink } from './html';
import { headOf } from './page';
import { exampleLabel } from './recorded';
import type { ReportFacts, ReportRow } from './report-facts';

/** An amount as accounts write it: with cents, and with more places only where it has them. */
const money = (stroops: bigint) => {
  const [whole = '0', places = ''] = displayUsdc(stroops).split('.');
  return `${Number(whole).toLocaleString('en-US')}.${places.padEnd(2, '0')}`;
};
const NTH = ['First', 'Second', 'Third'];
const nth = (tranche: number) => NTH[tranche - 1] ?? `No. ${tranche}`;
const moment = (closedAt: string) => new Date(closedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' });

const row = ({ ref, recipient, tranche, amount, closedAt, hash }: ReportRow) => `<tr><th scope="row">${escape(ref)}</th><td class="address" title="${recipient}">${recipient.slice(0, 4)}…${recipient.slice(-4)}</td><td class="nth">${nth(tranche)}<span class="narrow"> payment</span></td><td class="amount"><b>${money(amount)}</b><span class="narrow"> USDC</span></td><td class="closed"><time datetime="${closedAt}">${moment(closedAt)}</time><span class="narrow"> UTC</span></td><td class="tx">${txLink(`${TESTNET.explorerTxBase}${hash}`, hash)}</td></tr>`;

export function reportHtml({ styles, repoUrl, report }: { styles: string; repoUrl: string; report: ReportFacts }): string {
  const repo = repoUrl.replace(/\/+$/, '');
  const contract = TESTNET.explorerTxBase.replace(/tx\/$/, `contract/${report.contract}`);
  return `<!doctype html>
<html lang="en">
  <head>
    ${headOf(`Example payment report · ${PRODUCT_NAME}`, 'What the Farfield app exports after paying: one row per payment, with its time read from the Stellar test network. Fictional people, real testnet transactions.', styles)}
  </head>
  <body class="report"><p class="report-label">${escape(exampleLabel(report.rows.at(-1)!.closedAt))}</p>
    <a class="skip" href="#main">Skip to content</a>
    <header class="report-top">
      <a class="wordmark" href="index.html">${escape(PRODUCT_NAME)}</a>
      <a href="${APP_PAGE}">Open the app</a>
    </header>

    <main id="main">
      <div class="report-head">
        <h1 class="display">Payment report.</h1>
        <div class="take">
          <p>In a real programme this file stays with the organisation; no public link is made.</p>
          <a class="button" href="${report.fileName}" download>Download the CSV</a>
        </div>
      </div>
      <ul class="totals">
        <li><strong>${report.people}</strong><span>people paid</span></li>
        <li><strong>${report.payments}</strong><span>payments</span></li>
        <li><strong>${money(report.paid)}</strong><span>USDC paid</span></li>
        <li><strong>${money(report.left)}</strong><span>USDC left of ${ext(`${TESTNET.explorerTxBase}${report.deposit}`, `${money(report.deposited)} deposited`)}</span></li>
      </ul>
      <div class="rows">
        <table>
          <thead><tr><th scope="col">Programme number</th><th scope="col">Address</th><th scope="col">Payment</th><th scope="col" class="amount">Amount (USDC)</th><th scope="col">Ledger closed (UTC)</th><th scope="col">Transaction</th></tr></thead>
          <tbody>
            ${report.rows.map(row).join('\n            ')}
          </tbody>
        </table>
        <p class="proof">All payments came from ${ext(contract, 'one contract')}.${repo ? ` Every figure is counted from ${ext(`${repo}/tree/main/docs/ledger`, 'the kept ledger records')}.` : ''}</p>
      </div>
    </main>

    <footer class="end"><p class="wordmark">${escape(PRODUCT_NAME)}</p><p><a href="${DETAILS_PAGE}">How it works</a><a href="${RECORDED_PAGE}">Recorded run</a></p></footer>
  </body>
</html>
`;
}
