import { addressCode } from '../core/address-code';
import { decodeRegistrationToken, describeToken } from '../core/token';
import { createAnchorCashOut } from './anchor-port';
import { pageMode, readOnlineConfig, RecipientNetworkError, type OnlineConfig } from './config';
import { usableToken } from './online-registration';
import { startOnline } from './online';
import type { CashOutPort } from './ports';
import { createAidKey, createRegistration, readConfig, type RecipientConfig } from './registration';
import { initialState, transition, type RecipientAction, type RecipientRecord } from './state';
import { createRecipientStorage } from './storage';
import { copy } from './strings';
import { drawPage, element, type Delivery, type RegistrationView } from './view';

function start(root: HTMLElement, config: RecipientConfig): void {
  const storage = createRecipientStorage(() => window.localStorage, config);
  if (storage.status === 'corrupt') {
    const message = element('p', copy.corruptOfflineStorage);
    message.setAttribute('role', 'alert');
    root.replaceChildren(message);
    return;
  }
  let saved = storage.load();
  if (saved?.token && !usableToken(saved.token, saved.recipient, config.networkPassphrase, config.usdcSac, config.referenceLedger)) {
    const { token: _token, registeredAt: _registeredAt, ...key } = saved;
    storage.save(key);
    saved = key;
  }
  let state = initialState(saved);
  let error: string | undefined;
  let preparationFailed = false;
  let preparing: RecipientRecord | undefined;
  let delivery: Delivery = 'idle';
  let sendController: AbortController | undefined;
  let updateDelivery: ((next: Delivery) => void) | undefined;
  let registration: RegistrationView | undefined;

  function render(focusHeading = false): void {
    const token = state.record?.token;
    let tokenError: string | undefined;
    if (state.step === 'registration' && token && token !== registration?.token) {
      registration = undefined;
      try {
        const decoded = decodeRegistrationToken(token, config.networkPassphrase);
        if (decoded.recipient !== state.record?.recipient || decoded.usdcSac !== config.usdcSac) {
          throw new Error('Registration does not match the recipient or USDC contract');
        }
        registration = { token, code: addressCode(decoded.recipient), description: describeToken(decoded) };
      } catch {
        tokenError = copy.savedTokenError;
      }
    }

    ({ updateDelivery } = drawPage(root, {
      config, state, registration, delivery, persistent: storage.persistent,
      error: error ?? tokenError, retryPreparation: preparationFailed,
    }, {
      dispatch,
      create() {
        try {
          dispatch({ type: 'create', ...createAidKey() });
        } catch {
          error = copy.keyError;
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
  }

  function dispatch(action: RecipientAction): void {
    const next = transition(state, action);
    if (next === state) return;
    if (next.record !== state.record && !storage.save(next.record)) {
      error = copy.resetStorageError;
      render();
      return;
    }

    const focusHeading = state.step !== next.step || state.resetPending !== next.resetPending;
    state = next;
    if (action.type === 'acknowledge') return;
    if (action.type === 'confirm-reset') {
      sendController?.abort();
      sendController = undefined;
      preparing = undefined;
      preparationFailed = false;
      registration = undefined;
      delivery = 'idle';
      error = undefined;
    } else if (action.type === 'continue' || action.type === 'create' || error === copy.resetStorageError) {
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
        error = copy.preparationError;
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

  document.title = config.programName;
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

export function startRecipientPage(root: HTMLElement, embedded: string, cashOutPort?: CashOutPort): void {
  document.title = copy.pageTitle;
  try {
    if (pageMode(window.isSecureContext, null) === 'offline') start(root, readConfig(embedded));
    else {
      const online = readOnlineConfig(JSON.parse(embedded));
      startOnline(root, online, cashOutPort ?? anchorPortFor(online));
      if (online.served === 'hosted' && window.isSecureContext && 'serviceWorker' in navigator) {
        void navigator.serviceWorker.register('sw.js').catch(() => {});
        void navigator.serviceWorker.ready.then(() => {
          const footer = element('footer');
          const status = element('p', copy.readyOffline);
          status.setAttribute('role', 'status');
          footer.append(status);
          root.after(footer);
        });
      }
    }
  } catch (error) {
    const message = element('p', error instanceof RecipientNetworkError ? copy.testnetOnly : copy.configError);
    message.setAttribute('role', 'alert');
    root.replaceChildren(message);
  }
}

const root = document.getElementById('recipient');
if (root) startRecipientPage(root, document.getElementById('farfield-config')?.textContent ?? 'null');
