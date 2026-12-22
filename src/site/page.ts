/**
 * The demo site's landing page (site/index.html). Static and self-contained: inline style, fonts and
 * script, images from site/img, no CDNs or trackers. The build reads the published evidence and the
 * recorded run once. The visit at the top is in visit.ts; this file holds the sections after it.
 */
import evidence from '../../docs/evidence.json';
import { PRODUCT_NAME, RECORDED_PAGE, SITE_URL } from '../core/brand';
import { copy as phoneCopy } from '../recipient/strings';
import { AI_LABEL, bytesQr, escape, ext, qrSymbol, sky, SKY_WIDTH, skySizes, txLink } from './html';
import type { Story } from './story';
import { visitHtml, visitSymbols } from './visit';

/** What a phone shows. These are stored for offline use together with the pages. */
export const PHONE_IMAGES = [
  'valley-evening-phone.webp',
  'valley-night-phone.webp',
  'valley-morning-phone.webp',
  'hand.webp',
  'table-phone.webp',
  'hold.webp',
  'hold-front.webp',
  'team-table.webp',
] as const;
/** The same photographs for larger windows, loaded only there. */
export const LARGE_IMAGES = [
  'valley-evening-1440.webp',
  'valley-evening.webp',
  'valley-night-1440.webp',
  'valley-night.webp',
  'valley-morning-1440.webp',
  'valley-morning.webp',
  'table.webp',
] as const;
export const SITE_IMAGES = [...PHONE_IMAGES, ...LARGE_IMAGES] as const;

export function siteIndexCsp(): string {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "img-src 'self' data:",
    'font-src data:',
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

const SOURCES = {
  haiti: 'https://innovation.eurasia.undp.org/digital-payments-that-work-under-real-constraints/',
  fonkoze: 'https://www.prosperglobalventures.com/blog/digital-cash-in-fragile-contexts-cash-transfers-in-stablecoins-for-vulnerable-women-in-rural-haiti',
  sdp: 'https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/overview',
  protocol: 'https://stellar.org/protocol-upgrades',
  cap: 'https://github.com/stellar/stellar-protocol/blob/master/core/cap-0073.md',
};

const tx = evidence.transactions;
const payments: Partial<Record<string, { feeStroops: number | null }>> = tx;
const recordedDate = new Date(evidence.startedAt).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
const fee = (stroops: number | null, count = 1) =>
  stroops === null ? 'Unreported' : Math.floor(stroops / count).toLocaleString('en-US');
const batchCost = (tx.batch29.feeStroops / 29 / 10_000_000).toFixed(2);
const nextCost = (tx.nextTranche.feeStroops / 10_000_000).toFixed(3);

export const EVIDENCE_TXS = [
  { result: 'Opened', label: 'One transaction creates the account and USDC trustline and credits 4.5 USDC', ...tx.opening },
  { result: 'Paid', label: 'Next payment of 1.75 USDC without a new recipient signature', ...tx.nextTranche },
  { result: '29 opened', label: '29 accounts opened and paid in one transaction', ...tx.batch29 },
  { result: 'Refused', label: 'A plain payment to a new address fails with op_no_destination', ...tx.todayFailed },
  { result: 'Opened', label: 'Farfield opens that same address and pays 1 USDC', ...tx.todayOpened },
  { result: 'Refused', label: 'The network refuses a repeat payment for the same tranche', ...tx['rejection.a'] },
] as const;

/** Local Wi-Fi keeps on one line. */
const WIFI = '<span class="nowrap">Wi-Fi</span>';
const DESCRIPTION = 'Register for cash support with the phone in airplane mode. The first payment opens the account on Stellar, in one transaction. Testnet demo.';

const STEPS = [
  ['Join', 'Receive an invitation by SMS', 'Open the officer’s local page'],
  ['Set up a wallet', 'Download the wallet and create an account', 'Create a key and save the private backup'],
  ['Verify', 'Enter an SMS code and verification details', 'Show the QR and compare the code with the officer'],
  ['Receive the payment', 'Wait for registration to finish and payment to arrive', 'The account opens with the payment when the manager sends it'],
  ['Next payments', 'No further registration', 'No further registration'],
] as const;

export interface SiteInput {
  styles: string;
  script: string;
  repoUrl: string;
  story: Story;
}

export function siteIndexHtml({ styles, script, repoUrl, story }: SiteInput): string {
  const repo = repoUrl.replace(/\/+$/, '');
  const evidenceLink = repo ? `<p>${ext(`${repo}/blob/main/docs/EVIDENCE.md`, 'Read the full recorded run')}</p>` : '';
  const readmeLink = repo ? `<p>${ext(`${repo}#try-it-yourself`, 'Instructions in the README')}</p>` : '';
  const phonePage = `${SITE_URL}/recipient.html`;
  const name = escape(PRODUCT_NAME);
  const checks = EVIDENCE_TXS.map(
    ({ status, result, label, url, hash }) => `<li${status === 'FAILED' ? ' class="refused"' : ''}><strong>${result}</strong><span>${escape(label)}</span>${txLink(url, hash)}</li>`,
  ).join('\n        ');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${siteIndexCsp()}">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="description" content="${DESCRIPTION}">
    <meta name="referrer" content="no-referrer">
    <link rel="icon" href="data:,">
    <link rel="preload" as="image" href="img/valley-evening-phone.webp" media="(max-aspect-ratio: 3/4)" fetchpriority="high">
    <link rel="preload" as="image" href="img/valley-evening-1440.webp" imagesrcset="${skySizes('valley-evening')}" imagesizes="${SKY_WIDTH}" media="(min-aspect-ratio: 301/400)" fetchpriority="high">
    <title>${name} · Registration where the signal doesn’t reach</title>
    <style>${styles}</style>
    <noscript><style>.phone[data-screen] .welcome,.phone[data-screen] .status.bars,.switch,.cue,.moment-key .cue,button.button,button.attest{display:none!important}.phone[data-screen] .registration,.phone[data-screen] .airplane{visibility:visible;opacity:1}.stand-in{display:inline-flex!important}@media (max-aspect-ratio:3/4){.scene-table,.scene-ledger{--strip:56px}}</style></noscript>
  </head>
  <body>
    <svg hidden aria-hidden="true">
      ${visitSymbols(story)}
      ${qrSymbol('phone-qr', bytesQr(phonePage))}
    </svg>
    <a class="skip" href="#main">Skip to content</a>
    <header class="bar" id="bar">
      <a class="wordmark" href="#top">${name}</a>
      <p class="badge">Testnet demo</p>
      <nav aria-label="Sections">
        <a href="#visit">The visit</a>
        <a href="#account">Her account</a>
        <a href="#programmes">For programmes</a>
        <a href="#ledger">On the ledger</a>
        <a href="#try">Try it</a>
      </nav>
    </header>

    <main id="main">
    ${visitHtml(story)}

    <section class="section signal" id="signal" aria-labelledby="signal-title">
      <div>
        <h2 class="display" id="signal-title">The signal is the hard part.</h2>
        <p>During a payments pilot in Haiti, UNDP reported, the cellular network went down completely. A satellite terminal carried as a backup became the only connection, and every transaction still went through.</p>
        <p>${name} is for the registration visit without that backup. Another pilot there, announced in May 2026, planned satellite links for two municipalities.</p>
        <p class="sources">Sources: ${ext(SOURCES.haiti, 'UNDP, 19 February 2026')} ${ext(SOURCES.fonkoze, 'Mercy Corps Ventures and Fonkoze, 19 May 2026')}</p>
      </div>
      <div>
        <p class="today">Today, a person following the ${ext(SOURCES.sdp, 'Stellar Disbursement Platform’s SMS registration flow')} needs three things at once:</p>
        <ul class="needs" aria-label="What the SMS flow needs"><li><span>a signal</span></li><li><span>a wallet app</span></li><li><span>an SMS code</span></li></ul>
        <p class="instead">With ${name}, the phone connects directly to the field officer’s laptop over local ${WIFI}.</p>
      </div>
    </section>

    <section class="account-section" id="account" aria-labelledby="account-title">
      <div class="held behind"><img src="img/hold.webp" width="1160" height="1440" loading="lazy" alt="Two hands hold a smartphone. Behind, banana leaves and a tin roof are blurred in the evening light."></div>
      <h2 class="display" id="account-title">Her key.<br> Her account.<br> Her money.</h2>
      <div class="held" aria-hidden="true"><img src="img/hold-front.webp" width="1160" height="1440" loading="lazy" alt=""></div>
      <ul class="facts">
        <li><b>Her phone creates the key offline.</b> The officer gets a signed registration. She keeps the private backup.</li>
        <li><b>Her backup card brings it back.</b> Twelve words and a private QR restore the account on another phone.</li>
        <li><b>She decides where it goes.</b> With internet, she can move the balance to another Stellar wallet or cash out through an anchor. The demo uses the SDF test anchor.</li>
        <li><b>Later payments just arrive.</b> No second visit and no new signature from her.</li>
      </ul>
      <div class="signs"><h3>She signs one thing.</h3><dl><div class="yes"><dt>Accept USDC</dt><dd class="tick"><span class="visually-hidden">yes</span></dd></div><div><dt>Amount</dt><dd>none</dd></div><div><dt>Sender</dt><dd>none</dd></div><div><dt>Spending rights</dt><dd>none</dd></div></dl></div>
      <p class="photo-label">${AI_LABEL}</p>
    </section>

    <section id="programmes" aria-labelledby="programmes-title">
      <div class="team">
        <img src="img/team-table.webp" width="1760" height="1181" loading="lazy" alt="A wooden table on a shaded veranda with a stack of blank forms, a pen, a small white Wi-Fi router and a closed laptop.">
        <h2 class="display" id="programmes-title">For the programme team.</h2>
        <p class="first">Register without a signal. Pay when you are back online. Check each payment on the ledger.</p>
        <ul class="bring" aria-label="What you bring">
          <li class="bring-laptop">A laptop running the field kiosk</li>
          <li class="bring-network">A local ${WIFI} network, such as a small router</li>
          <li class="bring-connection">A connection later, to send the payments</li>
        </ul>
        <p class="photo-label">${AI_LABEL}</p>
      </div>
      <div class="section gains">
        <ul class="figures">
          <li><strong>1</strong><h3>transaction per person</h3><p>Account, trustline and payment together. In mainnet samples of 100, 90 and 60 recipient accounts, today’s path took 2–3 transactions per person.</p></li>
          <li><strong>0</strong><h3>accounts waiting empty</h3><p>Of 1,039 accounts opened by one mainnet funder, 538 received a payment from the distribution accounts we identified. The other 501 (48%) received none from those sources. ${name} opens an account with its first payment.</p></li>
          <li><strong>29</strong><h3>accounts in one transaction</h3><p>Measured on testnet. The panel splits larger selections into groups of at most 29.</p></li>
          <li><strong>3</strong><h3>signatures, three decisions</h3><p>She accepts USDC, the officer attests the registration, the manager authorises the amount. The contract allows one address per claim and enforces opening limits and payment order.</p></li>
        </ul>
        <div class="cost"><strong>≈${batchCost} XLM</strong><div><h3>test network fee per new recipient</h3><p>The organisation paid this much per person in the <span class="nowrap">29-account</span> batch of 18 December 2026. The next payment cost ≈${nextCost} XLM and required no return visit. Testnet’s prices rise with the data it stores, so a live run today can cost many times more.</p></div></div>
        <details class="each-step"><summary>Each step for the person receiving support, today and with ${name}</summary>
          <table>
            <thead><tr><th scope="col">Step</th><th scope="col">Today (SMS invitation)</th><th scope="col">With ${name}</th></tr></thead>
            <tbody>
              ${STEPS.map(([step, today, here]) => `<tr><th scope="row">${step}</th><td data-label="Today">${today}</td><td data-label="With ${name}">${here}</td></tr>`).join('\n              ')}
            </tbody>
          </table>
        </details>
      </div>
    </section>

    <section class="section ledger-section" id="ledger" aria-labelledby="ledger-title">
      <div>
        <h2 class="display" id="ledger-title">Check it on the ledger.</h2>
        <p class="intro">The ${recordedDate} run checked the offline signature locally. Explore the payments and rejections on Stellar testnet, plus a separate <span class="nowrap">29-account</span> batch measurement.</p>
        ${evidenceLink}
      </div>
      <ol class="checks">
        ${checks}
      </ol>
    </section>

    <section id="try" aria-labelledby="try-title">
      <div class="try-top">
        ${sky('valley-night', '')}
        <h2 class="sky" id="try-title"><span class="title"><small>Try it</small> on your <br class="tall">phone</span></h2>
        <div class="try-body">
          <div>
            <a class="button open-here" href="recipient.html">Open the recipient page</a>
            <ol class="steps">
              <li>Open the page while online. Wait for <b>Ready offline on this phone</b>.</li>
              <li>Turn on airplane mode and switch off ${WIFI} if it stays on. Reopen the page.</li>
              <li>Create a key and save the private backup card.</li>
            </ol>
          </div>
          <div class="qr-card"><svg viewBox="0 0 100 100" role="img" aria-label="QR code that opens ${escape(phonePage.replace('https://', ''))}"><use href="#phone-qr"/></svg><p>Scan with your phone</p></div>
          <ul class="links">
            <li><a href="org.html"><span class="name">Organisation panel</span> Start a demo organisation, attest a registration and compare its first payment with today’s path.</a></li>
            <li><a href="recipient.html"><span class="name">Recipient page</span> Create a key, save the private backup card and show your registration QR.</a></li>
            <li><a href="${RECORDED_PAGE}"><span class="name">Recorded run</span> One real run, screen by screen, with its testnet transactions. Not live.</a></li>
          </ul>
        </div>
        <p class="photo-label">${AI_LABEL}</p>
      </div>
      <div class="routes">
        <div class="routes-grid">
          <div class="route">
            <h3>No phone? Two tabs</h3>
            <ol>
              <li>In the <a href="org.html">organisation panel</a>, choose <b>Start a demo organisation</b>.</li>
              <li>While it runs, open the <a href="recipient.html" target="_blank" rel="noopener">recipient page</a> in a second tab. Create a key, save the backup card and send the registration to the panel.</li>
              <li>Back in the panel, match the four digits and choose <b>Attest</b>.</li>
              <li>Compare with today’s path. A plain payment fails on the ledger, then one transaction opens the same address and pays it.</li>
            </ol>
          </div>
          <div class="route">
            <h3>With your phone and this site</h3>
            <ol>
              <li>On your phone, open the ${ext(phonePage, 'recipient page')} while online. The first visit needs internet. Wait for <b>Ready offline on this phone</b>.</li>
              <li>Turn on airplane mode and switch off ${WIFI} if it stays on. Close the tab and reopen the same address to try the page offline.</li>
              <li>Create a key and save the private backup card. Tick <b>I saved my backup</b> and choose <b>Continue</b>.</li>
              <li>With the phone still in airplane mode, leave the registration QR on screen. On your laptop, start a demo organisation in the <a href="org.html">HTTPS panel</a> and use <b>Scan QR</b> to scan it with the camera.</li>
            </ol>
          </div>
          <div class="route">
            <h3>Field setup, no internet at all</h3>
            <ol>
              <li>Install the dependencies and start <code>npm run kiosk</code> while the laptop is online. Set up the demo organisation and leave the kiosk running. On testnet, the panel sets up its own test keys, contract and test USDC.</li>
              <li>Disconnect the internet but keep local Wi-Fi running. Put the phone in airplane mode, turn ${WIFI} back on, join the local network and open the kiosk address.</li>
              <li>Create a key, save the private backup card and show the registration QR to the officer.</li>
            </ol>
            ${readmeLink}
          </div>
        </div>
        <p>After the registration reaches the panel, match the four digits, check the programme number and choose <b>Attest</b>. With the laptop online, follow the guide to the comparison, or select the row under <b>Programme manager</b> and choose <b>Send selected</b>. Once online, a recipient page opened from this site shows the payment by itself. After the field setup, <a href="recipient.html">open it here</a> and choose <b>${phoneCopy.restore}</b>.</p>
        <p>For wallets, ${ext(repo ? `${repo}/blob/main/docs/TOKEN-FORMAT.md#issue-a-token-from-another-wallet` : '#wallets', 'generate an FF1 token')} with the recipient’s own key.</p>
      </div>
    </section>

    <section class="tech" aria-label="Technical details">
      <details>
        <summary>Technical details</summary>
        <div class="tech-body">
          <div>
            <h3 id="wallets">Generate an FF1 token</h3>
            <p>The phone authorises <code>USDC_SAC.trust(recipient)</code> with no subcalls. The <code>FF1.</code> token carries a version, network tag, asset contract ID, recipient public key, nonce, expiration ledger and signature. It contains no amount, sender, organisation contract or spending permission.</p>
            <p>Sign the trust call with the recipient’s key and a recent ledger reference. Encode the 145-byte payload in uppercase base32 without padding, prepend <code>FF1.</code> and show the 236 characters as a registration QR. The officer can scan it or paste the token into the panel.</p>
            <h3>Why now</h3>
            <p>${ext(SOURCES.protocol, 'Protocol 26')} introduced ${ext(SOURCES.cap, 'CAP-73')}: a contract can fund a new account, request its trustline and pay it in the same transaction. If any part fails, all of it rolls back.</p>
            <h3>Mocked</h3>
            <p>The demo uses Circle TEST USDC and the SDF test anchor on Stellar testnet. The withdrawal form uses fictional data. There is no mainnet deployment, real money, bank transfer, cash delivery or MoneyGram connection. Programme numbers and the field scenario are fictional. No aid organisation operates the demo.</p>
          </div>
          <div>
            <h3>Fees observed on testnet</h3>
            <table>
              <thead><tr><th scope="col">Action</th><th scope="col">Fee (stroops)</th></tr></thead>
              <tbody>
                <tr><td>Single opening</td><td>${fee(tx.opening.feeStroops)}</td></tr>
                <tr><td>Next payment</td><td>${fee(tx.nextTranche.feeStroops)}</td></tr>
                <tr><td>29 openings, per account</td><td>${fee(tx.batch29.feeStroops, 29)}</td></tr>
                <tr><td>Move with the XLM fee share</td><td>${fee(tx.moveWithFeeShare.feeStroops)}</td></tr>
                <tr><td>Move without the fee share</td><td>${fee(tx.moveWithoutFeeShare.feeStroops)}</td></tr>
                ${payments.cashOut ? `<tr><td>Payment to the test anchor</td><td>${fee(payments.cashOut.feeStroops)}</td></tr>` : ''}
              </tbody>
            </table>
            <p>One XLM equals 10,000,000 stroops. Separately, the contract transfers 1.6 XLM to each new account: 1.5 XLM is the account and trustline reserve, 0.1 XLM pays her own network fees.</p>
            <h3>Roadmap</h3>
            <p>A mainnet pilot would need a programme partner and security review. A local anchor or MoneyGram agreement could let recipients collect cash. Local review of Kreyòl translations and field testing of CSV and Kobo imports would help teams register people in their own language and reuse existing lists.</p>
          </div>
        </div>
      </details>
    </section>
    </main>

    <footer class="end"><p class="wordmark">${name}</p><p>Testnet demo with fictional names. Photographs are AI-generated illustrations. The phone and laptop screens are redrawn from the working demo, with values from the recorded run.</p></footer>
    <script>${script}</script>
  </body>
</html>
`;
}
