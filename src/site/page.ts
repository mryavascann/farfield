/**
 * The demo site's landing page (site/index.html): the story in visit.ts, then a door into the
 * product for each role. Everything a reader may want to know beyond that is on the details page. Static and
 * self-contained: inline style, fonts and script, images from site/img, no CDNs or trackers. The
 * build reads the recorded run once.
 */
import { PRODUCT_NAME, RECORDED_PAGE, SITE_URL } from '../core/brand';
import { AI_LABEL, APP_PAGE, bytesQr, DETAILS_PAGE, escape, ext, foot, qrSymbol, REPORT_PAGE, SKY_WIDTH, skySizes, topBar } from './html';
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
/** What only the details page shows. */
export const DETAILS_IMAGES = ['hold-front.webp'] as const;
export const SITE_IMAGES = [...PHONE_IMAGES, ...LARGE_IMAGES, ...DETAILS_IMAGES] as const;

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

const DESCRIPTION = 'Cash support sign-up that works with no signal. People sign up on their own phone, and the first payment opens their account, in one transaction on the Stellar test network.';

export interface SiteInput {
  styles: string;
  script: string;
  repoUrl: string;
  story: Story;
}

export const headOf = (title: string, description: string, styles: string, more = '') => `<meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${siteIndexCsp()}">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="description" content="${escape(description)}">
    <meta name="referrer" content="no-referrer">
    <link rel="icon" href="data:,">${more}
    <title>${escape(title)}</title>
    <style>${styles}</style>`;

export function siteIndexHtml({ styles, script, repoUrl, story }: SiteInput): string {
  const repo = repoUrl.replace(/\/+$/, '');
  const phonePage = `${SITE_URL}/recipient.html`;

  return `<!doctype html>
<html lang="en">
  <head>
    ${headOf(`${PRODUCT_NAME} · Cash support sign-up that works with no signal`, DESCRIPTION, styles, `
    <link rel="preload" as="image" href="img/valley-evening-phone.webp" media="(max-aspect-ratio: 3/4)" fetchpriority="high">
    <link rel="preload" as="image" href="img/valley-evening-1440.webp" imagesrcset="${skySizes('valley-evening')}" imagesizes="${SKY_WIDTH}" media="(min-aspect-ratio: 301/400)" fetchpriority="high">`)}
    <noscript><style>.home,.phone[data-screen] .online,.switch,button.button,button.create,button.approve{display:none!important}.phone[data-screen] .registration,.phone[data-screen] .offline{visibility:visible;opacity:1}.stand-in{display:inline-flex!important}</style></noscript>
  </head>
  <body>
    <svg hidden aria-hidden="true">
      ${visitSymbols(story)}
      ${qrSymbol('phone-qr', bytesQr(phonePage))}
    </svg>
    <a class="skip" href="#use">Skip the story</a>
    ${topBar('story')}

    <main id="main">
    ${visitHtml(story)}

    <section class="use" id="use" aria-labelledby="use-title">
      <div class="use-head">
        <h2 class="display" id="use-title" tabindex="-1">Now use it.</h2>
        <p class="real">The demo ends here. Choose your role. The app works on the Stellar test network.</p>
      </div>
      <div class="doors">
        <a class="door door-team" href="${APP_PAGE}#register">
          <img src="img/team-table.webp" width="1760" height="1181" loading="lazy" alt="A wooden table on a shaded veranda with a stack of blank forms, a pen, a small white Wi-Fi router and a closed laptop.">
          <span class="name">I run a programme</span>
          <span class="does">Register people, approve and pay.</span>
          <span class="button">Open the app</span>
        </a>
        <a class="door door-officer" href="${RECORDED_PAGE}#approve">
          <picture><source media="(max-aspect-ratio: 3/4)" srcset="img/table-phone.webp"><img src="img/table.webp" width="2200" height="1228" loading="lazy" alt="The keyboard of the officer’s laptop on a worn wooden table, in the evening light."></picture>
          <span class="name">I am the officer</span>
          <span class="does">Compare four digits, approve. <br>A recorded example.</span>
          <span class="button">See the step</span>
        </a>
        <a class="door door-phone" href="recipient.html">
          <img src="img/hold.webp" width="1160" height="1440" loading="lazy" alt="Two hands hold a smartphone. Behind, banana leaves and a tin roof are blurred in the evening light.">
          <span class="name">I am signing up</span>
          <span class="does">Sign up on your own phone.</span>
          <span class="button">Open the page</span>
          <span class="qr-card"><svg viewBox="0 0 100 100" role="img" aria-label="QR code that opens ${escape(phonePage.replace('https://', ''))}"><use href="#phone-qr"/></svg><span>Scan with your phone</span></span>
        </a>
      </div>
      <div class="use-foot">
        <ul class="links"><li><a href="${REPORT_PAGE}">See an example payment report</a></li><li><a href="${RECORDED_PAGE}">Watch the recorded run</a></li><li><a href="${DETAILS_PAGE}">How it works</a></li>${repo ? `<li>${ext(`${repo}#try-it-yourself`, 'README')}</li>` : ''}</ul>
        <p class="photo-label">${AI_LABEL}</p>
      </div>
    </section>
    </main>

    ${foot}
    <script>${script}</script>
  </body>
</html>
`;
}
