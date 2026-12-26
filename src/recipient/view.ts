import { addressCode } from '../core/address-code';
import { keypairFromMnemonic, normalizeMnemonic } from '../core/mnemonic';
import { backupPng } from './backup-image';
import { createBackupQr, createRegistrationQr, QR_MARGIN_MODULES } from './backup';
import { canShowLarge, showLarge } from './large-card';
import { direction, languageNames, type LanguagePreference } from './language';
import type { RecipientConfig } from './registration';
import type { RecipientAction, RecipientState } from './state';
import { copy as english, fill, strings, type CopyKey, type Language, type RecipientCopy } from './strings';

export type Delivery = 'idle' | 'sending' | 'sent' | 'failed' | 'mismatch';
export interface RegistrationView {
  token: string;
  code: string;
  description: { signs: string; amount: unknown; sender: unknown };
}

interface ViewModel {
  config: RecipientConfig;
  state: RecipientState;
  registration?: RegistrationView;
  delivery: Delivery;
  persistent: boolean;
  error?: CopyKey;
  retryPreparation: boolean;
  language?: LanguagePreference;
}

interface ViewActions {
  dispatch(action: RecipientAction): void;
  create(): void;
  retryPreparation(): void;
  retrySend(): void;
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The one action a screen is for, a line that leads elsewhere or back, or a plain button. */
export type Look = 'primary' | 'row' | 'row back' | 'plain';

/** The second tap of a double tap comes within half a second, and near the first. */
const DOUBLE_PRESS = { ms: 700, px: 40 };
/** Where and when a button was last pressed: by the hand's time, as the page can be busy making the key. */
let pressed = { x: 0, y: 0, at: -Infinity };

/** The second half of a double press, which lands on whatever the first half put under it. */
const isSecondHalf = (e: MouseEvent): boolean =>
  e.timeStamp - pressed.at < DOUBLE_PRESS.ms && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < DOUBLE_PRESS.px;

export function button(text: string, action: () => void, look: Look = 'plain'): HTMLButtonElement {
  const node = element('button', text);
  node.type = 'button';
  node.className = look === 'primary' ? `primary ${textSize(text)}` : look;
  node.addEventListener('click', (e) => {
    pressed = { x: e.clientX, y: e.clientY, at: e.timeStamp };
    action();
  });
  return node;
}

/** How large labels in the heading font can be set: the longest word still has to fit a small phone in every language. */
export function textSize(...texts: string[]): 'large' | 'medium' | 'small' {
  const letters = Math.max(...texts.map((text) => [...text].length));
  const word = Math.max(...texts.flatMap((text) => text.split(/[\s-]+/)).map((part) => [...part].length));
  if (letters <= 16 && word <= 9) return 'large';
  return letters <= 24 && word <= 11 ? 'medium' : 'small';
}

/** A language-only redraw keeps the same disclosures in the same order. */
export function redrawLanguage(root: HTMLElement, render: (focus: boolean) => void): void {
  const expanded = Array.from(root.querySelectorAll('details'), (details) => details.open);
  render(true);
  root.querySelectorAll('details').forEach((details, index) => { details.open = expanded[index] ?? false; });
}

/** Redraw for news the person did not ask for: the control or the title they were on keeps the focus. */
export function keepFocus(root: HTMLElement, render: () => void): void {
  const active = document.activeElement;
  const label = active && active !== document.body && root.contains(active) ? active.textContent : undefined;
  const onTitle = active?.getAttribute('tabindex') === '-1';
  render();
  if (label === undefined) return;
  if (onTitle) return root.querySelector<HTMLElement>('[tabindex="-1"]')?.focus({ preventScroll: true });
  Array.from(root.querySelectorAll<HTMLElement>('button, a, summary'))
    .find((node) => node.textContent === label)?.focus({ preventScroll: true });
}

export function languageSelector(preference: LanguagePreference): HTMLElement {
  const label = element('label');
  label.className = 'language-selector';
  // The list shows the language by its own name; the word for it is there for screen readers.
  const name = element('b', strings[preference.language].language);
  name.className = 'visually-hidden';
  const select = element('select');
  for (const language of Object.keys(languageNames) as Language[]) {
    const option = element('option', languageNames[language]);
    option.value = language;
    option.lang = language;
    option.dir = direction(language);
    select.append(option);
  }
  select.value = preference.language;
  select.addEventListener('change', () => {
    if (select.value !== preference.language) preference.select(select.value as Language);
  });
  label.append(name, select);
  return label;
}

export function ltr<T extends HTMLElement>(node: T): T {
  node.dir = 'ltr';
  node.translate = false;
  return node;
}

/** Keep values in their original order while the surrounding sentence follows the page. */
export function localized<K extends keyof HTMLElementTagNameMap>(
  tag: K, template: string, values: Record<string, string> = {},
): HTMLElementTagNameMap[K] {
  const node = element(tag);
  // Group a number and its unit, including the literal examples in the amount hint.
  const parts = template.split(/(\{(?:value|maximum)\} (?:\{asset\}|XLM)|\{\w+\}|\d+(?:[.–]\d+)?)/g);
  parts.forEach((part, index) => {
    if (!part) return;
    if (index % 2 === 0) node.append(part);
    else {
      const value = fill(part, values);
      if (part === '{type}') node.append(value);
      else node.append(ltr(element(part === '{code}' ? 'strong' : 'bdi', value)));
    }
  });
  return node;
}

/** From an empty page to the money: a key, a saved card, a registration, an open account. */
const WAY = 4;

/** Every screen starts with the name of the programme, the language list and how far this person has come. */
export function screenTop(name: HTMLElement, step: number, language: LanguagePreference | undefined): HTMLElement[] {
  const top = element('div');
  top.className = 'top';
  // A programme can be named in letters that the embedded font lacks.
  const own = /[^ -~\u00a0\u00a1\u00ab\u00b7\u00bb\u00bf-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2026]/.test(name.textContent);
  name.className = `wordmark ${textSize(name.textContent)}${own ? ' own' : ''}`;
  top.append(name);
  if (language) top.append(languageSelector(language));
  const progress = element('div');
  progress.className = `progress at-${step}`;
  progress.setAttribute('aria-hidden', 'true');
  progress.append(...Array.from({ length: WAY }, () => element('i')));
  return [top, progress];
}

const STEPS: RecipientState['step'][] = ['welcome', 'backup', 'registration', 'done'];

/** A sentence set as large as a heading: what this screen is about, where the heading is only a name. */
export function lead(text: string): HTMLParagraphElement {
  const node = element('p', text);
  node.className = text.length > 70 ? 'lead long' : 'lead';
  return node;
}

/** What must not be missed: who holds the card or the key holds the money. */
export function warning(text: string): HTMLParagraphElement {
  const node = element('p', text);
  node.className = 'warning';
  return node;
}

function image(src: string, alt: string): HTMLImageElement {
  const node = ltr(element('img'));
  node.src = src;
  node.alt = alt;
  return node;
}

export function backupCheck(checked: boolean, text: string): { label: HTMLLabelElement; checkbox: HTMLInputElement } {
  const checkbox = element('input');
  checkbox.type = 'checkbox';
  checkbox.checked = checked;
  const label = element('label');
  label.className = 'confirm-check';
  label.append(checkbox, text);
  label.addEventListener('click', (e) => {
    if (isSecondHalf(e)) e.preventDefault();
  });
  return { label, checkbox };
}

export function backupCard(mnemonic: string, code: string, language: Language): HTMLElement {
  const copy = strings[language];
  const words = normalizeMnemonic(mnemonic).split(' ');
  const qr = createBackupQr(mnemonic);
  const secret = keypairFromMnemonic(mnemonic).secret();
  const keyLines = [secret.slice(0, 28), secret.slice(28)] as const;
  const card = element('div');
  card.className = 'backup-card';
  const contents = element('div');
  /** The card as text, with a QR whose modules are `cell` pixels wide. */
  const written = (cell: number): HTMLElement[] => {
    const list = ltr(element('ol'));
    list.className = 'backup-words';
    list.lang = 'en';
    for (const word of words) list.append(element('li', word));
    const key = element('div');
    key.className = 'backup-secret';
    key.append(element('h3', copy.backupSecretKey), ...keyLines.map((line) => ltr(element('code', line))));
    return [
      image(qr.createDataURL(cell, QR_MARGIN_MODULES * cell), copy.backupQr),
      list, localized('p', copy.addressCode, { code }), key, element('p', copy.backupWarning), element('p', copy.backupEnglishWords),
    ];
  };
  contents.append(element('h2', copy.backupCard), ...written(4));
  card.append(contents);
  if (canShowLarge()) {
    card.className += ' grows';
    // For the keyboard and screen readers, and the sign that there is more to see. The picture itself stays free to be held and saved.
    const larger = element('button');
    larger.type = 'button';
    larger.className = 'larger';
    larger.setAttribute('aria-label', copy.backupCard);
    larger.setAttribute('aria-haspopup', 'dialog');
    card.append(larger);
    card.addEventListener('click', (e) => {
      // The card can come to lie where “Create my key” was, and must not show its words by that press.
      if (isSecondHalf(e)) return;
      showLarge(copy.backupCard, copy.hide, written(10));
    });
  }
  void backupPng(qr, words, code, keyLines, copy, direction(language)).then((png) => {
    if (!card.isConnected) return;
    const url = URL.createObjectURL(png);
    const removal = new MutationObserver(() => {
      if (card.isConnected) return;
      URL.revokeObjectURL(url);
      removal.disconnect();
    });
    removal.observe(document, { childList: true, subtree: true });
    card.prepend(image(url, copy.backupImage));
    contents.className = 'visually-hidden';
    card.className += ' pictured';
  }).catch(() => card.prepend(element('p', copy.backupImageError)));
  return card;
}

/** The four digits as large as the phone allows, then the registration QR over the full width. */
export function registrationCode(token: string, code: string, copy: RecipientCopy, cell: number): HTMLElement[] {
  const digits = localized('p', copy.showCode, { code });
  digits.className = 'address-code';
  const qr = image(createRegistrationQr(token).createDataURL(cell, QR_MARGIN_MODULES * cell), copy.registrationQr);
  qr.className = 'registration-qr';
  return [digits, qr];
}

/** The "What I signed" disclosure: the signed scope first, then the token it is encoded in. */
export function whatISigned(signed: { scope: string; amount: string; sender: string }, token: string, copy: RecipientCopy): HTMLDetailsElement {
  const details = element('details');
  details.className = 'signed';
  const lines = element('div');
  lines.className = 'signed-scope';
  const yes = element('p', signed.scope);
  yes.className = 'signed-yes';
  lines.append(yes, signedLine(copy.amount, signed.amount), signedLine(copy.sender, signed.sender));
  const label = element('p', copy.tokenLabel);
  label.className = 'token-label';
  label.setAttribute('aria-hidden', 'true');
  details.append(element('summary', copy.whatISigned), lines, label, registrationToken(token, copy));
  return details;
}

function signedLine(template: string, value: string): HTMLParagraphElement {
  const [before = '', after = ''] = template.split('{value}');
  const line = element('p', before);
  line.append(element('b', value), after);
  return line;
}

function registrationToken(text: string, copy: RecipientCopy): HTMLParagraphElement {
  const token = ltr(element('p', text));
  token.className = 'token';
  token.setAttribute('aria-label', copy.tokenLabel);
  return token;
}

const deliveryCopy: Record<Exclude<Delivery, 'idle'>, CopyKey> = {
  sending: 'sending', sent: 'sent', failed: 'sendError', mismatch: 'codeMismatch',
};

export function drawPage(root: HTMLElement, model: ViewModel, actions: ViewActions, focusHeading: boolean) {
  const { state, config, registration, language } = model;
  const copy = language ? strings[language.language] : english;
  const section = element('section');
  const welcome = state.step === 'welcome' && !state.resetPending;
  const title = state.resetPending ? copy.startOver : {
    welcome: config.programName, backup: copy.backupTitle, registration: copy.registrationTitle, done: copy.doneTitle,
  }[state.step];
  const heading = element('h1', title);
  heading.tabIndex = -1;
  section.append(...screenTop(welcome ? heading : element('b', config.programName), STEPS.indexOf(state.step) + 1, language));
  section.append(welcome ? lead(copy.welcome) : heading);
  if (model.error) {
    const error = element('p', copy[model.error]);
    error.setAttribute('role', 'alert');
    section.append(error);
  }
  let deliveryLine: HTMLElement | undefined;
  let retry: HTMLButtonElement | undefined;
  let done: HTMLButtonElement | undefined;

  const footer = element('footer');
  if (!model.persistent) footer.append(element('p', copy.storageWarning));
  const offline = element('p', copy.offline);
  offline.className = 'ready';
  footer.append(offline);
  if (config.served === 'kiosk') footer.append(element('p', copy.localOnly));

  if (state.resetPending) {
    const erase = button(copy.confirmReset, () => actions.dispatch({ type: 'confirm-reset' }), 'primary');
    erase.className += ' danger';
    section.append(warning(copy.resetWarning), erase, button(copy.cancel, () => actions.dispatch({ type: 'cancel-reset' }), 'row back'));
  } else if (welcome) {
    section.append(footer, button(copy.createKey, actions.create, 'primary'));
  } else if (state.step === 'backup' && state.record) {
    const { label, checkbox } = backupCheck(state.backupAcknowledged, copy.backupSaved);
    const next = button(copy.continue, () => actions.dispatch({ type: 'continue' }), 'primary');
    next.disabled = !checkbox.checked;
    checkbox.addEventListener('change', () => {
      next.disabled = !checkbox.checked;
      actions.dispatch({ type: 'acknowledge', checked: checkbox.checked });
    });
    const card = backupCard(state.record.mnemonic, addressCode(state.record.recipient), language?.language ?? 'en');
    section.append(warning(copy.backupWarning), element('p', copy.backupInstruction), card, label, next);
  } else if (state.step === 'registration') {
    if (registration) {
      heading.className = 'small';
      const { signs, amount, sender } = registration.description;
      section.append(...registrationCode(registration.token, registration.code, copy, 6));
      if (config.served === 'kiosk') {
        deliveryLine = element('p');
        deliveryLine.setAttribute('role', 'status');
        retry = button(copy.tryAgain, actions.retrySend);
        section.append(deliveryLine, retry);
      }
      done = button(copy.doneButton, () => actions.dispatch({ type: 'finish', at: new Date().toISOString() }), 'primary');
      done.className += ' finish';
      section.append(whatISigned({
        scope: signs === 'trust' ? copy.acceptUsdc : signs, amount: String(amount ?? copy.none), sender: String(sender ?? copy.none),
      }, registration.token, copy), done);
    } else if (model.retryPreparation) {
      section.append(button(copy.tryAgain, actions.retryPreparation, 'primary'));
    } else if (!model.error) {
      const preparing = element('p', copy.preparing);
      preparing.className = 'loading';
      preparing.setAttribute('role', 'status');
      section.append(preparing);
    }
  } else if (state.step === 'done') {
    heading.className = 'success';
    section.append(element('p', copy.done));
    if (config.onlineUrl) section.append(localized('p', copy.online, { url: config.onlineUrl }));
  }

  if (!welcome) {
    if (state.record && !state.resetPending) footer.append(button(copy.startOver, () => actions.dispatch({ type: 'request-reset' }), 'row'));
    section.append(footer);
  }
  root.replaceChildren(section);
  if (focusHeading) heading.focus();

  function updateDelivery(delivery: Delivery): void {
    if (!deliveryLine || !retry || !done) return;
    deliveryLine.textContent = delivery === 'idle' ? '' : copy[deliveryCopy[delivery]];
    deliveryLine.className = `delivery delivery-${delivery}`;
    retry.hidden = delivery !== 'failed' && delivery !== 'mismatch';
    done.disabled = delivery === 'sending';
  }
  updateDelivery(model.delivery);
  return { updateDelivery };
}
