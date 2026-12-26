/**
 * The details page (site/details.html): everything behind the story, for whoever wants to check it.
 * Sources, figures, real transactions, the ways to try it and the technical part. Headings are short;
 * the long text is in parts that open. The build reads the published evidence once.
 */
import evidence from '../../docs/evidence.json';
import { PRODUCT_NAME, RECORDED_PAGE, SITE_URL } from '../core/brand';
import { TESTNET } from '../core/network';
import { copy as phoneCopy, strings as phoneLanguages } from '../recipient/strings';
import { APP_PAGE, escape, ext, foot, REPORT_PAGE, short, topBar, txLink } from './html';
import { headOf, type SiteInput } from './page';
import { APPROVE } from './visit';

const SOURCES = {
  haiti: 'https://innovation.eurasia.undp.org/digital-payments-that-work-under-real-constraints/',
  fonkoze: 'https://www.prosperglobalventures.com/blog/digital-cash-in-fragile-contexts-cash-transfers-in-stablecoins-for-vulnerable-women-in-rural-haiti',
  sdp: 'https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/overview',
  protocol: 'https://stellar.org/protocol-upgrades',
  cap: 'https://github.com/stellar/stellar-protocol/blob/master/core/cap-0073.md',
};

const tx = evidence.transactions;
const payments: Partial<Record<string, { feeStroops: number | null }>> = tx;
const day = (moment: string) => new Date(moment).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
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

/** A line that a transaction shows: the link says what it opens, and to a screen reader also for which line. */
const shownBy = (what: string, { url, hash }: { url: string; hash: string }) =>
  [what, `<a href="${escape(url)}" title="Transaction ${short(hash)}" rel="noopener noreferrer">See the transaction<span class="visually-hidden">: ${what}</span></a>`] as const;
/** What anybody can check now, each with the one thing that shows it. */
const WORKS = [
  [`Sign-up with no signal, in ${Object.keys(phoneLanguages).length} languages`, '<a href="recipient.html">Open the page</a>'],
  shownBy('Account, trustline and first payment in one transaction', tx.opening),
  shownBy('29 accounts opened and paid together', tx.batch29),
  shownBy('Later payments without a new signature from the recipient', tx.nextTranche),
  ['Payment report as a CSV file', `<a href="${REPORT_PAGE}">See an example</a>`],
  shownBy('Cash-out payment to the SDF test anchor', tx.cashOut),
] as const;
/** The roadmap of the README, word for word. */
const NEXT = [
  ['Mainnet pilot', 'With a programme partner and an independent security review, test registration and first payments in the field.'],
  ['Local cash collection', 'With an agreement and tested withdrawal flow through a local anchor or MoneyGram, recipients could collect cash near home.'],
  ['Kreyòl', 'Have local speakers review the registration and recovery screens so recipients can use them in their own language.'],
  ['CSV and Kobo', 'Map and validate programme numbers before import so officers can reuse existing lists without retyping them.'],
] as const;

/** Local Wi-Fi keeps on one line. */
const WIFI = '<span class="nowrap">Wi-Fi</span>';

const TODAY = [
  ['Join', 'Receive an invitation by SMS', 'Open the officer’s local page'],
  ['Set up a wallet', 'Download the wallet and create an account', 'Create a key and save the private backup'],
  ['Verify', 'Enter an SMS code and verification details', 'Show the QR and compare the code with the officer'],
  ['Receive the payment', 'Wait for registration to finish and payment to arrive', 'The account opens with the payment when the manager sends it'],
  ['Next payments', 'No further registration', 'No further registration'],
] as const;

/** What the phone asks for before it shows the code, the same on every way. */
const KEY = `choose <b>${phoneCopy.createKey}</b>, save the private backup card, tick <b>${phoneCopy.backupSaved}</b> and choose <b>${phoneCopy.continue}</b>`;

/** A short line that opens into the long text. */
const more = (title: string, text: string, id = '') => `<details${id && ` id="${id}"`}><summary>${title}</summary><div class="more">${text}</div></details>`;

export function siteDetailsHtml({ styles, script, repoUrl, story }: SiteInput): string {
  const repo = repoUrl.replace(/\/+$/, '');
  const phonePage = `${SITE_URL}/recipient.html`;
  const name = escape(PRODUCT_NAME);
  /** The opening of the recorded run: the fee that the README gives too. */
  const openingCost = (story.paid.feeStroops / 10_000_000).toFixed(2);
  const pay = `Pay ${escape(story.amount)} USDC`;
  const check = (refused: boolean, result: string, label: string, url: string, hash: string) =>
    `<li${refused ? ' class="refused"' : ''}><strong>${result}</strong><span>${label}</span>${txLink(url, hash)}</li>`;
  const explorer = (hash: string) => `${TESTNET.explorerTxBase}${hash}`;

  return `<!doctype html>
<html lang="en">
  <head>
    ${headOf(`How it works · ${PRODUCT_NAME}`, 'How Farfield registers people without a signal and pays them in one Stellar transaction: sources, figures, transactions on testnet and the technical part.', styles)}
  </head>
  <body>
    <a class="skip" href="#main">Skip to content</a>
    ${topBar('details')}

    <main id="main">
    <section class="section how-it-works" id="top" aria-labelledby="how-title">
      <h1 class="display" id="how-title">How it works.</h1>
      <ol class="three">
        <li><h2>Register</h2><p>Her phone, with no signal.</p>
          ${more('What happens', `<p>The page is opened while online, or in the field it comes from the officer’s laptop over local ${WIFI}. Her phone makes its own key, offline. She saves a private backup, then signs one thing: her account may accept USDC. The screen shows a registration QR and four digits.</p>`)}</li>
        <li><h2>${APPROVE}</h2><p>The field officer, face to face.</p>
          ${more('What is checked', '<p>The officer compares the four digits on both screens and sees what she signed: no amount, no sender, no spending permission. Approving signs an attestation that links the programme number to her address. Her phone can now be switched off.</p>')}</li>
        <li><h2>Pay</h2><p>The programme manager, back online.</p>
          ${more('What is sent', `<p>One Stellar transaction opens her account and pays her. She paid nothing and signed nothing new. Once online, a recipient page opened from this site shows the payment by itself. After the field setup, <a href="recipient.html">open it here</a> and choose <b>${phoneCopy.restore}</b>. The next payment needs no visit.</p>`)}</li>
      </ol>
      <nav class="contents" aria-label="Contents"><a href="#signal">Why</a><a href="#account">Her account</a><a href="#programmes">For programmes</a><a href="#ledger">On the ledger</a><a href="#try">Try it</a><a href="#today">Works today</a><a href="#tech">Technical</a><a href="${RECORDED_PAGE}">Recorded run</a></nav>
    </section>

    <section class="section signal" id="signal" aria-labelledby="signal-title">
      <div>
        <h2 class="display" id="signal-title">The signal is the hard part.</h2>
        ${more('What happened in Haiti', `<p>During a payments pilot in Haiti, UNDP reported, the cellular network went down completely. A satellite terminal carried as a backup became the only connection.</p>
        <p>${name} is for the registration visit without that backup. Another pilot there, announced in May 2026, planned satellite links for two municipalities.</p>
        <p class="sources">Sources: ${ext(SOURCES.haiti, 'UNDP, 19 February 2026')} ${ext(SOURCES.fonkoze, 'Mercy Corps Ventures and Fonkoze, 19 May 2026')}</p>`)}
      </div>
      <div>
        <p class="today">Today, the ${ext(SOURCES.sdp, 'Stellar Disbursement Platform’s SMS registration flow')} needs three things at once:</p>
        <ul class="needs" aria-label="What the SMS flow needs"><li><span>a signal</span></li><li><span>a wallet app</span></li><li><span>an SMS code</span></li></ul>
        <p class="instead">With ${name}, the phone connects directly to the field officer’s laptop over local ${WIFI}.</p>
      </div>
    </section>

    <section class="account-section" id="account" aria-labelledby="account-title">
      <div class="held behind"><img src="img/hold.webp" width="1160" height="1440" loading="lazy" alt="Two hands hold a smartphone. Behind, banana leaves and a tin roof are blurred in the evening light."></div>
      <h2 class="display" id="account-title">Her key.<br> Her account.<br> Her money.</h2>
      <div class="held" aria-hidden="true"><img src="img/hold-front.webp" width="1160" height="1440" loading="lazy" alt=""></div>
      <div class="facts">
        ${more('Her phone creates the key offline.', '<p>The officer gets a signed registration. She keeps the private backup.</p>')}
        ${more('Her backup card brings it back.', '<p>Twelve words and a private QR restore the account on another phone.</p>')}
        ${more('She decides where it goes.', '<p>With internet, she can move the balance to another Stellar wallet or cash out through an anchor. The demo uses the SDF test anchor.</p>')}
        ${more('Later payments just arrive.', '<p>No second visit and no new signature from her.</p>')}
      </div>
      <div class="signs"><h3>She signs one thing.</h3><dl><div class="yes"><dt>Accept USDC</dt><dd class="tick"><span class="visually-hidden">yes</span></dd></div><div><dt>Amount</dt><dd>none</dd></div><div><dt>Sender</dt><dd>none</dd></div><div><dt>Spending rights</dt><dd>none</dd></div></dl></div>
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
      </div>
      <div class="section gains">
        <ul class="figures">
          <li><strong>1</strong><h3>transaction per person</h3></li>
          <li><strong>0</strong><h3>accounts waiting empty</h3></li>
          <li><strong>29</strong><h3>accounts in one transaction</h3></li>
          <li><strong>3</strong><h3>signatures, three decisions</h3></li>
          <li class="cost"><strong>≈${openingCost} XLM</strong><h3>test network fee per new recipient</h3></li>
        </ul>
        ${more('Where these numbers come from', `<dl class="measured">
          <div><dt>1 transaction per person</dt><dd>Account, trustline and payment together. In mainnet samples of 100, 90 and 60 recipient accounts, today’s path took 2–3 transactions per person.</dd></div>
          <div><dt>0 accounts waiting empty</dt><dd>Of 1,039 accounts opened by one mainnet funder, 538 received a payment from the distribution accounts we identified. The other 501 (48%) received none from those sources. ${name} opens an account with its first payment.</dd></div>
          <div><dt>29 accounts in one transaction</dt><dd>Measured on testnet. The app splits larger selections into groups of at most 29.</dd></div>
          <div><dt>3 signatures, three decisions</dt><dd>She accepts USDC, the officer approves the registration, the manager authorises the amount. The contract allows one address per claim and enforces opening limits and payment order.</dd></div>
          <div><dt>≈${openingCost} XLM per new recipient</dt><dd>The opening in the recorded run of ${day(story.receivedAt)} cost this much. In the <span class="nowrap">29-account</span> batch of 18 December 2026 it was ≈${batchCost} XLM per person. The next payment cost ≈${nextCost} XLM and required no return visit. Testnet’s prices move with the data it stores, so a live run can cost more or less.</dd></div>
        </dl>`)}
        ${more(`Each step, today and with ${name}`, `<table class="each-step">
            <thead><tr><th scope="col">Step</th><th scope="col">Today (SMS invitation)</th><th scope="col">With ${name}</th></tr></thead>
            <tbody>
              ${TODAY.map(([step, today, here]) => `<tr><th scope="row">${step}</th><td data-label="Today">${today}</td><td data-label="With ${name}">${here}</td></tr>`).join('\n              ')}
            </tbody>
          </table>`)}
      </div>
    </section>

    <section class="section ledger-section" id="ledger" aria-labelledby="ledger-title">
      <div>
        <h2 class="display" id="ledger-title">Check it on the ledger.</h2>
        <p class="intro">Real transactions on Stellar testnet.</p>
        ${more('About these transactions', `<p>The first two are the story’s own, recorded on ${day(story.receivedAt)}. The registration’s claim hash is <code>${escape(story.claimHash)}</code>; only this hash goes on the ledger.</p>
        <p>The others are from the run of ${day(evidence.startedAt)}, which checked the offline signature locally, plus a separate <span class="nowrap">29-account</span> batch measurement.</p>${repo ? `
        <p class="alone">${ext(`${repo}/blob/main/docs/EVIDENCE.md`, 'Read the full recorded run')}</p>` : ''}`)}
      </div>
      <ol class="checks">
        ${[
          check(true, 'Refused', `The story’s plain payment. It is not an account yet and has not accepted USDC: ${escape(story.refused.result)}`, explorer(story.refused.hash), story.refused.hash),
          check(false, 'Paid', `The same address, seconds later: ${story.effects.map(escape).join(', ')}`, explorer(story.paid.hash), story.paid.hash),
          ...EVIDENCE_TXS.map(({ status, result, label, url, hash }) => check(status === 'FAILED', result, escape(label), url, hash)),
        ].join('\n        ')}
      </ol>
    </section>

    <section class="section try" id="try" aria-labelledby="try-title">
      <h2 class="display" id="try-title">Try it.</h2>
      <div class="opens">
        ${more('No phone? One computer', `<ol>
              <li>Open <a href="${APP_PAGE}">the app</a> and choose <b>Start</b>. It prepares its own test organisation while you go on.</li>
              <li>Choose <b>Use a practice phone</b>. The recipient page opens next to it. On it, ${KEY}, then <b>${phoneCopy.sendToPanel}</b>.</li>
              <li>The app goes on by itself. Match the four digits and choose <b>${APPROVE}</b>. An example programme number is filled in.</li>
              <li>Choose <b>${pay}</b>. The balance appears on the practice phone by itself. Before you pay, <b>See why a plain payment fails</b> shows why today’s path opens the account before it pays: a plain payment is refused on the ledger, then one transaction opens the same address and pays it.</li>
            </ol>`)}
        ${more('With your phone and this site', `<ol>
              <li>On your phone, open the ${ext(phonePage, 'recipient page')} while online. The first visit needs internet. Wait for <b>${phoneCopy.readyOffline}</b>.</li>
              <li>To see it work with no signal, turn on airplane mode and switch off ${WIFI} if it stays on. Close the tab and reopen the same address.</li>
              <li>On the phone, ${KEY}.</li>
              <li>With the phone still in airplane mode, leave the registration QR on screen. On your laptop, open <a href="${APP_PAGE}">the app</a>, choose <b>Start</b>, then <b>Scan their code</b>, and hold the QR in front of the camera. Match the four digits, choose <b>${APPROVE}</b>, then <b>${pay}</b>.</li>
            </ol>`)}
        ${more('Field setup, no internet at all', `<ol>
              <li>While the laptop is online, install the dependencies and start <code>npm run kiosk</code>. Leave it running, open the app at the address it prints and choose <b>Start</b>. The app sets up its own test keys, contract and test USDC.</li>
              <li>Disconnect the internet but keep local Wi-Fi running. To stand in for a village with no signal, put the phone in airplane mode and turn ${WIFI} back on. Then join the local network and scan the QR code on the laptop’s <b>Register</b> step.</li>
              <li>On the phone, ${KEY}. It sends the registration to the laptop, and the app goes on to <b>${APPROVE}</b> by itself.</li>
              <li>Match the four digits, enter a programme number and choose <b>${APPROVE}</b>. With the laptop back online, choose <b>${pay}</b>.</li>
            </ol>${repo ? `
            <p class="alone">${ext(`${repo}#try-it-yourself`, 'Instructions in the README')}</p>` : ''}`)}
      </div>
    </section>

    <section class="section now-next" id="today" aria-labelledby="today-title">
      <div>
        <h2 class="display" id="today-title">Works today.</h2>
        <p class="where">On the Stellar test network.</p>
        <ul class="works">
          ${WORKS.map(([what, proof]) => `<li><span>${what}</span>${proof}</li>`).join('\n          ')}
        </ul>
      </div>
      <div class="next" id="roadmap">
        <h2 class="display">Next.</h2>
        <ul>
          ${NEXT.map(([title, text]) => `<li${/[^ -~]/.test(title) ? ' class="spelled"' : ''}><h3>${title}</h3><p>${text}</p></li>`).join('\n          ')}
        </ul>
      </div>
    </section>

    <section class="section tech" id="tech" aria-labelledby="tech-title">
      <h2 class="display" id="tech-title">Technical.</h2>
      <div class="opens">
        ${more('Mocked', '<p>The demo uses Circle TEST USDC and the SDF test anchor on Stellar testnet. The withdrawal form uses fictional data. There is no mainnet deployment, real money, bank transfer, cash delivery or MoneyGram connection. Programme numbers and the field scenario are fictional. No aid organisation operates the demo.</p>', 'mocked')}
        ${more('Why now', `<p>${ext(SOURCES.protocol, 'Protocol 26')} introduced ${ext(SOURCES.cap, 'CAP-73')}: a contract can fund a new account, request its trustline and pay it in the same transaction. If any part fails, all of it rolls back.</p>`)}
        ${more('Fees in the runs of 18 and 22 December 2026', `<table class="fees">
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
            <p>One XLM equals 10,000,000 stroops. Separately, the contract transfers 1.6 XLM to each new account: 1.5 XLM is the account and trustline reserve, ${escape(story.allowance)} XLM pays her own network fees.</p>`)}
        ${more('For wallets: generate an FF1 token', `<p>The phone authorises <code>USDC_SAC.trust(recipient)</code> with no subcalls. The <code>FF1.</code> token carries a version, network tag, asset contract ID, recipient public key, nonce, expiration ledger and signature. It contains no amount, sender, organisation contract or spending permission.</p>
            <p>Sign the trust call with the recipient’s own key and a recent ledger reference. Encode the 145-byte payload in uppercase base32 without padding, prepend <code>FF1.</code> and show the 236 characters as a registration QR. The officer can scan it, or paste the token under Details in the app’s Register step.</p>${repo ? `
            <p class="alone">${ext(`${repo}/blob/main/docs/TOKEN-FORMAT.md#issue-a-token-from-another-wallet`, 'The token format in full')}</p>` : ''}`, 'wallets')}
      </div>
    </section>
    </main>

    ${foot}
    <script>${script}</script>
  </body>
</html>
`;
}
