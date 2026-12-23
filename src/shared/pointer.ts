/**
 * The pointer that shows where to press next: a mouse arrow with a click wave at its tip, or the size
 * of a fingertip on a touch screen, and two words. There is one for the whole page. It comes gliding from
 * the right of the window, blinks three times on the thing to press and stays there until that is pressed.
 *
 *   pointAt(button)              show it on the button, near its middle and off its words
 *   pointAt(switch, { at })      with its tip on this part of the target
 *   pointAt(button, { step })    the same step does not blink again and stays away once it was pressed,
 *                                also when the page has drawn its button anew
 *   pointAt(button, { within })  its words stay on this part of the page and off the text and the other
 *                                buttons there; where no such place is, they are left out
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
  /** The part of the target the tip stands on: the knob of a switch. Of something to tick it is the box, without being told. */
  at?: Element;
  /** The part of the page its words may stand on. They keep off its text, its other controls and whatever lies over it. */
  within?: Element;
}
/** What is on the target: the part to stand on, or the words and pictures to keep off, and whether they run from right to left. */
export interface OnTarget { spot?: Box; filled?: readonly Box[]; rtl?: boolean }

const ARROW: Size = { width: 33, height: 49 };
const FINGER = 44;
/** Half the ring at the tip of the arrow, and what is left free between it and a word. */
const RING = 13;
const CLEAR = 5;
const EDGE = 6;
/** How far from the right edge it sets out: a scroll bar that appears there meanwhile does not cover it. */
const START = 24;
const GAP = 6;
const BLINKS = 3;
/** How long it takes to come, in seconds. */
const COME = 0.9;

const between = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const around = (x: number, y: number, reach: number): Box => ({ left: x - reach, top: y - reach, width: reach * 2, height: reach * 2 });
/** How far apart two boxes are, 0 where they meet. */
const apart = (a: Box, b: Box) => Math.hypot(
  Math.max(0, a.left - b.left - b.width, b.left - a.left - a.width), Math.max(0, a.top - b.top - b.height, b.top - a.top - a.height),
);
const meet = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

const common = (a: Box, b: Box) => Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left))
  * Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
/** The part of a stretch that lies between two bounds; where there is none, its end that is nearest to them. */
const within = (from: number, to: number, low: number, high: number): [number, number] => [between(low, from, to), between(high, from, to)];

/** As near to the middle of the target as its words let the ring be, and the arrow where possible. Where it cannot be free of them, it stands at their end. */
function tipOn({ left, top, width, height }: Box, view: Size, kind: PointerKind, { spot, filled = [], rtl = false }: OnTarget): { x: number; y: number } {
  const touch = kind === 'touch';
  const reach = touch ? FINGER / 2 : RING;
  // The whole pointer is in the window, unless too little of the target is: then its tip is still on it.
  const across = (from: number, to: number) => within(from, to, touch ? reach + EDGE : EDGE, view.width - EDGE - (touch ? reach : ARROW.width));
  const down = (from: number, to: number) => within(from, to, touch ? reach + EDGE : EDGE, view.height - EDGE - (touch ? reach : ARROW.height));
  // The arrow hangs down to the right of its tip: a little past the middle, a picture under it can still be seen.
  if (spot) {
    return {
      x: between(spot.left + spot.width * (touch ? 0.5 : 0.6), ...across(spot.left + 2, spot.left + spot.width - 2)),
      y: between(spot.top + spot.height * (touch ? 0.5 : 0.62), ...down(spot.top + 2, spot.top + spot.height - 2)),
    };
  }
  const inset = { x: Math.min(6, width / 3), y: Math.min(6, height / 3) };
  const [[x0, x1], [y0, y1]] = [across(left + inset.x, left + width - inset.x), down(top + inset.y, top + height - inset.y)];
  const middle = { x: left + width / 2, y: top + height / 2 };
  // A fingertip is on the target as a whole, as far as a small one has the room. Of an arrow it is the tip that counts.
  const clear = touch ? Math.min(reach, width / 2 - 6) : 0;
  let free: { x: number; y: number; cost: number } | undefined;
  let last: { x: number; y: number; cost: number } | undefined;
  const [columns, rows] = [Math.max(1, Math.ceil((x1 - x0) / 6)), Math.max(1, Math.ceil((y1 - y0) / 6))];
  for (let i = 0; i <= columns; i++) {
    for (let j = 0; j <= rows; j++) {
      const [x, y] = [x0 + ((x1 - x0) * i) / columns, y0 + ((y1 - y0) * j) / rows];
      const arrow = { left: x, top: y, ...ARROW };
      const far = Math.hypot(x - middle.x, (y - middle.y) * 1.6);
      const covered = filled.reduce((sum, box) => sum + common(touch ? around(x, y, reach) : arrow, box), 0);
      // Where both sides are as good it is at the end of the words: their beginning is read first.
      const before = rtl ? x > middle.x : x < middle.x;
      if (Math.min(x - left, left + width - x) >= clear && !filled.some((box) => meet(around(x, y, reach + CLEAR), box))) {
        const cost = far + (!touch && covered ? 60 + covered * 0.3 : 0) + (before ? 14 : 0);
        if (!free || cost < free.cost) free = { x, y, cost };
      }
      const cost = covered + far * 0.1 + (before ? 1e6 : 0);
      if (!last || cost < last.cost) last = { x, y, cost };
    }
  }
  return free ?? last ?? middle;
}

/**
 * The tip in the window, and the label's corner seen from the tip. The words of the target stay free.
 * The label takes the nearest place to the tip that is `free`. Without one there is no label: the tip on
 * the target says enough, and words over something else to press would say something wrong.
 */
export function placePointer(
  target: Box, view: Size, label: Size, kind: PointerKind, free: (label: Box) => boolean = () => true, on: OnTarget = {},
): { x: number; y: number; label: { x: number; y: number } | null } {
  const right = target.left + target.width;
  const bottom = target.top + target.height;
  const { x, y } = tipOn(target, view, kind, on);
  const mark: Box = kind === 'touch' ? around(x, y, FINGER / 2) : { left: x, top: y, ...ARROW };
  const [markRight, markBottom] = [mark.left + mark.width, mark.top + mark.height];
  const middle = mark.top + (mark.height - label.height) / 2;
  const centred = mark.left + (mark.width - label.width) / 2;
  // Over and under the target it does not stick out at its side.
  const along = label.width + GAP * 2 < target.width ? between(centred, target.left + GAP, right - GAP - label.width) : centred;
  const [over, under] = [target.top - GAP - label.height, Math.max(bottom, markBottom) + GAP];
  const corners: [left: number, top: number][] = [
    [Math.max(right, markRight) + GAP, middle],
    [along, Math.min(over, mark.top - GAP - label.height)], [along, under],
    [x - GAP - label.width, Math.max(bottom, y) + GAP], [right - label.width, over], [target.left, over], [target.left, under],
    [Math.min(target.left, mark.left) - GAP - label.width, middle],
    // On the target itself, beside the tip.
    [markRight + GAP, middle], [centred, mark.top - GAP - label.height], [centred, markBottom + GAP],
  ];
  const { filled = [], spot } = on;
  const places = corners.map(([left, top], rank) => {
    const box: Box = {
      left: between(left, EDGE, Math.max(EDGE, view.width - EDGE - label.width)), top: between(top, EDGE, Math.max(EDGE, view.height - EDGE - label.height)), ...label,
    };
    return { box, cost: apart(box, mark) + (meet(box, target) ? 130 : 0) + rank };
  }).filter(({ box }) => !meet(box, mark) && ![...filled, ...(spot ? [spot] : [])].some((words) => meet(box, words))).sort((a, b) => a.cost - b.cost);
  const box = places.find((place) => free(place.box))?.box;
  return { x, y, label: box ? { x: box.left - x, y: box.top - y } : null };
}

export const pointerStyles = `
.press-pointer { position: fixed; top: 0; left: 0; z-index: 2147483000; width: 0; height: 0; pointer-events: none; visibility: hidden; }
.press-pointer.seen { visibility: visible; }
.press-pointer span { position: absolute; top: 0; left: 0; }
.press-pointer svg { position: absolute; top: -2.4px; left: -2.4px; width: 37.6px; height: 54px; overflow: visible; fill: #fff; stroke: #052c38; stroke-width: 2.4; stroke-linejoin: round; filter: drop-shadow(0 2px 3px rgba(3, 24, 32, .45)); transform-origin: 2.4px 2.4px; }
.press-pointer.touch svg { display: none; }
.press-pointer i { position: absolute; top: -13px; left: -13px; box-sizing: border-box; width: 26px; height: 26px; border: 3px solid #fff; border-radius: 50%; box-shadow: 0 0 0 2px #052c38, inset 0 0 0 2px #052c38; }
.press-pointer.touch i { top: -22px; left: -22px; width: 44px; height: 44px; border-width: 4px; }
/* Under an arrow that rests there is nothing to hide: the wave at its tip is only there while it blinks. */
.press-pointer.mouse i { opacity: 0; }
.press-pointer i + i { opacity: 0; }
.press-pointer b:empty { display: none; }
.press-pointer b { position: absolute; top: 0; left: 0; padding: 7px 11px 6px; border-radius: 5px; background: #052c38; box-shadow: 0 0 0 2px #fff; color: #fff; font: 800 16px/1.05 var(--font-body, system-ui, sans-serif); letter-spacing: 0; text-transform: none; text-shadow: none; white-space: nowrap; }
.press-pointer.blinks { animation: press-pointer-blink 1.05s ease-in-out ${COME}s ${BLINKS}; }
.press-pointer.blinks span { animation: press-pointer-come ${COME}s cubic-bezier(.3, .6, .2, 1) backwards; }
.press-pointer.blinks svg { animation: press-pointer-press 1.05s ease-in-out ${COME}s ${BLINKS}; }
.press-pointer.blinks i { animation: press-pointer-blink-wave 1.05s ease-out ${COME}s ${BLINKS}; }
.press-pointer.blinks i + i { animation-delay: ${COME + 0.22}s; }
.press-pointer.blinks b { animation: press-pointer-words .2s ease-out ${COME - 0.1}s backwards; }
@keyframes press-pointer-come { 0% { opacity: 0; transform: translate(var(--far-x), var(--far-y)); } 20% { opacity: 1; } 100% { transform: none; } }
@keyframes press-pointer-words { 0% { opacity: 0; } }
@keyframes press-pointer-blink { 0%, 100% { opacity: 1; } 12%, 88% { opacity: .3; } 26%, 74% { opacity: 1; } }
@keyframes press-pointer-press { 0%, 22%, 52%, 100% { transform: none; } 34% { transform: scale(.84); } }
@keyframes press-pointer-blink-wave { 0%, 30% { opacity: .9; transform: scale(.45); } 90%, 100% { opacity: 0; transform: scale(2); } }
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
let spot: Element | undefined;
let frame = 0;
let quiet = 0;
let place = '';
/** Where the target was when the place of the words was last looked for, and when that was. */
let looked: { at: string; time: number; found: ReturnType<typeof placePointer> } = { at: '', time: 0, found: { x: 0, y: 0, label: null } };

const mouse = () => matchMedia('(hover: hover) and (pointer: fine)');
const kindNow = (): PointerKind => (mouse().matches ? 'mouse' : 'touch');

function build(): HTMLElement {
  const style = document.createElement('style');
  style.textContent = pointerStyles;
  document.head.append(style);
  pointer = document.createElement('div');
  pointer.className = 'press-pointer';
  pointer.setAttribute('aria-hidden', 'true');
  pointer.innerHTML = '<span><i></i><i></i><svg viewBox="-2 -2 32 46"><path d="M0 0V33.5L7.8 26.2L13 38.6L18.8 36.1L13.6 24H24Z"/></svg></span><b></b>';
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

/** The words and pictures on the target, line by line. */
function onTarget(target: Element): OnTarget {
  const told = spot && target.contains(spot) ? spot : target.querySelector('input[type="checkbox"], input[type="radio"]');
  if (told?.getClientRects().length) return { spot: told.getBoundingClientRect() };
  const filled: Box[] = [];
  const range = document.createRange();
  const walk = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    if (!walk.currentNode.textContent!.trim()) continue;
    range.selectNodeContents(walk.currentNode);
    filled.push(...range.getClientRects());
  }
  for (const picture of target.querySelectorAll('svg, img')) filled.push(picture.getBoundingClientRect());
  return { filled: filled.filter(({ width, height }) => width > 1 && height > 1), rtl: getComputedStyle(target).direction === 'rtl' };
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
      looked = { at, time: performance.now(), found: placePointer(box, view, { width: words.offsetWidth + 2, height: words.offsetHeight + 2 }, kind, ground && ((label) => isFree(label, ground)), onTarget(goal)) };
    }
    const { x, y, label } = looked.found;
    // The tip at a round corner is outside it; the middle tells whether something lies over the target.
    if (open(goal, box.left + box.width / 2, box.top + box.height / 2)) next = `translate(${Math.round(x)}px, ${Math.round(y)}px)|${label ? `translate(${Math.round(label.x)}px, ${Math.round(label.y)}px)` : ''}`;
  }
  quiet = next === place ? quiet + 1 : 0;
  if (next === place) return;
  place = next;
  pointer.classList.toggle('seen', !!next);
  if (!next) return;
  const [tip, label] = next.split('|') as [string, string];
  pointer.style.transform = tip;
  words.style.transform = label;
  words.style.visibility = label ? '' : 'hidden';
  // It comes from the right edge of the window, a little lower than where it goes, also when the target moves meanwhile.
  const { x, y } = looked.found;
  const far = Math.max(0, document.documentElement.clientWidth - START - ARROW.width - x);
  pointer.style.setProperty('--far-x', `${Math.round(far)}px`);
  pointer.style.setProperty('--far-y', `${Math.round(between(far * 0.22 + 30, 0, Math.max(0, innerHeight - EDGE - ARROW.height - y)))}px`);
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

export function pointAt(target: Element | null | undefined, { step, label, at, within }: PointOptions = {}): void {
  if (!target) return stopPointing();
  const now = step ?? target;
  const known = now === moment;
  if (known && pressed) return;
  const node = pointer ?? build();
  goal = target;
  own = label;
  part = within;
  spot = at;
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
