/**
 * The story: seven steps from the evening she registers to the morning the money is there. Each step
 * has one heading, one sentence and one place to press. The phone and the laptop show the product's own
 * words, taken from the pages' copy, with the values of the recorded run. One movement of the wheel or
 * one press is one step; without the script the scenes stand one below the other.
 */
import { PRODUCT_NAME } from '../core/brand';
import { TESTNET } from '../core/network';
import { copy as panelCopy, fill } from '../org/strings';
import { createRegistrationQr } from '../recipient/backup';
import { copy } from '../recipient/strings';
import { AI_LABEL, APP_PAGE, escape, ext, qrSymbol, sky } from './html';
import type { Story } from './story';

/** The officer's question, the name of that step and what it says afterwards, in the words of the app. */
export const ASK = 'Is this the code on their phone?';
export const APPROVE = 'Approve';
export const APPROVED = 'Approved';

/** One step: its place in the address, the heading in two sizes and the sentence under it. A narrow window breaks the heading at the bar. */
export const STEPS = [
  { id: 'evening', small: 'Put your phone in', big: 'airplane |mode', line: 'Sign up for cash support without a signal.' },
  { id: 'night', small: 'Her phone has', big: 'no signal', line: 'It still makes her account key.' },
  { id: 'code', small: 'She shows', big: 'a code', line: 'Her private key stays on her phone.' },
  { id: 'table', small: 'Both screens show the', big: 'same four |digits', line: 'The officer checks them and approves.' },
  { id: 'refused', small: 'A plain payment is', big: 'refused', line: 'Her account does not exist yet.' },
  { id: 'paid', small: `One ${PRODUCT_NAME} transaction`, big: 'paid', line: 'It opens her account and pays her.' },
  { id: 'morning', small: 'Back online,', big: 'the money |is there', line: 'She paid nothing. The next payment needs no visit.' },
] as const;
type StepId = (typeof STEPS)[number]['id'];
const heading = ({ small, big }: (typeof STEPS)[number]) => `${small} ${big.replace('|', '')}`;

/** The way through the four steps, as the recipient page draws it. */
const WAY = 'M0 3.4L9 4.4L18 6.1L27 7.6L35 6.5L44 8.1L53 9.5L62 10.7L71 10.7L80 11.8L88 12.0L97 12.2L106 13.4L115 13.4L124 14.4L133 15.3L142 16.1L150 17.3L159 18.3L168 18.8L177 19.2L186 19.2L195 19.9L203 20.7L212 21.0L221 20.9L230 21.6L239 21.5L248 22.6L257 24.5L265 25.4L274 25.9L283 27.1L292 28.1L301 29.2L310 30.0L318 30.7L327 29.9L336 29.2L345 28.4L354 27.7L363 25.9L372 25.0L380 24.1L389 23.4L390 23.3';
const PLANE = 'M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z';

/** Shapes that several screens draw. */
export function visitSymbols(story: Story): string {
  return `<symbol id="plane" viewBox="0 0 24 24"><path d="${PLANE}"/></symbol>
      <path id="way" d="${WAY}" pathLength="4"/>
      ${qrSymbol('registration-qr', createRegistrationQr(story.token))}`;
}

const plane = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#plane"/></svg>';
const explorer = (hash: string) => `${TESTNET.explorerTxBase}${hash}`;

const pageTop = (step: number) => `<div aria-hidden="true"><p class="page-top"><b>${escape(PRODUCT_NAME)}</b></p>
              <svg class="way" viewBox="0 0 390 34"><use href="#way"/><use class="walked" href="#way" stroke-dasharray="${step} 9"/></svg></div>`;

const signal = (weak: boolean) => `<p class="status bars"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 17h3.6v4.5H2z"/><path${weak ? ' class="weak"' : ''} d="M7.5 12.5h3.6v9H7.5zM13 8h3.6v13.5H13zM18.4 3H22v18.5h-3.6z"/></svg></p>`;
const airplane = `<p class="status airplane">${plane}Airplane mode</p>`;

const digits = (story: Story) => {
  const [before = ''] = copy.showCode.split('{code}');
  return `<p class="show-code">${escape(before.trim())}</p>
              <p class="giant-code">${story.code}</p>`;
};
const qr = (label: string) => `<svg class="qr" viewBox="0 0 100 100" ${label ? `role="img" aria-label="${escape(label)}"` : 'aria-hidden="true"'}><use href="#registration-qr"/></svg>`;

const welcome = `<div class="screen welcome">
              ${pageTop(1)}
              <p class="ready tick">${escape(copy.readyOffline)}</p>
              <button class="create" type="button" data-to="code">${escape(copy.createKey)}<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M4 24h38M26 8l16 16-16 16"/></svg></button>
            </div>`;

const registration = (story: Story) => `<div class="screen registration">
              ${digits(story)}
              ${qr(copy.registrationQr)}
            </div>`;

const account = (story: Story) => `<div class="screen account">
              ${pageTop(4)}
              <h3>${escape(copy.accountTitle)}</h3>
              <p class="money"><b>${story.amount}</b> USDC</p>
              <p class="received tick"><span>${escape(fill(copy.paymentReceived, { value: story.amount, asset: 'USDC' }))} <time datetime="${story.receivedAt}">${escape(story.received)}</time></span></p>
            </div>`;

/** It belongs to the phone, not to the page under it, and says so. */
const airplaneSwitch = `<button class="switch" type="button" role="switch" aria-checked="false" aria-labelledby="airplane-phone" aria-describedby="phone-setting" data-to="switch"><span class="whose" id="phone-setting">Phone setting</span><span><span id="airplane-phone">Airplane <br>mode</span><small aria-hidden="true">Off</small></span><span class="track"><span class="knob">${plane}</span></span></button>`;

/** Her hand with the phone; the second photograph is the same hand by night. */
const hand = (phone: string, loading: 'eager' | 'lazy') => `<div class="hand">
          <div class="glass">${phone}</div>
          <img src="img/hand.webp" width="1048" height="1577" loading="${loading}" alt="">
          <img class="dimmed" src="img/hand.webp" width="1048" height="1577" loading="${loading}" alt="">
        </div>`;

const table = (alt: string) => `<picture><source media="(max-aspect-ratio: 3/4)" srcset="img/table-phone.webp"><img src="img/table.webp" width="2200" height="1228" loading="lazy" alt="${escape(alt)}"></picture>`;

/** One registration as the officer sees it in the panel. */
function panel(story: Story): string {
  return `<div class="panel">
              <p class="panel-top" aria-hidden="true"><b>${escape(PRODUCT_NAME)}</b><i>${escape(panelCopy.testnet)}</i></p>
              <p class="asks" aria-hidden="true">${ASK}<strong>${story.code}</strong></p>
              <p class="field" aria-hidden="true">${escape(panelCopy.refLabel)}<b>${escape(story.programme)}</b></p>
              <button class="approve" type="button" data-to="refused" data-after="${APPROVED}">${APPROVE}</button><span class="approve stand-in" aria-hidden="true" data-after="${APPROVED}">${APPROVE}</span>
            </div>`;
}

/** What the ledger did with a payment: a sign, a few words and the real transaction. */
const ticket = (kind: 'no' | 'yes', words: string, link: string, hash: string) =>
  `<p class="ticket ${kind}"><span class="mark" aria-hidden="true"></span><span><b>${words}</b>${ext(explorer(hash), link)}</span></p>`;

export function visitHtml(story: Story): string {
  const note = `<p class="note">${escape(story.label)} <span>${AI_LABEL}.</span></p>`;
  const go = (to: StepId, words: string, attributes = '') => `<p class="go"><button class="button" type="button" data-to="${to}"${attributes}>${words}</button></p>`;
  /** The heading, the sentence and the place to press, always in the same place. */
  const words = (id: StepId, look = '', action = '') => {
    const { small, big, line } = STEPS.find((step) => step.id === id)!;
    const level = id === 'evening' ? 'h1' : 'h2';
    return `<${level} class="sky"><span class="title${look}"><small>${escape(small)}</small> ${escape(big).replace('|', '<br class="tall">')}</span></${level}>
        <div class="words${look}"><p class="line">${escape(line)}</p>${action}</div>`;
  };

  return `<section class="visit" id="visit" aria-label="The story in seven steps">
      <div class="stage" data-step="0">

      <article class="scene scene-evening" id="evening">
        ${sky('valley-evening', 'Evening. A dirt road winds down a green mountain valley to a small village of tin-roofed houses.', 'fetchpriority="high"')}
        ${words('evening', ' dark')}
        ${hand(`<div class="phone" id="phone" data-screen="waiting">
            ${signal(true)}
            ${airplane}
            ${welcome}
            ${registration(story)}
            ${account(story)}
            <div class="scrim"></div>
            ${airplaneSwitch}
          </div>`, 'eager')}
        ${note}
      </article>

      <article class="scene scene-night" id="night">
        ${sky('valley-night', 'Night in the same valley. A few windows are lit.')}
        ${words('night')}
        ${hand(`<div class="phone">
            ${airplane}
            ${welcome}
          </div>`, 'lazy')}
        ${note}
      </article>

      <article class="scene scene-code" id="code">
        ${sky('valley-night', '')}
        ${words('code', '', go('table', 'Show the officer'))}
        ${hand(`<div class="phone">
            ${airplane}
            ${registration(story)}
          </div>`, 'lazy')}
        ${note}
      </article>

      <article class="scene scene-table" id="table">
        <div class="photo far"><div class="desk">${table(`On a wooden table, the phone in her hand and the officer’s laptop show the same code: ${story.code}.`)}
          <div class="fitted on-phone" aria-hidden="true"><div class="phone">${registration(story).replace(/ role="img" aria-label="[^"]*"/, '')}</div></div></div></div>
        ${words('table', '', go('refused', APPROVE, ` data-after="${APPROVED}"`))}
        <div class="photo near"><div class="desk">${table('')}
          <div class="fitted on-laptop">${panel(story)}</div></div></div>
        ${note}
      </article>

      <article class="scene scene-refused" id="refused">
        ${sky('valley-night', '')}
        ${words('refused', '', go('paid', `Pay with ${escape(PRODUCT_NAME)}`))}
        ${ticket('no', 'Plain payment', 'See the refused transaction', story.refused.hash)}
        ${note}
      </article>

      <article class="scene scene-paid" id="paid">
        <div class="half before">
          ${sky('valley-night', '')}
          ${ticket('no', 'Plain payment', 'See the refused transaction', story.refused.hash)}
        </div>
        <div class="half after">
          ${sky('valley-morning', '')}
          ${words('paid', ' dark')}
          ${ticket('yes', `${story.amount} USDC`, 'See the payment', story.paid.hash)}
        </div>
        <button class="switch in-band" type="button" role="switch" aria-checked="true" aria-labelledby="airplane-band" data-to="switch"><span id="airplane-band">Airplane mode</span><span class="track"><span class="knob">${plane}</span></span></button>
        ${note}
      </article>

      <article class="scene scene-morning" id="morning">
        ${sky('valley-morning', 'Morning in the same valley. Mist lifts from the valley floor.')}
        ${words('morning', ' dark', `<p class="go"><a class="button" href="${APP_PAGE}">Open the app</a></p>`)}
        ${hand(`<div class="phone">
            ${signal(false)}
            ${account(story)}
          </div>`, 'lazy')}
        ${note}
      </article>

      <div class="shade"></div>
      <nav class="parts" aria-label="Steps"><ol>${STEPS.map((step, index) => `<li><a href="#${step.id}" aria-label="Step ${index + 1} of ${STEPS.length}: ${escape(heading(step))}"></a></li>`).join('')}</ol></nav>
      ${note}
      <p class="visually-hidden" id="news" aria-live="polite"></p>
      </div>
    </section>`;
}
