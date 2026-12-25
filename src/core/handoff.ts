/**
 * Hand a registration token from a recipient tab to the organisation panel open in
 * the same browser (same origin), for the hosted demo where there is no field kiosk.
 * BroadcastChannel when the browser has it, otherwise a `localStorage` write that the
 * panel sees as a `storage` event. Pure message checks; no network.
 */

export const HANDOFF_CHANNEL = 'farfield-handoff/v1';
/** localStorage key used when BroadcastChannel is missing. */
export const HANDOFF_STORAGE_KEY = 'farfield-handoff/v1';

export type HandoffMessage =
  | { type: 'registration'; token: string; id: string }
  | { type: 'received'; id: string; addressCode: string }
  | { type: 'rejected'; id: string; reason?: string }
  /** A recipient tab asks whether an organisation panel is open; the panel answers with the same id. */
  | { type: 'ping' | 'pong'; id: string };

const TOKEN_SHAPE = /^FF1\.[A-Z2-7]{200,300}$/i;

/** The message if it has one of the expected shapes, else null. Tokens are checked again on receipt. */
export function readHandoff(value: unknown): HandoffMessage | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || v.id.length === 0 || v.id.length > 64) return null;
  if (v.type === 'registration' && typeof v.token === 'string' && TOKEN_SHAPE.test(v.token.trim())) {
    return { type: 'registration', token: v.token.trim(), id: v.id };
  }
  if (v.type === 'received' && typeof v.addressCode === 'string' && /^\d{4}$/.test(v.addressCode)) {
    return { type: 'received', id: v.id, addressCode: v.addressCode };
  }
  if (v.type === 'ping' || v.type === 'pong') return { type: v.type, id: v.id };
  if (v.type === 'rejected') {
    if (v.reason === undefined) return { type: 'rejected', id: v.id };
    if (typeof v.reason === 'string' && v.reason.length <= 512) return { type: 'rejected', id: v.id, reason: v.reason };
  }
  return null;
}

export interface HandoffEndpoint {
  post(message: HandoffMessage): void;
  close(): void;
}

/** Firefox has BroadcastChannel and still refuses it while the storage of all sites is blocked. */
function openChannel(): BroadcastChannel | undefined {
  try {
    return new BroadcastChannel(HANDOFF_CHANNEL);
  } catch {
    return undefined;
  }
}

/** Open the channel; `onMessage` receives checked messages only. */
export function openHandoff(onMessage: (m: HandoffMessage) => void): HandoffEndpoint {
  const channel = openChannel();
  if (channel) {
    channel.onmessage = (event) => {
      const m = readHandoff(event.data);
      if (m) onMessage(m);
    };
    return { post: (m) => channel.postMessage(m), close: () => channel.close() };
  }
  const listener = (event: StorageEvent) => {
    if (event.key !== HANDOFF_STORAGE_KEY || !event.newValue) return;
    try {
      const m = readHandoff(JSON.parse(event.newValue));
      if (m) onMessage(m);
    } catch {
      /* not ours */
    }
  };
  window.addEventListener('storage', listener);
  return {
    post: (m) => {
      try {
        window.localStorage.setItem(HANDOFF_STORAGE_KEY, JSON.stringify({ ...m, at: Date.now() }));
      } catch {
        /* storage unavailable */
      }
    },
    close: () => window.removeEventListener('storage', listener),
  };
}
