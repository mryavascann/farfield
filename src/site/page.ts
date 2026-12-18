/**
 * The demo site's landing page (site/index.html). Static and self-contained: inline style and
 * script, images from site/img, no fonts, CDNs or trackers. Facts on this page come from the
 * README and docs/EVIDENCE.md; keep them in step.
 */
import { PRODUCT_NAME } from '../core/brand';

export const SITE_IMAGES = [
  'road.webp',
  'road-800.webp',
  'hands-phone.webp',
  'field-table.webp',
  'shot-registration.webp',
  'shot-officer.webp',
  'shot-compare.webp',
  'shot-compare-card.webp',
  'shot-account.webp',
] as const;

export function siteIndexCsp(): string {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

const TX = 'https://stellar.expert/explorer/testnet/tx/';
const SOURCES = {
  haiti: 'https://innovation.eurasia.undp.org/digital-payments-that-work-under-real-constraints/',
  fonkoze: 'https://www.prosperglobalventures.com/blog/digital-cash-in-fragile-contexts-cash-transfers-in-stablecoins-for-vulnerable-women-in-rural-haiti',
  sdp: 'https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/overview',
  protocol: 'https://stellar.org/protocol-upgrades',
  cap: 'https://github.com/stellar/stellar-protocol/blob/master/core/cap-0073.md',
};

export const EVIDENCE_TXS = [
  { label: 'One transaction: account created, USDC trustline created, 4.5 USDC credited', hash: 'f46edc2600f40ceba34ee69850bdd8e60f95c911e63b76d71d9c3ae0f685a53e' },
  { label: 'Next payment, 1.75 USDC, with no new signature from the recipient', hash: 'cca9fd157d22cd192a063d0d4096c4799451f4acad1809e2708e8f243b5c4317' },
  { label: '29 accounts opened and paid in one transaction', hash: 'd7761f11b1c9a702d77f7211df6fbdbd55e0c7fa387f8c91970a076cd8789730' },
  { label: 'A plain payment to a new address fails: op_no_destination', hash: 'ab435fd3070999b9ca83bac96923f74e2b8da0cf4923d0ad7eca7e60a5d9912e', failed: true },
  { label: 'The same kind of address, opened and paid 1 USDC in one transaction', hash: '0a0720a4634940462be7ab555119a636e065e57f48fef91f0a284f4fc72a1a82' },
  { label: 'A payment sent twice is refused by the network', hash: '9d02eac3391fc0ab43692455835a74f39ac96935afe2ff75bb808e6e827c2032', failed: true },
] as const;

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ext = (href: string, text: string) => `<a href="${escape(href)}" rel="noopener noreferrer">${text}</a>`;
const short = (hash: string) => `${hash.slice(0, 8)}…${hash.slice(-6)}`;
const AI_LABEL = 'Illustration, AI-generated';

export interface SiteInput {
  styles: string;
  script: string;
  repoUrl: string;
}

export function siteIndexHtml({ styles, script, repoUrl }: SiteInput): string {
  const repo = repoUrl.replace(/\/+$/, '');
  const evidenceLink = repo ? `<p class="more">${ext(`${repo}/blob/main/docs/EVIDENCE.md`, 'Read the full recorded run')}</p>` : '';
  const localRun = repo
    ? `<div class="local">
          <h3>Run it locally</h3>
          <p>With Node.js 22.12 or newer: <code>npm install</code>, then <code>npm run demo</code> for the headless run, or <code>npm run kiosk</code> to register a real phone over local Wi-Fi.</p>
          <p>${ext(`${repo}#try-it-yourself`, 'Instructions in the README')}</p>
        </div>`
    : '';
  const txRows = EVIDENCE_TXS.map(
    (t) => `<li class="${'failed' in t ? 'tx tx-failed' : 'tx'}"><span class="tx-label">${escape(t.label)}</span> ${ext(TX + t.hash, `<span class="visually-hidden">View transaction </span><code>${short(t.hash)}</code>`)}</li>`,
  ).join('\n            ');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${siteIndexCsp()}">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="description" content="Register for cash assistance with the phone in airplane mode. The first payment opens the account on Stellar, in one transaction. Testnet demo.">
    <meta name="referrer" content="no-referrer">
    <link rel="icon" href="data:,">
    <link rel="preload" as="image" href="img/road.webp" imagesrcset="img/road-800.webp 800w, img/road.webp 1368w" imagesizes="100vw">
    <title>${escape(PRODUCT_NAME)} · Registration where the signal doesn't reach</title>
    <style>${styles}</style>
  </head>
  <body>
    <a class="skip" href="#main">Skip to content</a>
    <header class="top">
      <a class="wordmark" href="#top">${escape(PRODUCT_NAME)}</a>
      <nav aria-label="Sections">
        <a href="#problem">The problem</a>
        <a href="#how">How it works</a>
        <a href="#her-account">Her account</a>
        <a href="#organisations">For organisations</a>
        <a href="#evidence">Evidence</a>
        <a href="#try" class="nav-try">Try it</a>
      </nav>
    </header>

    <main id="main">
      <section id="top" class="hero" aria-labelledby="hero-title">
        <picture class="hero-photo">
          <img src="img/road.webp" srcset="img/road-800.webp 800w, img/road.webp 1368w" sizes="100vw" width="1368" height="768"
            alt="A dirt road winds along green mountain slopes at sunset towards a small village of tin-roofed houses in the valley." fetchpriority="high">
        </picture>
        <div class="hero-body">
          <p class="eyebrow"><span class="badge">TESTNET</span> Cash assistance on Stellar</p>
          <h1 id="hero-title">Put your phone in airplane mode.</h1>
          <p class="hero-lede">${escape(PRODUCT_NAME)} lets a person register for cash assistance where there is no signal. Her phone makes its own key and shows one QR code. When the organisation is back online, one transaction opens her account and pays her.</p>
          <p class="hero-actions">
            <a class="button-accent" href="#try">Try the demo</a>
            <a class="button-quiet" href="#how">See how it works</a>
          </p>
        </div>
        <p class="photo-label">${AI_LABEL}</p>
      </section>

      <section id="problem" class="band band-light" aria-labelledby="problem-title">
        <div class="wrap problem">
          <h2 id="problem-title">The signal is the hard part.</h2>
          <div class="problem-text">
            <p class="lede">Two Stellar cash-transfer pilots in Haiti had to bring satellite internet into the field.</p>
            <p class="sources">Sources: ${ext(SOURCES.haiti, 'UNDP, 19 February 2026')} · ${ext(SOURCES.fonkoze, 'Mercy Corps Ventures and Fonkoze, 19 May 2026')}</p>
            <p>Today, a person following the ${ext(SOURCES.sdp, 'Stellar Disbursement Platform’s SMS registration flow')} needs three things at once:</p>
            <ul class="needs" aria-label="What the SMS flow needs">
              <li>a signal</li>
              <li>a wallet app</li>
              <li>an SMS code</li>
            </ul>
            <p class="needs-after">On registration day, ${escape(PRODUCT_NAME)} needs none of them. The phone talks only to the field officer’s laptop, over local Wi-Fi.</p>
          </div>
        </div>
      </section>

      <section id="how" class="band band-light story" aria-labelledby="how-title">
        <div class="wrap">
          <h2 id="how-title">One visit, three moments.</h2>
          <p class="section-lede">Screens from the working demo on Stellar testnet.</p>
        </div>
        <div class="wrap story-body">
          <ol class="story-steps">
            <li class="story-step" id="step-phone">
              <div class="story-text">
                <p class="kicker">Offline · her phone</p>
                <h3>She opens one page. No internet needed.</h3>
                <p>The field officer’s laptop serves a single page over local Wi-Fi. Her phone creates a key, signs only “accept USDC” and shows a registration QR with a four-digit code.</p>
              </div>
              <figure class="story-figure shot-phone">
                <img src="img/shot-registration.webp" width="560" height="926" loading="lazy"
                  alt="Recipient page: a large registration QR code and the four-digit code 5057 to show the officer.">
                <figcaption>Recipient page, registration step</figcaption>
              </figure>
            </li>
            <li class="story-step" id="step-officer">
              <div class="story-text">
                <p class="kicker">Offline · the officer</p>
                <h3>The officer checks the code and what she signed.</h3>
                <p>The same four digits appear on the officer’s screen, with the exact scope of her signature: no amount, no sender, no spending permission. The officer attests the registration. Her phone can now be switched off.</p>
              </div>
              <figure class="story-figure shot-screen">
                <img src="img/shot-officer.webp" width="422" height="380" loading="lazy"
                  alt="Officer view: ask the recipient whether the code is 5057; what the recipient signed: accept USDC, amount none, sender none, organisation contract none.">
                <figcaption>Organisation panel, field officer</figcaption>
              </figure>
            </li>
            <li class="story-step" id="step-ledger">
              <div class="story-text">
                <p class="kicker">Online · one transaction</p>
                <h3>One transaction opens her account and pays her.</h3>
                <p>When the organisation reconnects, a single Stellar transaction creates her account, sets up its USDC trustline and credits the payment. If any part fails, all of it rolls back. A plain payment to the same new address fails on the ledger.</p>
              </div>
              <figure class="story-figure shot-screen">
                <picture>
                  <source media="(max-width: 48rem)" srcset="img/shot-compare-card.webp" width="616" height="290">
                  <img src="img/shot-compare.webp" width="1294" height="555" loading="lazy"
                    alt="Comparison in the panel: today’s path failed on the ledger with op_no_destination; Farfield created the account and trustline and credited 4.5 USDC in one transaction.">
                </picture>
                <figcaption>Organisation panel, comparison with today’s path</figcaption>
              </figure>
            </li>
          </ol>
        </div>
      </section>

      <section id="her-account" class="band band-dark" aria-labelledby="her-title">
        <div class="wrap her">
          <figure class="her-photo">
            <img src="img/hands-phone.webp" width="760" height="943" loading="lazy"
              alt="Two hands hold a smartphone with a softly lit screen; banana leaves and a tin roof are blurred in the evening light behind.">
            <figcaption>${AI_LABEL}</figcaption>
          </figure>
          <div class="her-text">
            <h2 id="her-title">Her key. Her account. Her money.</h2>
            <ul class="facts">
              <li><strong>The key stays on her phone.</strong> It is made there, offline, and never leaves. No one can spend the money for her.</li>
              <li><strong>She signs one thing.</strong> Permission for her account to accept USDC. No amount, no sender, no spending rights.</li>
              <li><strong>Her backup card brings it back.</strong> Twelve words and a private QR restore the account on another phone.</li>
              <li><strong>She decides where it goes.</strong> With internet, she can move the balance to another Stellar wallet or cash out through an anchor. The demo uses the SDF test anchor.</li>
              <li><strong>Later payments just arrive.</strong> No second visit and no new signature from her.</li>
            </ul>
            <figure class="her-shot">
              <img src="img/shot-account.webp" width="560" height="691" loading="lazy"
                alt="Online recipient page: balance 6.25 USDC, Move and Cash out buttons, and two received payments.">
              <figcaption>Recipient page online, after two payments</figcaption>
            </figure>
          </div>
        </div>
      </section>

      <section id="organisations" class="band band-light" aria-labelledby="org-title">
        <div class="wrap">
          <h2 id="org-title">For the programme team.</h2>
          <p class="section-lede">Register without a signal. Pay when you are back online. See every step on the ledger.</p>
          <div class="org-grid">
            <figure class="org-photo">
              <img src="img/field-table.webp" width="1200" height="805" loading="lazy"
                alt="A wooden table on a shaded veranda with a stack of blank forms, a pen, a small white Wi-Fi router and a closed laptop.">
              <figcaption>${AI_LABEL}</figcaption>
            </figure>
            <div class="org-bring">
              <h3>What you bring</h3>
              <ul>
                <li>A laptop running the field kiosk</li>
                <li>A local Wi-Fi network, such as a small router</li>
                <li>A connection later, to send the payments</li>
              </ul>
              <p class="note">On testnet, the panel sets up its own test keys, contract and test USDC for you.</p>
            </div>
          </div>
          <h3 class="gain-title">What you gain</h3>
          <ul class="gains">
            <li>
              <p class="gain-figure">1</p>
              <p class="gain-head">transaction per person</p>
              <p>Account, trustline and payment together. In mainnet samples of 100, 90 and 60 recipient accounts, today’s path took 2–3 transactions per person.</p>
            </li>
            <li>
              <p class="gain-figure">0</p>
              <p class="gain-head">accounts waiting empty</p>
              <p>The account opens with its first payment. In one mainnet distribution we reviewed, 48% of 1,039 accounts opened by one funding address received no payment from the identified distribution accounts.</p>
            </li>
            <li>
              <p class="gain-figure">29</p>
              <p class="gain-head">accounts in one transaction</p>
              <p>Measured on testnet. The panel splits larger selections into groups of at most 29.</p>
            </li>
            <li>
              <p class="gain-figure">3</p>
              <p class="gain-head">signatures, three decisions</p>
              <p>She accepts USDC, the officer attests the registration, the manager authorises the amount. The contract allows one address per claim and enforces opening limits and payment order.</p>
            </li>
          </ul>

          <div class="compare-table">
            <table>
              <caption>Each step for the person receiving support</caption>
              <thead>
                <tr><th scope="col">Step</th><th scope="col">Today (SMS invitation)</th><th scope="col">With ${escape(PRODUCT_NAME)}</th></tr>
              </thead>
              <tbody>
                <tr><th scope="row">Join</th><td data-label="Today">Receive an invitation by SMS</td><td data-label="With ${escape(PRODUCT_NAME)}">Open the officer’s local page</td></tr>
                <tr><th scope="row">Set up a wallet</th><td data-label="Today">Download the wallet and create an account</td><td data-label="With ${escape(PRODUCT_NAME)}">Create a key and save the private backup</td></tr>
                <tr><th scope="row">Verify</th><td data-label="Today">Enter an SMS code and verification details</td><td data-label="With ${escape(PRODUCT_NAME)}">Show the QR and compare the code with the officer</td></tr>
                <tr><th scope="row">Receive the payment</th><td data-label="Today">Wait for registration to finish and payment to arrive</td><td data-label="With ${escape(PRODUCT_NAME)}">The account opens with the payment when the manager sends it</td></tr>
                <tr><th scope="row">Next payments</th><td data-label="Today">No further registration</td><td data-label="With ${escape(PRODUCT_NAME)}">No further registration</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section id="evidence" class="band band-light" aria-labelledby="evidence-title">
        <div class="wrap">
          <h2 id="evidence-title">Check it on the ledger.</h2>
          <p class="section-lede">Recorded on Stellar testnet on 18 December 2026: eight of eight flows passed and were checked on Horizon. Each link opens the transaction in a block explorer.</p>
          <ul class="txs">
            ${txRows}
          </ul>
          ${evidenceLink}
        </div>
      </section>

      <section id="try" class="band band-try" aria-labelledby="try-title">
        <div class="wrap">
          <h2 id="try-title">Try it today, in your browser.</h2>
          <p class="section-lede">Open both pages in two tabs of the same browser. Keys are made in your browser; everything runs on testnet.</p>
          <ol class="try-links">
            <li>
              <a class="try-card try-primary" href="org.html">
                <span class="try-name">Organisation panel</span>
                <span class="try-what">Start a demo organisation, attest a registration and send the first payment.</span>
                <span class="try-arrow" aria-hidden="true">&rarr;</span>
              </a>
            </li>
            <li>
              <a class="try-card" href="recipient.html">
                <span class="try-name">Recipient page</span>
                <span class="try-what">Create a key, save the backup card and send the registration to the panel.</span>
                <span class="try-arrow" aria-hidden="true">&rarr;</span>
              </a>
            </li>
          </ol>
          ${localRun}
        </div>
      </section>

      <section class="band band-light" aria-label="Technical details">
        <div class="wrap">
          <details class="tech">
            <summary>Technical details</summary>
            <div class="tech-body">
              <h3>What the phone signs</h3>
              <p>The phone authorises <code>USDC_SAC.trust(recipient)</code> with no subcalls. The <code>FF1.</code> token carries a version, network tag, asset contract ID, recipient public key, nonce, expiration ledger and signature. It contains no amount, sender, organisation contract or spending permission.</p>
              <h3>Why now</h3>
              <p>${ext(SOURCES.protocol, 'Protocol 26')} introduced ${ext(SOURCES.cap, 'CAP-73')}: a contract can fund a new account, request its trustline and pay it in the same transaction.</p>
              <h3>Fees observed on testnet</h3>
              <table class="fees">
                <thead><tr><th scope="col">Action</th><th scope="col">Fee (stroops)</th></tr></thead>
                <tbody>
                  <tr><td>Single opening</td><td>1,738,568</td></tr>
                  <tr><td>Next payment</td><td>19,331</td></tr>
                  <tr><td>29 openings, per account</td><td>1,686,388</td></tr>
                  <tr><td>Move or anchor payment, paid by the recipient</td><td>100</td></tr>
                </tbody>
              </table>
              <p>One XLM equals 10,000,000 stroops. Separately, the contract transfers 1.6 XLM to each new account: 1.5 XLM is the account and trustline reserve, 0.1 XLM pays her own network fees.</p>
              <h3>Testnet only</h3>
              <p>Circle TEST USDC and the SDF test anchor. No mainnet deployment, real funds, live programme or MoneyGram integration.</p>
            </div>
          </details>
        </div>
      </section>
    </main>

    <footer class="foot">
      <div class="wrap">
        <p class="foot-name">${escape(PRODUCT_NAME)}</p>
        <p><span class="badge">TESTNET</span> Testnet demo. No real funds.</p>
        <p>Names, programme numbers and the field scenario are fictional. No organisation operates this demo.</p>
        <p>Photographs on this page are illustrations, AI-generated. Screens are from the demo.</p>
      </div>
    </footer>
    <script>${script}</script>
  </body>
</html>
`;
}
