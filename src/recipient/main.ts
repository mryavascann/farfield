import { addressCode } from '../core/address-code';
import { decodeRegistrationToken, describeToken } from '../core/token';
import { createAnchorCashOut } from './anchor-port';
import { pageMode, readOnlineConfig, RecipientNetworkError, type OnlineConfig } from './config';
import { browserLanguage, type LanguagePreference } from './language';
import { usableToken } from './online-registration';
import { startOnline } from './online';
import type { CashOutPort } from './ports';
import { createAidKey, createRegistration, readConfig, type RecipientConfig } from './registration';
import { initialState, transition, type RecipientAction, type RecipientRecord } from './state';
import { createRecipientStorage } from './storage';
import { strings, type CopyKey } from './strings';
import { isPractice } from '../shared/practice';
import { showWhereToPress } from './where-to-press';
import { drawPage, element, languageSelector, redrawLanguage, type Delivery, type RegistrationView } from './view';

function drawError(root: HTMLElement, key: CopyKey, preference: LanguagePreference): void {
  const message = element('p', strings[preference.language][key]);
  message.setAttribute('role', 'alert');
  const footer = element('footer');
  footer.append(languageSelector({
    language: preference.language,
    select(language) {
      preference.select(language);
      drawError(root, key, preference);
    },
  }));
  root.replaceChildren(message, footer);
}

function start(root: HTMLElement, config: RecipientConfig, preference: LanguagePreference): void {
  const storage = createRecipientStorage(() => window.localStorage, config);
  document.title = config.programName;
  if (storage.status === 'corrupt') {
    drawError(root, 'corruptOfflineStorage', preference);
    return;
  }
  let saved = storage.load();
  if (saved?.token && !usableToken(saved.token, saved.recipient, config.networkPassphrase, config.usdcSac, config.referenceLedger)) {
    const { token: _token, registeredAt: _registeredAt, ...key } = saved;
    storage.save(key);
    saved = key;
  }
  let state = initialState(saved);
  let error: CopyKey | undefined;
  let preparationFailed = false;
  let preparing: RecipientRecord | undefined;
  let delivery: Delivery = 'idle';
  let sendController: AbortController | undefined;
  let updateDelivery: ((next: Delivery) => void) | undefined;
  let registration: RegistrationView | undefined;

  function render(focusHeading = false): void {
    const token = state.record?.token;
    let tokenError: CopyKey | undefined;
    if (state.step === 'registration' && token && token !== registration?.token) {
      registration = undefined;
      try {
        const decoded = decodeRegistrationToken(token, config.networkPassphrase);
        if (decoded.recipient !== state.record?.recipient || decoded.usdcSac !== config.usdcSac) {
          throw new Error('Registration does not match the recipient or USDC contract');
        }
        registration = { token, code: addressCode(decoded.recipient), description: describeToken(decoded) };
      } catch {
        tokenError = 'savedTokenError';
      }
    }

    ({ updateDelivery } = drawPage(root, {
      config, state, registration, delivery, persistent: storage.persistent,
      error: error ?? tokenError, retryPreparation: preparationFailed,
      language: {
        language: preference.language,
        select(language) {
          preference.select(language);
          redrawLanguage(root, render);
        },
      },
    }, {
      dispatch,
      create() {
        try {
          dispatch({ type: 'create', ...createAidKey() });
        } catch {
          error = 'keyError';
          render();
        }
      },
      retryPreparation() {
        error = undefined;
        preparationFailed = false;
        render();
        advanceRegistration();
      },
      retrySend() {
        if (registration) void send(registration);
      },
    }, focusHeading));
    showWhereToPress(root, !state.resetPending && (state.step === 'welcome' || state.step === 'backup') ? state.step : undefined, preference.language);
  }

  function dispatch(action: RecipientAction): void {
    const next = transition(state, action);
    if (next === state) return;
    if (next.record !== state.record && !storage.save(next.record)) {
      if (storage.replaced) return window.location.reload();
      error = 'resetStorageError';
      render();
      return;
    }

    const focusHeading = state.step !== next.step || state.resetPending !== next.resetPending;
    state = next;
    if (action.type === 'acknowledge') return showWhereToPress(root, 'backup', preference.language);
    if (action.type === 'confirm-reset') {
      sendController?.abort();
      sendController = undefined;
      preparing = undefined;
      preparationFailed = false;
      registration = undefined;
      delivery = 'idle';
      error = undefined;
    } else if (action.type === 'continue' || action.type === 'create' || error === 'resetStorageError') {
      error = undefined;
    }
    render(focusHeading);
    advanceRegistration();
  }

  function advanceRegistration(): void {
    if (state.step !== 'registration' || state.resetPending || !state.record) return;
    if (!state.record.token && !preparing && !preparationFailed) void prepare(state.record);
    if (registration && config.served === 'kiosk' && delivery === 'idle') void send(registration);
  }

  async function prepare(record: RecipientRecord): Promise<void> {
    preparing = record;
    try {
      const token = await createRegistration(record, config, Math.floor(Date.now() / 1000));
      if (preparing === record) dispatch({ type: 'signed', token });
    } catch {
      if (preparing === record) {
        preparationFailed = true;
        error = 'preparationError';
        render();
      }
    } finally {
      if (preparing === record) preparing = undefined;
    }
  }

  async function send({ token, code }: RegistrationView): Promise<void> {
    if (sendController || state.step !== 'registration') return;
    const controller = new AbortController();
    sendController = controller;
    delivery = 'sending';
    updateDelivery?.(delivery);
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    let result: Delivery;
    try {
      const response = await fetch('/api/registrations', {
        method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
        signal: controller.signal,
      });
      const body = response.ok ? await response.json() as { ok?: boolean; addressCode?: string } | null : null;
      result = body?.ok !== true ? 'failed' : body.addressCode === code ? 'sent' : 'mismatch';
    } catch {
      result = 'failed';
    } finally {
      window.clearTimeout(timer);
    }
    if (sendController !== controller) return;
    sendController = undefined;
    delivery = result;
    updateDelivery?.(delivery);
  }

  render();
  advanceRegistration();
}

/** Cash out through the configured SEP-24 anchor; only in a secure context with an anchor set. */
export function anchorPortFor(online: OnlineConfig): CashOutPort | undefined {
  if (!online.anchorHomeDomain || !online.usdcIssuer) return undefined;
  return createAnchorCashOut({
    homeDomain: online.anchorHomeDomain,
    networkPassphrase: online.networkPassphrase,
    asset: { code: online.usdcAssetCode, issuer: online.usdcIssuer },
    maximum: online.cashOutLimits.maximum,
    allowedDomains: online.anchorAllowedDomains,
  });
}

/** Keep the hosted page on this device, and say so when the browser refuses. */
async function saveForOffline(page: ReturnType<typeof startOnline>): Promise<void> {
  // Private windows and in-app browsers can lack service workers altogether.
  const workers = (navigator as Partial<Navigator>).serviceWorker;
  if (!workers) return page.workerFailed();
  void workers.ready.then(page.workerReady);
  try {
    const registration = await workers.register('sw.js');
    const { installing } = registration;
    installing?.addEventListener('statechange', () => {
      if (installing.state === 'redundant' && !registration.active) page.workerFailed();
    });
  } catch {
    page.workerFailed();
  }
}

/** The practice phone scrolls without a bar, so its lower edge says whether the screen goes on. Where there is a button to press, its end is what counts. */
function showMoreBelow(root: HTMLElement): void {
  const page = document.documentElement;
  const look = () => {
    const button = root.querySelector('.primary');
    const left = button ? button.getBoundingClientRect().bottom - page.clientHeight : page.scrollHeight - page.clientHeight - page.scrollTop;
    page.classList.toggle('more', left > 12);
  };
  for (const event of ['scroll', 'resize', 'load']) window.addEventListener(event, look, { passive: true });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(look).observe(root);
}

export function startRecipientPage(root: HTMLElement, embedded: string, cashOutPort?: CashOutPort): void {
  const preference = browserLanguage();
  document.title = strings[preference.language].pageTitle;
  try {
    if (pageMode(window.isSecureContext, null) === 'offline') start(root, readConfig(embedded), preference);
    else {
      const online = readOnlineConfig(JSON.parse(embedded));
      // Only in the panel's frame. The same address opened by itself is somebody's own page.
      const practice = window.parent !== window && isPractice(window.location.search);
      if (practice) {
        document.documentElement.classList.add('practice');
        showMoreBelow(root);
      }
      const page = startOnline(root, online, cashOutPort ?? anchorPortFor(online), preference, practice);
      // The practice phone lives as long as the panel beside it; nothing of it is kept for later.
      if (online.served === 'hosted' && !practice) void saveForOffline(page);
    }
  } catch (error) {
    drawError(root, error instanceof RecipientNetworkError ? 'testnetOnly' : 'configError', preference);
  }
}

const root = document.getElementById('recipient');
if (root) startRecipientPage(root, document.getElementById('farfield-config')?.textContent ?? 'null');
