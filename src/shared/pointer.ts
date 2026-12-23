/**
 * The pointer that shows where to press next: a mouse arrow with a click wave at its tip, or the size
 * of a fingertip on a touch screen, and two words. There is one for the whole page. It blinks three
 * times when it comes to a new place, then stays there quietly until the place is pressed.
 *
 *   pointAt(button)              show it at the button
 *   pointAt(button, { step })    the same step does not blink again and stays away once it was pressed,
 *                                also when the page has drawn its button anew
 *   pointAt(button, { within })  its words stay on this part of the page and off the text there
 *   stopPointing()               take it away
 *
 * It brings its own style and needs nothing from the page. It never takes a press, and screen readers
 * do not hear it: the button's own name says what to do.
 */
export interface Box { left: number; top: number; width: number; height: number }
export interface Size { width: number; height: number }
export type PointerKind = 'mouse' | 'touch';
export interface PointOptions {
  /** A name for this moment of the page. Without one, the element itself is the moment. */
  step?: string;
  /** Other words than "Click here" and "Tap here". */
  label?: string;
  /** The part of the page its words may stand on. They keep off its text, its other controls and whatever lies over it. */
  within?: Element;
}

const ARROW: Size = { width: 33, height: 49 };
const FINGER = 44;
const EDGE = 6;
const GAP = 6;
const BLINKS = 3;

const between = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/**
 * The tip in the window, and the label's corner seen from the tip. The words of the target stay free.
 * The label takes the first place in the window that is `free`; without one it stands where it would anyway.
 */
export function placePointer(
  target: Box, view: Size, label: Size, kind: PointerKind, free: (label: Box) => boolean = () => true,
): { x: number; y: number; label: { x: number; y: number } } {
  const right = target.left + target.width;
  const bottom = target.top + target.height;
  const labelLeft = (wanted: number) => between(wanted, EDGE, Math.max(EDGE, view.width - EDGE - label.width));
  const over = target.top - GAP - label.height;
  type Corner = [left: number, top: number];
  const before: Corner = [target.left - GAP - label.width, target.top + (target.height - label.height) / 2];
  const pick = (places: Corner[], usual: Corner): Corner => places.find(([left, top]) => left >= EDGE && left + label.width <= view.width - EDGE
    && top >= EDGE && top + label.height <= view.height - EDGE && free({ left, top, ...label })) ?? usual;
  if (kind === 'touch') {
    const reach = FINGER / 2;
    const x = between(right - between(target.width * 0.1, 10, 26), reach + EDGE, view.width - reach - EDGE);
    const y = between(target.top + target.height / 2, reach + EDGE, view.height - reach - EDGE);
    const above = Math.min(target.top, y - reach) - GAP - label.height;
    const below = Math.max(bottom, y + reach) + GAP;
    const left = labelLeft(x + reach - label.width);
    const [labelX, labelY] = pick([[left, above], [left, below], [labelLeft(target.left), above], [labelLeft(target.left), below], before], [left, above >= EDGE ? above : below]);
    return { x, y, label: { x: labelX - x, y: labelY - y } };
  }
  // The arrow hangs from the lower right corner, so that most of it is beside the target.
  const x = between(right - between(target.width * 0.16, 8, 30), EDGE, view.width - EDGE - ARROW.width);
  const y = between(bottom - between(target.height * 0.3, 6, 18), EDGE, view.height - EDGE - ARROW.height);
  const beside: Corner = [x + ARROW.width + GAP, Math.min(y + 18, view.height - EDGE - label.height)];
  // Right of the arrow; else under the target at its left; else, at the window's edge, over the target.
  const lower: Corner = [labelLeft(x - GAP - label.width), Math.max(bottom, y) + GAP];
  const upper: Corner = [labelLeft(right - label.width), Math.max(EDGE, over)];
  const usual = beside[0] + label.width <= view.width - EDGE ? beside : lower[1] + label.height <= view.height - EDGE ? lower : upper;
  const under: Corner = [labelLeft(x + ARROW.width - label.width), Math.max(bottom, y + ARROW.height) + GAP];
  const [labelX, labelY] = pick([beside, lower, under, [upper[0], over], [labelLeft(target.left), over], [labelLeft(target.left), bottom + GAP], before], usual);
  return { x, y, label: { x: labelX - x, y: labelY - y } };
}

export const pointerStyles = `
.press-pointer { position: fixed; top: 0; left: 0; z-index: 2147483000; width: 0; height: 0; pointer-events: none; visibility: hidden; }
.press-pointer.seen { visibility: visible; }
.press-pointer svg { position: absolute; top: -2.4px; left: -2.4px; width: 37.6px; height: 54px; overflow: visible; fill: #fff; stroke: #052c38; stroke-width: 2.4; stroke-linejoin: round; filter: drop-shadow(0 2px 3px rgba(3, 24, 32, .45)); transform-origin: 2.4px 2.4px; }
.press-pointer.touch svg { display: none; }
.press-pointer i { position: absolute; top: -13px; left: -13px; width: 26px; height: 26px; border: 3px solid #fff; border-radius: 50%; box-shadow: 0 0 0 2px #052c38, inset 0 0 0 2px #052c38; }
.press-pointer.touch i { top: -22px; left: -22px; width: 44px; height: 44px; border-width: 4px; }
.press-pointer.mouse i { opacity: .9; }
.press-pointer i + i { opacity: 0; }
.press-pointer b { position: absolute; top: 0; left: 0; padding: 7px 11px 6px; border-radius: 5px; background: #052c38; box-shadow: 0 0 0 2px #fff; color: #fff; font: 800 16px/1.05 var(--font-body, system-ui, sans-serif); letter-spacing: 0; text-transform: none; text-shadow: none; white-space: nowrap; }
.press-pointer.blinks { animation: press-pointer-blink 1.05s ease-in-out ${BLINKS}; }
.press-pointer.blinks svg { animation: press-pointer-press 1.05s ease-in-out ${BLINKS}; }
.press-pointer.blinks i { animation: press-pointer-wave 1.05s ease-out ${BLINKS}; }
.press-pointer.blinks i + i { animation-delay: .22s; }
@keyframes press-pointer-blink { 0%, 100% { opacity: .15; } 22%, 82% { opacity: 1; } }
@keyframes press-pointer-press { 0%, 22%, 52%, 100% { transform: none; } 34% { transform: scale(.84); } }
@keyframes press-pointer-wave { 0%, 30% { opacity: .9; transform: scale(.45); } 90%, 100% { opacity: 0; transform: scale(2); } }
@media (prefers-reduced-motion: reduce) { .press-pointer, .press-pointer * { animation: none !important; } }
@media print { .press-pointer { display: none; } }`;

const CONTROL = 'a, button, summary, label, input, select, textarea, [role="button"], [role="switch"]';
/** What has a body of its own, with or without words in it. */
const SOLID = 'button, input, select, textarea, img, svg, video, iframe';

let pointer: HTMLElement | undefined;
let words: HTMLElement;
let goal: Element | null = null;
let moment: string | Element | null = null;
let pressed = false;
/** Blinks once it can be seen. */
let fresh = false;
let own: string | undefined;
let part: Element | undefined;
let frame = 0;
let quiet = 0;
let place = '';
/** Where the target was when the place of the words was last looked for, and when that was. */
let looked = { at: '', time: 0, found: { x: 0, y: 0, label: { x: 0, y: 0 } } };

const mouse = () => matchMedia('(hover: hover) and (pointer: fine)');
const kindNow = (): PointerKind => (mouse().matches ? 'mouse' : 'touch');

function build(): HTMLElement {
  const style = document.createElement('style');
  style.textContent = pointerStyles;
  document.head.append(style);
  pointer = document.createElement('div');
  pointer.className = 'press-pointer';
  pointer.setAttribute('aria-hidden', 'true');
  pointer.innerHTML = '<i></i><i></i><svg viewBox="-2 -2 32 46"><path d="M0 0V33.5L7.8 26.2L13 38.6L18.8 36.1L13.6 24H24Z"/></svg><b></b>';
  words = pointer.querySelector('b')!;
  pointer.addEventListener('animationend', (event) => { if (event.target === pointer) pointer!.classList.remove('blinks'); });
  // Whatever moves the target, the pointer goes with it.
  for (const event of ['scroll', 'resize', 'transitionrun', 'animationstart', 'toggle', 'load']) addEventListener(event, wake, { capture: true, passive: true });
  setInterval(() => { if (goal) wake(); }, 300);
  document.addEventListener('click', ({ target }) => {
    if (!goal || !(target instanceof Node) || !(goal.closest(CONTROL) ?? goal).contains(target)) return;
    pressed = true;
    goal = null;
    draw();
  }, true);
  return pointer;
}

/** In the window, drawn, open to a press and with nothing over it. */
function open(target: Element, x: number, y: number): boolean {
  if (!target.isConnected || !target.getClientRects().length || getComputedStyle(target).visibility !== 'visible') return false;
  const control = target.closest(CONTROL) ?? target;
  const hit = document.elementFromPoint(x, y);
  return !control.matches(':disabled') && !!hit && control.contains(hit);
}

/** Drawn text of this element itself in the box. */
function reads(element: Element, box: Box): boolean {
  const range = document.createRange();
  return [...element.childNodes].some((node) => {
    if (node.nodeType !== Node.TEXT_NODE || !node.textContent!.trim()) return false;
    range.selectNodeContents(node);
    return [...range.getClientRects()].some((line) => line.left < box.left + box.width && line.right > box.left && line.top < box.top + box.height && line.bottom > box.top);
  });
}

/** Nothing there but the ground of `region`. Looked at in a grid finer than a line of text. */
function isFree(box: Box, region: Element): boolean {
  const ground = region.getBoundingClientRect();
  if (box.left < ground.left + EDGE || box.left + box.width > ground.right - EDGE || box.top < ground.top || box.top + box.height > ground.bottom) return false;
  for (let i = 0; i <= 8; i++) {
    for (let j = 0; j <= 3; j++) {
      const hit = document.elementFromPoint(box.left + (box.width * i) / 8, box.top + (box.height * j) / 3);
      if (!hit || !region.contains(hit) || hit.closest(SOLID) || reads(hit, box)) return false;
    }
  }
  return true;
}

function draw(): void {
  if (!pointer) return;
  let next = '';
  if (goal) {
    const kind = kindNow();
    pointer.classList.toggle('mouse', kind === 'mouse');
    pointer.classList.toggle('touch', kind === 'touch');
    const text = own ?? (kind === 'mouse' ? 'Click here' : 'Tap here');
    if (words.textContent !== text) words.textContent = text;
    const box = goal.getBoundingClientRect();
    const ground = part;
    const view = { width: document.documentElement.clientWidth, height: innerHeight };
    const at = [kind, box.left, box.top, box.width, box.height, view.width, view.height, words.offsetWidth].join();
    // What stands around a target that stays where it is, is looked at a few times a second.
    if (at !== looked.at || performance.now() - looked.time > 250) {
      looked = { at, time: performance.now(), found: placePointer(box, view, { width: words.offsetWidth + 2, height: words.offsetHeight + 2 }, kind, ground && ((label) => isFree(label, ground))) };
    }
    const { x, y, label } = looked.found;
    // The tip at a round corner is outside it; the middle tells whether something lies over the target.
    if (open(goal, box.left + box.width / 2, box.top + box.height / 2)) next = `translate(${Math.round(x)}px, ${Math.round(y)}px)|translate(${Math.round(label.x)}px, ${Math.round(label.y)}px)`;
  }
  quiet = next === place ? quiet + 1 : 0;
  if (next === place) return;
  place = next;
  pointer.classList.toggle('seen', !!next);
  if (!next) return;
  [pointer.style.transform, words.style.transform] = next.split('|') as [string, string];
  if (fresh) pointer.classList.add('blinks');
  fresh = false;
}

/** Every frame while something moves; then only when the page says that something may have. */
function wake(): void {
  quiet = 0;
  if (!frame && goal) frame = requestAnimationFrame(follow);
}
function follow(): void {
  frame = 0;
  draw();
  if (goal && quiet < 20) frame = requestAnimationFrame(follow);
}

export function pointAt(target: Element | null | undefined, { step, label, within }: PointOptions = {}): void {
  if (!target) return stopPointing();
  const now = step ?? target;
  const known = now === moment;
  if (known && pressed) return;
  const node = pointer ?? build();
  goal = target;
  own = label;
  part = within;
  looked.at = '';
  moment = now;
  pressed = false;
  // In front of an open dialog as well.
  const home = target.closest('dialog[open]') ?? document.body;
  if (node.parentElement !== home) home.append(node);
  if (!known) {
    node.classList.remove('blinks', 'seen');
    place = '';
    void node.offsetWidth;
    fresh = true;
  }
  draw();
  wake();
}

export function stopPointing(): void {
  goal = null;
  moment = null;
  pressed = false;
  draw();
}
