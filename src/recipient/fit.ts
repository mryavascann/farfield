/** The smallest the practice phone's screen is drawn, in percent of its usual size. */
const SMALLEST = 72;

/** The button and all of its words stand in the window without scrolling. */
function fits(button: HTMLElement): boolean {
  const page = document.documentElement;
  const words = document.createRange();
  words.selectNodeContents(button);
  const box = button.getBoundingClientRect();
  return box.bottom + page.scrollTop <= page.clientHeight + 0.5 && words.getBoundingClientRect().top >= box.top;
}

function fit(root: HTMLElement): void {
  const { style } = document.documentElement;
  const button = root.querySelector<HTMLElement>('.primary');
  style.removeProperty('--fit');
  for (let percent = 96; button && !fits(button); percent -= 4) {
    // Where that is not enough, the screen keeps its size and scrolls.
    if (percent < SMALLEST) return void style.removeProperty('--fit');
    style.setProperty('--fit', String(percent / 100));
  }
}

/**
 * The practice phone is as low as the panel's window leaves it, and some languages need half as much room again
 * as English: its whole screen is drawn a little smaller there, until its button is in sight. Again for every new
 * screen, and when a picture or a font comes later.
 */
export function keepFitting(root: HTMLElement, then = () => {}): void {
  const again = () => {
    if (document.documentElement.classList.contains('practice')) fit(root);
    then();
  };
  window.addEventListener('resize', again, { passive: true });
  if (typeof MutationObserver !== 'undefined') new MutationObserver(again).observe(root, { childList: true });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(again).observe(root);
}
