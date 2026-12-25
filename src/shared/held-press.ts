/**
 * A button is drawn anew with its page, and a press ends on the button it began on: a page that redraws itself
 * waits for the finger. What `draw` draws comes at once, or when the press on `target` is over.
 */
export function afterPress(target: EventTarget): (draw: () => void) => void {
  let held = false;
  const late = new Set<() => void>();
  target.addEventListener('pointerdown', (e) => { held = (e as PointerEvent).button === 0; });
  // What the press itself changes is drawn at once.
  window.addEventListener('click', () => { held = false; }, true);
  const lifted = () => setTimeout(() => {
    held = false;
    const waiting = [...late];
    late.clear();
    for (const draw of waiting) draw();
  });
  for (const end of ['pointerup', 'pointercancel']) window.addEventListener(end, lifted);
  // The button can also be let go where the page does not hear of it.
  window.addEventListener('pointermove', (e) => { if (held && !e.buttons) lifted(); });
  return (draw) => {
    if (held) return void late.add(draw);
    late.delete(draw);
    draw();
  };
}
