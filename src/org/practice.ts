/**
 * The practice phone beside the panel: the recipient page in a frame of its own. The panel is drawn
 * again and again; the frame never is, or the page in it would start over.
 */
import { PRACTICE_STORAGE_KEY, practiceUrl } from '../shared/practice';
import type { PanelConfig } from './config';
import { copy } from './strings';

/** Kept for this tab only: a reload finds the phone where it was. */
const OPEN_KEY = 'farfield-org/practice-phone';

export interface PracticePhone {
  readonly open: boolean;
  /** Address of the person in it, once they have made their key. */
  recipient(): string | undefined;
  show(): void;
  hide(): void;
  /** Forget the person in it and hand it to the next one. */
  restart(): void;
  /** On its turn the phone stands large in the middle and shows where to press; then it goes back to the side. */
  leads(on: boolean): void;
}

function remembered(): boolean {
  try {
    return sessionStorage.getItem(OPEN_KEY) === 'yes';
  } catch {
    return false;
  }
}

export function practicePhone(host: HTMLElement, config: PanelConfig, onClose: () => void): PracticePhone {
  const page = config.served === 'hosted' ? config.recipientUrl ?? 'recipient.html' : '/';
  let box: HTMLElement | undefined;
  let frame: HTMLIFrameElement | undefined;
  let leading = false;

  function inFrame(): Document | null {
    try {
      return frame?.contentDocument ?? null;
    } catch {
      return null;
    }
  }
  const hush = () => inFrame()?.documentElement.classList.toggle('hushed', !leading);

  function load(): void {
    const next = document.createElement('iframe');
    next.title = copy.practiceName;
    next.src = practiceUrl(page);
    next.addEventListener('load', () => {
      hush();
      box?.classList.toggle('practice-failed', !inFrame()?.getElementById('recipient'));
    });
    if (frame) frame.replaceWith(next);
    else box!.append(next);
    frame = next;
  }

  function show(): void {
    if (box) return;
    box = document.createElement('aside');
    box.className = 'practice-phone';
    box.setAttribute('aria-label', copy.practiceName);
    const bar = document.createElement('div');
    bar.className = 'practice-bar';
    const name = document.createElement('strong');
    name.textContent = copy.practiceName;
    const close = document.createElement('button');
    close.type = 'button';
    close.id = 'practice-close';
    close.textContent = copy.practiceClose;
    close.addEventListener('click', onClose);
    bar.append(name, close);
    const sorry = document.createElement('p');
    sorry.className = 'practice-sorry';
    const link = document.createElement('a');
    link.href = page;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = copy.openRecipient;
    sorry.append(`${copy.practiceFailed} `, link);
    box.append(bar, sorry);
    host.append(box);
    host.classList.add('with-phone');
    load();
    keep('yes');
  }

  function keep(open: 'yes' | null): void {
    try {
      if (open) sessionStorage.setItem(OPEN_KEY, open);
      else sessionStorage.removeItem(OPEN_KEY);
    } catch {
      // The phone is simply closed after a reload.
    }
  }

  function forget(): void {
    try {
      localStorage.removeItem(PRACTICE_STORAGE_KEY);
    } catch {
      // Without storage the page in the frame keeps nobody either.
    }
  }

  const phone: PracticePhone = {
    get open() { return !!box; },
    recipient() {
      try {
        const saved = JSON.parse(localStorage.getItem(PRACTICE_STORAGE_KEY) ?? 'null') as { recipient?: unknown } | null;
        return typeof saved?.recipient === 'string' ? saved.recipient : undefined;
      } catch {
        return undefined;
      }
    },
    show,
    hide() {
      box?.remove();
      box = frame = undefined;
      host.classList.remove('with-phone', 'phone-leads');
      keep(null);
    },
    restart() {
      forget();
      if (box) load();
    },
    leads(on) {
      leading = on;
      host.classList.toggle('phone-leads', on && !!box);
      hush();
    },
  };
  if (remembered()) show();
  return phone;
}
