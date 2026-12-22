/**
 * The demo site's landing page (site/index.html). Static and self-contained: inline style and
 * script, images from site/img, no fonts, CDNs or trackers. The build reads the published evidence once.
 */
import evidence from '../../docs/evidence.json';
import { PRODUCT_NAME, RECORDED_PAGE, SITE_URL } from '../core/brand';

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
  { label: 'One transaction creates the account and USDC trustline and credits 4.5 USDC', ...tx.opening },
  { label: 'Next payment of 1.75 USDC without a new recipient signature', ...tx.nextTranche },
  { label: '29 accounts opened and paid in one transaction', ...tx.batch29 },
  { label: 'A plain payment to a new address fails with op_no_destination', ...tx.todayFailed },
  { label: 'Farfield opens that same address and pays 1 USDC', ...tx.todayOpened },
  { label: 'The network refuses a repeat payment for the same tranche', ...tx['rejection.a'] },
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
  const readmeLink = repo ? `<p>${ext(`${repo}#try-it-yourself`, 'Instructions in the README')}</p>` : '';
  const txRows = EVIDENCE_TXS.map(
    (t) => `<li class="${t.status === 'FAILED' ? 'tx tx-failed' : 'tx'}"><span class="tx-label">${escape(t.label)}</span> ${ext(t.url, `<span class="visually-hidden">View transaction </span><code>${short(t.hash)}</code>`)}</li>`,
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
          <p class="eyebrow"><span class="badge">Testnet demo</span> Cash assistance on Stellar</p>
          <h1 id="hero-title">Put your phone in airplane mode.</h1>
          <p class="hero-lede">Register for aid over local Wi-Fi, even without a mobile signal. Your phone creates a key and shows a QR code. When the organisation reconnects, one Stellar transaction opens your account and pays you.</p>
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
            <p class="lede">During a payments pilot in Haiti, UNDP reported, the cellular network went down completely. A satellite terminal carried as a backup became the only connection, and every transaction still went through. ${escape(PRODUCT_NAME)} is for the registration visit without that backup. Another pilot there, announced in May 2026, planned satellite links for two municipalities.</p>
            <p class="sources">Sources: ${ext(SOURCES.haiti, 'UNDP, 19 February 2026')} · ${ext(SOURCES.fonkoze, 'Mercy Corps Ventures and Fonkoze, 19 May 2026')}</p>
            <p>Today, a person following the ${ext(SOURCES.sdp, 'Stellar Disbursement Platform’s SMS registration flow')} needs three things at once:</p>
            <ul class="needs" aria-label="What the SMS flow needs">
              <li>a signal</li>
              <li>a wallet app</li>
              <li>an SMS code</li>
            </ul>
            <p class="needs-after">With ${escape(PRODUCT_NAME)}, the phone connects directly to the field officer’s laptop over local Wi-Fi.</p>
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
                  alt="Recipient page: a large registration QR code and the four-digit code 7607 to show the officer.">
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
                  alt="Officer view: ask the recipient whether the code is 7607; what the recipient signed: accept USDC, amount none, sender none, organisation contract none.">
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
                  <source media="(max-width: 48rem)" srcset="img/shot-compare-card.webp" width="616" height="356">
                  <img src="img/shot-compare.webp" width="1296" height="616" loading="lazy"
                    alt="Comparison in the panel: today’s path failed on the ledger with op_no_destination; Farfield created the account and trustline and credited 37.42 USDC in one transaction.">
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
              <li><strong>Her phone creates the key offline.</strong> The officer gets a signed registration. She keeps the private backup.</li>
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
          <p class="section-lede">Register without a signal. Pay when you are back online. Check each payment on the ledger.</p>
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
              <p>Of 1,039 accounts opened by one mainnet funder, 538 received a payment from the distribution accounts we identified. The other 501 (48%) received none from those sources. Farfield opens an account with its first payment.</p>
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
            <li class="gain-cost">
              <p class="gain-figure">≈${batchCost} XLM</p>
              <p class="gain-head">test network fee per new recipient</p>
              <p>The organisation paid this much per person in the 29-account batch of 18 December 2026. The next payment cost ≈${nextCost} XLM and required no return visit. Testnet’s prices rise with the data it stores, so a live run today can cost many times more.</p>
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
          <p class="section-lede">The ${recordedDate} run checked the offline signature locally. Explore the payments and rejections on Stellar testnet, plus a separate 29-account batch measurement.</p>
          <ul class="txs">
            ${txRows}
          </ul>
          ${evidenceLink}
        </div>
      </section>

      <section id="try" class="band band-try" aria-labelledby="try-title">
        <div class="wrap">
          <h2 id="try-title">Try it today.</h2>
          <ol class="try-links">
            <li>
              <a class="try-card try-primary" href="org.html">
                <span class="try-name">Organisation panel</span>
                <span class="try-what">Start a demo organisation, attest a registration and compare its first payment with today’s path.</span>
                <span class="try-arrow" aria-hidden="true">&rarr;</span>
              </a>
            </li>
            <li>
              <a class="try-card" href="recipient.html">
                <span class="try-name">Recipient page</span>
                <span class="try-what">Create a key, save the private backup card and show your registration QR.</span>
                <span class="try-arrow" aria-hidden="true">&rarr;</span>
              </a>
            </li>
          </ol>
          <p class="more"><a href="${RECORDED_PAGE}">Watch a recorded run</a>: the same screens with real testnet transactions, not live.</p>
          <div class="local">
            <h3>No phone? Two tabs</h3>
            <ol>
              <li>In the <a href="org.html">organisation panel</a>, choose <strong>Start a demo organisation</strong>.</li>
              <li>While it runs, open the <a href="recipient.html" target="_blank" rel="noopener">recipient page</a> in a second tab. Create a key, save the backup card and send the registration to the panel.</li>
              <li>Back in the panel, match the four digits and choose <strong>Attest</strong>.</li>
              <li>Compare with today’s path. A plain payment fails on the ledger, then one transaction opens the same address and pays it.</li>
            </ol>
          </div>
          <div class="local">
            <h3>With your phone and this site</h3>
            <ol>
              <li>On your phone, open the ${ext(`${SITE_URL}/recipient.html`, 'recipient page')} while online. The first visit needs internet. Wait for <strong>Ready offline on this phone</strong>.</li>
              <li>Turn on airplane mode and switch off Wi-Fi if it stays on. Close the tab and reopen the same address to try the page offline.</li>
              <li>Create a key and save the private backup card. Tick <strong>I saved my backup</strong> and choose <strong>Continue</strong>.</li>
              <li>With the phone still in airplane mode, leave the registration QR on screen. On your laptop, start a demo organisation in the <a href="org.html">HTTPS panel</a> and use <strong>Scan QR</strong> to scan it with the camera.</li>
            </ol>
          </div>
          <div class="local">
            <h3>Field setup, no internet at all</h3>
            <ol>
              <li>Install the dependencies and start <code>npm run kiosk</code> while the laptop is online. Set up the demo organisation and leave the kiosk running.</li>
              <li>Disconnect the internet but keep local Wi-Fi running. Put the phone in airplane mode, turn Wi-Fi back on, join the local network and open the kiosk address.</li>
              <li>Create a key, save the private backup card and show the registration QR to the officer.</li>
            </ol>
            ${readmeLink}
          </div>
          <p>After the registration reaches the panel, match the four digits, check the programme number and choose <strong>Attest</strong>. With the laptop online, follow the guide to the comparison, or select the row under <strong>Programme manager</strong> and choose <strong>Send selected</strong>. Once online, the open recipient page shows the payment by itself.</p>
          <p>For wallets, ${ext(repo ? `${repo}/blob/main/docs/TOKEN-FORMAT.md#issue-a-token-from-another-wallet` : '#wallets', 'generate an FF1 token')} with the recipient’s own key.</p>
        </div>
      </section>

      <section class="band band-light" aria-label="Technical details">
        <div class="wrap">
          <details class="tech">
            <summary>Technical details</summary>
            <div class="tech-body">
              <h3 id="wallets">Generate an FF1 token</h3>
              <p>The phone authorises <code>USDC_SAC.trust(recipient)</code> with no subcalls. The <code>FF1.</code> token carries a version, network tag, asset contract ID, recipient public key, nonce, expiration ledger and signature. It contains no amount, sender, organisation contract or spending permission.</p>
              <p>Sign the trust call with the recipient’s key and a recent ledger reference. Encode the 145-byte payload in uppercase base32 without padding, prepend <code>FF1.</code> and show the 236 characters as a registration QR. The officer can scan it or paste the token into the panel.</p>
              <h3>Why now</h3>
              <p>${ext(SOURCES.protocol, 'Protocol 26')} introduced ${ext(SOURCES.cap, 'CAP-73')}: a contract can fund a new account, request its trustline and pay it in the same transaction.</p>
              <h3>Fees observed on testnet</h3>
              <table class="fees">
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
              <h3>Mocked</h3>
              <p>The demo uses Circle TEST USDC and the SDF test anchor on Stellar testnet. The withdrawal form uses fictional data. There is no mainnet deployment, real money, bank transfer, cash delivery or MoneyGram connection. Programme numbers and the field scenario are fictional. No aid organisation operates the demo.</p>
              <h3>Roadmap</h3>
              <p>A mainnet pilot would need a programme partner and security review. A local anchor or MoneyGram agreement could let recipients collect cash. Local review of Kreyòl translations and field testing of CSV and Kobo imports would help teams register people in their own language and reuse existing lists.</p>
            </div>
          </details>
        </div>
      </section>
    </main>

    <footer class="foot">
      <div class="wrap">
        <p class="foot-name">${escape(PRODUCT_NAME)}</p>
        <p>Testnet demo with fictional names. Photographs are AI-generated illustrations. Every screen is from the working demo.</p>
      </div>
    </footer>
    <script>${script}</script>
  </body>
</html>
`;
}
