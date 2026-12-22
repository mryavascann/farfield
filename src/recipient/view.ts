import { addressCode } from '../core/address-code';
import { keypairFromMnemonic, normalizeMnemonic } from '../core/mnemonic';
import { backupPng } from './backup-image';
import { createBackupQr, createRegistrationQr, QR_MARGIN_MODULES } from './backup';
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

export function button(text: string, action: () => void, primary = false): HTMLButtonElement {
  const node = element('button', text);
  node.type = 'button';
  if (primary) node.className = 'primary';
  node.addEventListener('click', action);
  return node;
}

/** A language-only redraw keeps the same disclosures in the same order. */
export function redrawLanguage(root: HTMLElement, render: (focus: boolean) => void): void {
  const expanded = Array.from(root.querySelectorAll('details'), (details) => details.open);
  render(true);
  root.querySelectorAll('details').forEach((details, index) => { details.open = expanded[index] ?? false; });
}

/** Redraw for news the person did not ask for: the control they were on keeps the focus. */
export function keepFocus(root: HTMLElement, render: () => void): void {
  const active = document.activeElement;
  const label = active && active !== document.body && root.contains(active) ? active.textContent : undefined;
  render();
  if (label === undefined) return;
  Array.from(root.querySelectorAll<HTMLElement>('button, a, summary'))
    .find((node) => node.textContent === label)?.focus({ preventScroll: true });
}

export function languageSelector(preference: LanguagePreference): HTMLElement {
  const label = element('label', strings[preference.language].language);
  label.className = 'language-selector';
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
  label.append(select);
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

/** Decorative check mark for finished states; the heading carries the meaning. */
export function successMark(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'success-mark');
  const circle = document.createElementNS(ns, 'circle');
  circle.setAttribute('cx', '24');
  circle.setAttribute('cy', '24');
  circle.setAttribute('r', '22');
  circle.setAttribute('fill', 'currentColor');
  const tick = document.createElementNS(ns, 'path');
  tick.setAttribute('d', 'M14 25l7 7 13-15');
  tick.setAttribute('fill', 'none');
  tick.setAttribute('stroke', '#fff');
  tick.setAttribute('stroke-width', '4.5');
  tick.setAttribute('stroke-linecap', 'round');
  tick.setAttribute('stroke-linejoin', 'round');
  svg.append(circle, tick);
  return svg;
}

const STEPS: RecipientState['step'][] = ['welcome', 'backup', 'registration', 'done'];

function progress(step: RecipientState['step']): HTMLElement {
  const bar = element('div');
  bar.className = 'progress';
  bar.setAttribute('aria-hidden', 'true');
  const at = STEPS.indexOf(step);
  STEPS.forEach((_, index) => {
    const segment = element('span');
    if (index <= at) segment.className = 'on';
    bar.append(segment);
  });
  return bar;
}

function image(src: string, alt: string): HTMLImageElement {
  const node = ltr(element('img'));
  node.src = src;
  node.alt = alt;
  return node;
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
  const list = ltr(element('ol'));
  list.className = 'backup-words';
  list.lang = 'en';
  for (const word of words) list.append(element('li', word));
  const key = element('div');
  key.className = 'backup-secret';
  key.append(element('h3', copy.backupSecretKey), ...keyLines.map((line) => ltr(element('code', line))));
  const cell = 4;
  contents.append(
    element('h2', copy.backupCard),
    image(qr.createDataURL(cell, QR_MARGIN_MODULES * cell), copy.backupQr),
    list, localized('p', copy.addressCode, { code }), key, element('p', copy.backupWarning), element('p', copy.backupEnglishWords),
  );
  card.append(contents);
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
  }).catch(() => card.prepend(element('p', copy.backupImageError)));
  return card;
}

function renderRegistration(section: HTMLElement, registration: RegistrationView, copy: RecipientCopy): void {
  const cell = 6;
  const qr = createRegistrationQr(registration.token);
  const qrImage = image(qr.createDataURL(cell, QR_MARGIN_MODULES * cell), copy.registrationQr);
  qrImage.className = 'registration-qr';
  const code = localized('p', copy.showCode, { code: registration.code });
  code.className = 'address-code';

  const { signs, amount, sender } = registration.description;
  const details = whatISigned(
    signs === 'trust' ? copy.acceptUsdc : signs,
    fill(copy.amount, { value: String(amount ?? copy.none) }),
    fill(copy.sender, { value: String(sender ?? copy.none) }),
    registration.token, copy,
  );
  section.append(qrImage, code, details);
}

/** The "What I signed" disclosure: the signed scope first, then the token it is encoded in. */
export function whatISigned(scope: string, amount: string, sender: string, token: string, copy: RecipientCopy): HTMLDetailsElement {
  const details = element('details');
  details.className = 'signed';
  const lines = element('div');
  lines.className = 'signed-scope';
  const yes = element('p', scope);
  yes.className = 'signed-yes';
  const noAmount = element('p', amount);
  noAmount.className = 'signed-no';
  const noSender = element('p', sender);
  noSender.className = 'signed-no';
  lines.append(yes, noAmount, noSender);
  const label = element('p', copy.tokenLabel);
  label.className = 'token-label';
  label.setAttribute('aria-hidden', 'true');
  details.append(element('summary', copy.whatISigned), lines, label, registrationToken(token, copy));
  return details;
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
  const title = state.resetPending ? copy.startOver : {
    welcome: config.programName, backup: copy.backupTitle, registration: copy.registrationTitle, done: copy.doneTitle,
  }[state.step];
  const heading = element('h1', title);
  heading.tabIndex = -1;
  if (!state.resetPending) section.append(progress(state.step));
  section.append(heading);
  let deliveryLine: HTMLElement | undefined;
  let retry: HTMLButtonElement | undefined;
  let done: HTMLButtonElement | undefined;

  if (state.resetPending) {
    const erase = button(copy.confirmReset, () => actions.dispatch({ type: 'confirm-reset' }), true);
    erase.classList.add('danger');
    section.append(
      element('p', copy.resetWarning),
      erase,
      button(copy.cancel, () => actions.dispatch({ type: 'cancel-reset' })),
    );
  } else if (state.step === 'welcome') {
    section.append(element('p', copy.welcome), button(copy.createKey, actions.create, true));
    if (language) section.append(languageSelector(language));
  } else if (state.step === 'backup' && state.record) {
    const checkbox = element('input');
    checkbox.type = 'checkbox';
    checkbox.checked = state.backupAcknowledged;
    const label = element('label');
    label.className = 'confirm-check';
    label.append(checkbox, copy.backupSaved);
    const next = button(copy.continue, () => actions.dispatch({ type: 'continue' }), true);
    next.disabled = !checkbox.checked;
    checkbox.addEventListener('change', () => {
      next.disabled = !checkbox.checked;
      actions.dispatch({ type: 'acknowledge', checked: checkbox.checked });
    });
    const card = backupCard(state.record.mnemonic, addressCode(state.record.recipient), language?.language ?? 'en');
    section.append(element('p', copy.backupInstruction), card, label, next);
  } else if (state.step === 'registration') {
    if (registration) {
      renderRegistration(section, registration, copy);
      if (config.served === 'kiosk') {
        deliveryLine = element('p');
        deliveryLine.setAttribute('role', 'status');
        retry = button(copy.tryAgain, actions.retrySend);
        section.append(deliveryLine, retry);
      }
      done = button(copy.doneButton, () => actions.dispatch({ type: 'finish', at: new Date().toISOString() }), true);
      section.append(done);
    } else if (model.retryPreparation) {
      section.append(button(copy.tryAgain, actions.retryPreparation, true));
    } else if (!model.error) {
      const preparing = element('p', copy.preparing);
      preparing.className = 'loading';
      preparing.setAttribute('role', 'status');
      section.append(preparing);
    }
  } else if (state.step === 'done') {
    heading.before(successMark());
    section.append(element('p', copy.done));
    if (config.onlineUrl) section.append(localized('p', copy.online, { url: config.onlineUrl }));
  }

  if (model.error) {
    const error = element('p', copy[model.error]);
    error.setAttribute('role', 'alert');
    heading.after(error);
  }
  const footer = element('footer');
  if (!model.persistent) footer.append(element('p', copy.storageWarning));
  footer.append(element('p', copy.offline));
  if (config.served === 'kiosk') footer.append(element('p', copy.localOnly));
  if (state.record && !state.resetPending) footer.append(button(copy.startOver, () => actions.dispatch({ type: 'request-reset' })));
  // The welcome screen already shows the language list in its main section.
  if (language && state.step !== 'welcome') footer.append(languageSelector(language));
  root.replaceChildren(section, footer);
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
