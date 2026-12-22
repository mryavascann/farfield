/**
 * The visit: five scenes from the evening she registers to the morning the money is there. The phone
 * and the laptop show the product's own words, taken from the pages' copy, with the values of the
 * recorded run. Scrolling moves the scenes; without the script they stand one below the other.
 */
import { PRODUCT_NAME, RECORDED_PAGE } from '../core/brand';
import { TESTNET } from '../core/network';
import { copy as panelCopy, fill } from '../org/strings';
import { createRegistrationQr } from '../recipient/backup';
import { copy } from '../recipient/strings';
import { AI_LABEL, escape, ext, qrSymbol, sky, txLink } from './html';
import type { Story } from './story';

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

const pageTop = (step: number) => `<div aria-hidden="true"><p class="page-top"><b>${escape(PRODUCT_NAME)}</b><span>English</span></p>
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
              <div class="say"><p class="lead">${escape(copy.onlineWelcome)}</p><p class="ready tick">${escape(copy.readyOffline)}</p></div>
              <div class="foot"><p class="row">${escape(copy.restore)}</p><button class="create" type="button" data-to="#code">${escape(copy.createKey)}<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M4 24h38M26 8l16 16-16 16"/></svg></button></div>
            </div>`;

const registration = (story: Story) => `<div class="screen registration"><div class="page">
              ${pageTop(3)}
              <h3>${escape(copy.accountTitle)}</h3>
              ${digits(story)}
              ${qr(copy.registrationQr)}
              <h3>${escape(copy.registrationOnlineTitle)}</h3>
              <p>${escape(copy.registrationOnlineIntro)}</p>
            </div></div>`;

const account = (story: Story) => `<div class="screen account"><div class="page">
              ${pageTop(4)}
              <h3>${escape(copy.accountTitle)}</h3>
              <p class="money"><b>${story.amount}</b> USDC</p>
              <p class="allowance">${escape(fill(copy.spendableXlm, { value: story.allowance }))}</p>
              <p class="pair"><a href="#account">${escape(copy.move)}</a><a href="#account">${escape(copy.cashOut)}</a></p>
              <div class="list-head"><h4>${escape(copy.payments)}</h4><span aria-hidden="true">${escape(copy.refresh)}</span></div>
              <ul class="payments"><li><b>${escape(fill(copy.paymentReceived, { value: story.amount, asset: 'USDC' }))}</b><time datetime="${story.receivedAt}">${escape(story.received)}</time>${ext(explorer(story.paid.hash), escape(copy.transactionLink))}</li></ul>
            </div></div>`;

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
  const [ask = '', end = ''] = panelCopy.askCode.split('{code}');
  const line = (text: string, value: string) => text.replace(value, `<b>${value}</b>`);
  return `<div class="panel">
              <p class="panel-top" aria-hidden="true"><b>${escape(PRODUCT_NAME)}</b>${escape(panelCopy.heading)}<i>${escape(panelCopy.testnet)}</i><small>${escape(panelCopy.keysNote)}</small></p>
              <div class="panel-sheet">
                <p class="asks" aria-hidden="true">${escape(ask.trim())}<strong>${story.code}${escape(end)}</strong></p>
                <div aria-hidden="true"><h3>${escape(panelCopy.inspectorTitle)}</h3><ul class="signed"><li class="yes">${escape(panelCopy.signedTrust)}</li>${[panelCopy.signedAmount, panelCopy.signedSender, panelCopy.signedOrg].map((text) => `<li><span>${line(escape(text), 'none.')}</span></li>`).join('')}</ul></div>
                <div class="panel-work">
                  <p class="field" aria-hidden="true">${escape(panelCopy.refLabel)}<b>${escape(story.programme)}</b></p>
                  <p class="claim" aria-hidden="true">${escape(fill(panelCopy.claimHash, { hash: story.claimHash }))}<span>${escape(panelCopy.hashNote)}</span></p>
                  <button class="attest" type="button" data-to="#ledger-moment" data-attest="${escape(panelCopy.attestedTitle)}">${escape(panelCopy.attest)}</button><span class="attest stand-in" aria-hidden="true" data-attest="${escape(panelCopy.attestedTitle)}">${escape(panelCopy.attest)}</span>
                </div>
              </div>
            </div>`;
}

export function visitHtml(story: Story): string {
  const [run = '', ...rest] = story.label.split(/(?<=\d\.) /);
  const labels = (dark = false) => `<p class="run-label${dark ? ' dark' : ''}"><b>${escape(run)}</b> ${escape(rest.join(' '))}</p>
        <p class="ai-label">${AI_LABEL}</p>`;
  const tryIt = (look = '') => `<a class="button${look}" href="#try">Try it on your phone</a>`;

  return `<section class="visit" id="visit" aria-label="The visit">
      <div class="stage" data-scene="0" data-part="waiting">

      <article class="scene scene-evening" id="evening">
        ${sky('valley-evening', 'Evening. A dirt road winds down a green mountain valley to a small village of tin-roofed houses.', 'fetchpriority="high"')}
        <h1 class="sky"><span class="title dark"><small>Put your phone in</small> airplane <br class="tall">mode</span></h1>
        ${hand(`<div class="phone" id="phone" data-screen="waiting">
            ${signal(true)}
            ${airplane}
            ${welcome}
            ${registration(story)}
            ${account(story)}
            ${airplaneSwitch}
          </div>`, 'eager')}
        <div class="words">
          <p class="first">Register for cash support without a mobile signal. Get paid when the organisation is back online.</p>
          <p><span class="roomy">One Stellar transaction opens your account and pays you.</span> <b class="cue">Press the switch.</b></p>
          <p class="go">${tryIt(' outline')}<a class="aside-link" href="${RECORDED_PAGE}">Watch the recorded run</a></p>
        </div>
        ${labels(true)}
      </article>

      <article class="scene scene-night" id="night">
        ${sky('valley-night', 'Night in the same valley. A few windows are lit.')}
        <h2 class="sky"><span class="title"><small>Her phone has</small> no signal</span></h2>
        <div class="words">
          <p class="first">It makes its own key, offline.</p>
          <div class="moments">
            <div class="moment moment-key"><p>In the field, the page can also come from the officer’s laptop over local <span class="nowrap">Wi-Fi</span>. <b class="cue">Press Create my key.</b></p><p class="go on-phones">${tryIt(' outline')}</p></div>
            <div class="moment moment-code"><p>She saves a private backup, then signs one thing: her account may accept USDC. The screen shows a registration QR and four digits.</p><p class="go"><a class="button" href="#table" data-to="#table">Show the officer</a></p></div>
          </div>
        </div>
        ${hand(`<div class="phone">
            ${airplane}
            ${registration(story)}
          </div>`, 'lazy')}
        ${labels()}
      </article>

      <article class="scene scene-table" id="table">
        <div class="photo far"><div class="desk">${table(`On a wooden table, the phone in her hand and the officer’s laptop show the same code: ${story.code}.`)}
          <div class="fitted on-phone" aria-hidden="true"><div class="phone"><div class="screen registration">${digits(story)}${qr('')}</div></div></div></div></div>
        <h2 class="sky"><span class="title"><small>Both screens show the</small> same four <br class="tall">digits</span></h2>
        <div class="photo near"><div class="desk">${table('')}
          <div class="fitted on-laptop">${panel(story)}</div></div></div>
        <div class="words">
          <p class="first">The officer checks the code and what she signed: no amount, no sender, no spending permission.</p>
          <p>The officer attests the registration. Her phone can now be switched off. <b class="cue">Press Attest.</b></p>
          <p class="go"><button class="button" type="button" data-to="#ledger-moment" data-attest="${escape(panelCopy.attestedTitle)}">${escape(panelCopy.attest)}</button></p>
        </div>
        ${labels()}
      </article>

      <article class="scene scene-ledger" id="ledger-moment">
        <div class="half before">
          ${sky('valley-night', '')}
          <h2 class="sky"><span class="title"><small>A plain payment is</small> refused</span></h2>
          <div class="receipt"><h3>The same address</h3><p>It is not an account yet and has not accepted USDC, so the ledger refuses the payment.</p><p><code>${escape(story.refused.result)}</code></p><p>${txLink(explorer(story.refused.hash), story.refused.hash)}</p></div>
        </div>
        <div class="half after">
          ${sky('valley-morning', '')}
          <h2 class="sky"><span class="title dark"><small>One ${escape(PRODUCT_NAME)} transaction</small> paid</span></h2>
          <div class="receipt"><h3>The same address, seconds later</h3><ul>${story.effects.map((effect) => `<li class="tick">${escape(effect)}</li>`).join('')}</ul><p>${txLink(explorer(story.paid.hash), story.paid.hash)}</p></div>
        </div>
        <div class="words"><p><b class="cue">Bring the signal back.</b></p><p class="go"><button class="switch in-band" type="button" role="switch" aria-checked="true" aria-labelledby="airplane-band" aria-describedby="airplane-why" data-to="switch"><span><span id="airplane-band">Airplane mode</span><small id="airplane-why">Bring the signal back.</small></span><span class="track"><span class="knob">${plane}</span></span></button></p></div>
        ${labels()}
      </article>

      <article class="scene scene-morning" id="morning">
        ${sky('valley-morning', 'Morning in the same valley. Mist lifts from the valley floor.')}
        <h2 class="sky"><span class="title dark"><small>Back online,</small> the money <br class="tall">is there</span></h2>
        <div class="words">
          <p class="first">Her page finds the balance by itself.</p>
          <p>She paid nothing and signed nothing new. The next payment needs no visit.</p>
          <p class="go">${tryIt()}</p>
        </div>
        ${hand(`<div class="phone">
            ${signal(false)}
            ${account(story)}
          </div>`, 'lazy')}
        ${labels(true)}
      </article>

      <div class="shade"></div>
      <div class="day"><ol><li><a href="#evening">Evening</a></li><li><a href="#night">Night</a></li><li><a href="#table">At the table</a></li><li><a href="#morning">Morning</a></li></ol></div>
      <p class="ai-label">${AI_LABEL}</p>
      <p class="visually-hidden" id="news" aria-live="polite"></p>
      </div>
    </section>`;
}
