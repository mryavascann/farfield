/** Small pieces of HTML that the landing page and its details page share. */
import qrcode from 'qrcode-generator';
import { PRODUCT_NAME, RECORDED_PAGE } from '../core/brand';

/** Everything behind the story: sources, figures, transactions, the ways to try it and the technical part. */
export const DETAILS_PAGE = 'details.html';
/** What the app exports after paying, shown for one example programme. */
export const REPORT_PAGE = 'report.html';
/** The tool a programme works with. */
export const APP_PAGE = 'org.html';

export const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const ext = (href: string, text: string) => `<a href="${escape(href)}" rel="noopener noreferrer">${text}</a>`;
export const short = (hash: string) => `${hash.slice(0, 8)}…${hash.slice(-6)}`;
export const txLink = (href: string, hash: string) => ext(href, `<span class="visually-hidden">View transaction </span><code>${short(hash)}</code>`);
export const AI_LABEL = 'Illustration, AI-generated';

type Qr = ReturnType<typeof qrcode>;

export function bytesQr(text: string): Qr {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  return qr;
}

/** A QR code as one path, with the quiet zone that scanners need. */
export function qrSymbol(id: string, qr: Qr, margin = 4): string {
  const count = qr.getModuleCount();
  let path = '';
  for (let row = 0; row < count; row += 1) {
    for (let column = 0; column < count; column += 1) {
      if (!qr.isDark(row, column)) continue;
      let run = 1;
      while (column + run < count && qr.isDark(row, column + run)) run += 1;
      path += `M${column} ${row}h${run}v1h-${run}z`;
      column += run;
    }
  }
  const size = count + 2 * margin;
  return `<symbol id="${id}" viewBox="${-margin} ${-margin} ${size} ${size}"><path fill="#fff" d="M${-margin} ${-margin}h${size}v${size}h-${size}z"/><path fill="#000" shape-rendering="crispEdges" d="${path}"/></symbol>`;
}

export type SkyName = 'valley-evening' | 'valley-night' | 'valley-morning';

/** The valley at one time of day: a tall photograph for a phone, two sizes of the wide one for the rest. */
export function sky(name: SkyName, alt: string, attributes = 'loading="lazy"', kind = 'photo'): string {
  return `<picture class="${kind} ${name}"><source media="(max-aspect-ratio: 3/4)" srcset="img/${name}-phone.webp"><img src="img/${name}-1440.webp" srcset="${skySizes(name)}" sizes="${SKY_WIDTH}" width="2200" height="1527" ${attributes} alt="${escape(alt)}"></picture>`;
}
export const skySizes = (name: SkyName) => `img/${name}-1440.webp 1440w, img/${name}.webp 2200w`;
/** The photograph covers the window, so on a tall one it is wider than the window. */
export const SKY_WIDTH = 'max(100vw, 144vh)';

/** The same bar on both pages: where one is, how it works, and the way into the app. From the story that is by the doors, where one sees that there are three. */
export const topBar = (here: 'story' | 'details') => `<header class="bar" id="bar">
      <a class="wordmark" href="${here === 'story' ? '#top' : 'index.html'}">${escape(PRODUCT_NAME)}</a>
      <p class="badge">Test network</p>
      <nav aria-label="Site">${here === 'story' ? `<a class="how" href="${DETAILS_PAGE}">How it works</a>` : `<a class="how" href="${RECORDED_PAGE}">Recorded run</a>`}${here === 'story' ? '<a class="button" href="#use">Now use it<small> Skip the demo</small></a>' : `<a class="button" href="${APP_PAGE}">Open the app</a>`}</nav>
    </header>`;

export const foot = `<footer class="end"><p class="wordmark">${escape(PRODUCT_NAME)}</p><p>On the Stellar test network, with fictional names. Photographs are AI-generated illustrations. The phone and laptop screens are shortened and redrawn from the working app, with values from the recorded run.</p></footer>`;
