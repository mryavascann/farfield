/**
 * The backup card over the whole screen, large enough to copy its words by hand. It is drawn from what
 * the page already holds when somebody opens it and is gone again once it is closed: nothing of it is
 * saved, sent or written to the address.
 */
const OPEN = 'large-card';

/** A browser without modal dialogs keeps the card as it is. */
export const canShowLarge = (): boolean => typeof HTMLDialogElement !== 'undefined' && 'showModal' in HTMLDialogElement.prototype;

export function showLarge(name: string, close: string, contents: HTMLElement[]): void {
  const dialog = document.createElement('dialog');
  dialog.className = OPEN;
  const top = document.createElement('div');
  top.className = 'large-top';
  const title = document.createElement('h2');
  title.id = `${OPEN}-title`;
  title.textContent = name;
  dialog.setAttribute('aria-labelledby', title.id);
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = close;
  button.addEventListener('click', () => dialog.close());
  top.append(title, button);
  const body = document.createElement('div');
  body.className = 'large-body';
  body.append(...contents);
  dialog.append(top, body);

  // The phone's way back closes the card instead of leaving the page.
  const back = () => dialog.close();
  window.history.pushState(OPEN, '');
  window.addEventListener('popstate', back);
  dialog.addEventListener('close', () => {
    window.removeEventListener('popstate', back);
    if (window.history.state === OPEN) window.history.back();
    dialog.remove();
    document.documentElement.classList.remove('covered');
    // The page may have been drawn again underneath; its card is the one to return to.
    document.querySelector<HTMLElement>('.backup-card .larger')?.focus({ preventScroll: true });
  });
  document.body.append(dialog);
  document.documentElement.classList.add('covered');
  dialog.showModal();
}
