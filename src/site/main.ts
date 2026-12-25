/*
 * The landing page's script. The story has seven steps and is always at exactly one of them. A step is
 * a place in the page's height, so the scroll bar, the back button and a reload work as everywhere; but
 * one movement of the wheel, one swipe, one key or one press goes one step and no further. A wheel that
 * keeps turning goes on step by step, and no step passes by itself. After the last step one more
 * movement goes on to the doors, and one from there goes back. A part of the line at its foot leads
 * straight to its step. The style draws the rest.
 * A page magnified with two fingers scrolls as any other: then the steps follow it, and hold nothing.
 *
 * With reduced motion, or in a window too short for a scene, the scenes stay one below the other and
 * pressing goes to the next one.
 */
import { pointAt, stopPointing } from '../shared/pointer';
import { all, one, watchPhotographs } from './page-script';
import { MOVE, READ, SWIPE, Turns } from './steps';

// What used to be further down on this page has a page of its own now.
if (/^#(signal|account|programmes|ledger|try|wallets)$/.test(location.hash)) location.replace(`details.html${location.hash}`);

document.documentElement.classList.add('js');
watchPhotographs();

const visit = one('#visit');
const stage = one('.stage', visit);
const scenes = all('.scene', stage);
const parts = all('.parts a', stage);
const doors = one('#use');
const news = one('#news');
const bar = one('#bar');
const phone = one('#phone');
const phoneSwitch = one('.switch', phone);
const bandSwitch = one('.in-band', visit);
const approvals = all('[data-after]', visit).map((node) => ({ node, before: node.textContent!, after: node.dataset.after! }));
const LAST = scenes.length - 1;
const [NIGHT, CODE, TABLE, REFUSED, PAID] = [1, 2, 3, 4, 5];
/** What her phone shows at each step. */
const SCREENS = ['waiting', 'welcome', 'registration', 'registration', 'registration', 'signal', 'account'];

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const tall = matchMedia('(max-aspect-ratio: 3/4)');
const mouse = matchMedia('(hover: hover) and (pointer: fine)');
const jump = (top: number) => scrollTo({ top, behavior: 'instant' });
const visible = (nodes: HTMLElement[]) => nodes.find((node) => node.getClientRects().length && getComputedStyle(node).visibility === 'visible');
/** The one thing to press in a scene. */
const nextIn = (index: number) => visible([
  ...(live && index < CODE ? [index === 0 ? phoneSwitch : one('.create', phone)] : []),
  ...(live && index === PAID ? [phoneSwitch] : []),
  ...all('.home .switch, .in-band, button.approve, button.create, .words .go > *', scenes[index]!),
]);

/** The pointer stands on the airplane of a switch; a fingertip also on the arrow of a button. Its words keep off the text of the scene. */
const point = (node: HTMLElement, moment: string) => pointAt(node, {
  step: moment, within: live ? stage : visit, at: node.querySelector('.knob') ?? (mouse.matches ? null : node.querySelector('svg')) ?? undefined,
});

let live = false;
let step = 0;

/* ---------------------------------------------------------------- what follows from the step */

const turn = (node: HTMLElement, on: boolean, next: boolean) => {
  node.setAttribute('aria-checked', String(on));
  node.classList.toggle('next', next);
};
/** The switch and the approval show at once where a press leads; the light follows. */
function state(index: number, still = false): void {
  const offline = index >= NIGHT && index <= PAID;
  turn(phoneSwitch, offline, index === 0 || index === PAID);
  one('small', phoneSwitch).textContent = offline ? 'On' : 'Off';
  // First it takes the signal away, and at the end it brings it back.
  phoneSwitch.setAttribute('aria-describedby', index === PAID ? 'signal-back' : 'try-it');
  turn(bandSwitch, still ? index <= PAID : offline, true);
  for (const { node, before, after } of approvals) {
    node.textContent = index >= REFUSED ? after : before;
    node.classList.toggle('done', index >= REFUSED);
  }
}

/* ---------------------------------------------------------------- the scenes in one place */

const turns = new Turns();
let started = -Infinity;   // when the last change of scene began
let spot: 'story' | 'doors' | 'below' = 'story'; // where the page is, or is on its way to
let gliding = false;       // on the way between the last step and the doors
let landing = 0;
let arrival = 0;
let settling = 0;
let byHand = -Infinity;    // when the wheel or a finger last moved the page

const stride = () => (visit.offsetHeight - stage.offsetHeight) / LAST;
const place = (index: number) => Math.round(visit.offsetTop + index * stride());
/** The doors with their heading right under the bar, or the end of the page where it comes first. */
const threshold = () => Math.round(Math.min(doors.getBoundingClientRect().top + scrollY - bar.offsetHeight, document.documentElement.scrollHeight - innerHeight));
const free = (now: number) => now >= started + MOVE + READ;
/** Where the page rests: at its step or at the doors. */
const here = () => (spot === 'doors' ? threshold() : place(step));
const nearest = () => Math.max(0, Math.min(LAST, Math.round((scrollY - visit.offsetTop) / stride())));

/** The photographs behind the first one are drawn from now on. */
function warm(): void {
  if (visit.classList.contains('warm')) return;
  visit.classList.add('warm');
  scaleTable();
}

function show(index: number): void {
  step = index;
  stage.dataset.step = String(index);
  bar.dataset.step = String(index);
  phone.dataset.screen = SCREENS[index];
  if (index) warm();
  scenes.forEach((scene, at) => scene.classList.toggle('on', at === index));
  parts.forEach((part, at) => {
    part.classList.toggle('gone', at < index);
    if (at === index) part.setAttribute('aria-current', 'step');
    else part.removeAttribute('aria-current');
  });
  state(index);
}

/** The scene has come: say so, and show what to press in it. */
function arrive(byKeys: boolean): void {
  const next = nextIn(step);
  if (byKeys && next) next.focus({ preventScroll: true });
  if (started > 0) news.textContent = step === CODE
    ? all('.registration .show-code, .registration .giant-code', phone).map((node) => node.textContent!.trim()).join(' ')
    : one('h1, h2', scenes[step]).innerText.replace(/\s+/g, ' ');
  if (next) point(next, `step ${step} ${started}`);
}

/** Move the page itself, in the time of a step. Whatever a browser makes of that, it ends in the right place. */
function glide(top: number): void {
  gliding = true;
  scrollTo({ top, behavior: 'smooth' });
  landing = window.setTimeout(() => {
    gliding = false;
    if (Math.abs(scrollY - top) > 1) jump(top);
  }, MOVE);
}
/** Whatever was still to come in the old place. */
function leave(): void {
  stopPointing();
  clearTimeout(arrival);
  clearTimeout(settling);
  clearTimeout(landing);
  gliding = false;
}

/** Go to a step: with its change of light, or quickly when it was asked for by name. */
function go(index: number, { quick = false, byKeys = false } = {}): void {
  leave();
  const back = spot === 'doors' && index === LAST && step === LAST && !quick;
  if (index !== step || back) started = performance.now();
  if (index !== step) {
    visit.classList.toggle('quick', quick);
    show(index);
  }
  spot = 'story';
  if (back) glide(place(LAST));
  else jump(place(index));
  arrival = window.setTimeout(arrive, quick ? 450 : MOVE, byKeys);
}
function goToDoors(): void {
  leave();
  started = performance.now();
  spot = 'doors';
  glide(threshold());
}

/** One step on or back, with the doors as the last one. */
function move(way: number, options = {}): void {
  if (spot === 'doors') go(LAST, options);
  else if (step + way > LAST) goToDoors();
  else if (step + way >= 0) go(step + way, options);
}
/** The story is open at its top and the doors at their foot: a movement there scrolls the page. */
const open = (way: number) => (way > 0 ? spot === 'doors' : spot === 'story' && step === 0);
/** Below the doors the page is an ordinary one, until it is back at them. */
function back(): void {
  if (spot === 'below' && scrollY <= threshold() + 1) spot = 'doors';
}
/** Magnified with two fingers. */
const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.05;

window.addEventListener('wheel', (event) => {
  if (!live || event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || zoomed()) return;
  const now = event.timeStamp;
  byHand = now;
  const delta = event.deltaY * (event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? innerHeight : 1);
  if (delta < 0) back();
  if (spot === 'below') {
    turns.spend(now);
    return;
  }
  const way = turns.turn(delta, now, free(now));
  if (way !== 'mine' && open(delta) && free(now)) {
    if (way && delta > 0) spot = 'below';
    return;
  }
  if (event.cancelable) event.preventDefault();
  if (way === 1 || way === -1) move(way);
}, { passive: false });

/** One finger on the screen: where it began, whose movement it is, and whether it has made its step. */
let finger: { y: number; story: boolean | null; done: boolean } | null = null;
window.addEventListener('touchstart', ({ touches }) => {
  if (live) back();
  finger = live && spot !== 'below' && touches.length === 1 && !zoomed() ? { y: touches[0]!.clientY, story: null, done: false } : null;
}, { passive: true });
window.addEventListener('touchmove', (event) => {
  if (zoomed()) return;
  byHand = event.timeStamp;
  if (!finger || event.touches.length !== 1) return;
  const far = finger.y - event.touches[0]!.clientY;
  finger.story ??= !(open(far) && free(event.timeStamp));
  if (!finger.story) {
    if (far > 0) spot = 'below';
    return;
  }
  if (event.cancelable) event.preventDefault();
  if (finger.done || Math.abs(far) < SWIPE || !free(event.timeStamp)) return;
  finger.done = true;
  move(Math.sign(far));
}, { passive: false });

const KEYS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, PageDown: 1, ArrowUp: -1, ArrowLeft: -1, PageUp: -1 };
window.addEventListener('keydown', (event) => {
  if (!live || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as Element;
  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault();
    if (event.key === 'Home') go(0, { quick: true });
    else jump(document.documentElement.scrollHeight);
    return;
  }
  const way = event.key === ' ' && !target.closest('button, summary') ? (event.shiftKey ? -1 : 1) : KEYS[event.key];
  if (!way) return;
  back();
  if (spot === 'below' || (open(way) && performance.now() >= started + MOVE)) {
    byHand = event.timeStamp;
    return;
  }
  event.preventDefault();
  // A held key is one step, like a wheel that spins on.
  if (!event.repeat && performance.now() >= started + MOVE) move(way);
});

parts.forEach((part, index) => part.addEventListener('click', (event) => {
  if (!live) return;
  event.preventDefault();
  go(index, { quick: true });
}));

/** The page has scrolled. By the wheel or a finger it stays at its step; by the scroll bar, a link or while it is magnified it finds the nearest one. */
function follow(): void {
  if (gliding) return;
  const now = performance.now();
  const hand = now - byHand < 400 && !zoomed();
  if (hand) byHand = now;
  const foot = threshold();
  if (scrollY > foot + 1) {
    if (step !== LAST) showOnly(LAST);
    clearTimeout(settling);
    spot = 'below';
    return;
  }
  if (spot === 'below') {
    // Back from below: first the doors, then the story.
    spot = 'doors';
    if (hand) turns.spend(now);
  }
  if (Math.abs(scrollY - here()) <= 1) return;
  if (hand) {
    jump(here());
    return;
  }
  // Whoever goes through the page with the keys stays where the focus is.
  const near = scrollY > (place(LAST) + foot) / 2 || (!zoomed() && doors.contains(document.activeElement));
  spot = near ? 'doors' : 'story';
  const index = near ? LAST : nearest();
  if (index !== step) showOnly(index);
  settle();
}
/** Come to rest, unless the page is magnified: then it stays where it was left, until it has its usual size again. */
function settle(): void {
  clearTimeout(settling);
  settling = window.setTimeout(() => { if (!zoomed()) jump(here()); }, 180);
}
let magnified = false;
window.visualViewport?.addEventListener('resize', () => {
  if (magnified && !zoomed() && live && spot !== 'below') settle();
  magnified = zoomed();
});
/** Show another step without moving the page: something else is moving it. */
function showOnly(index: number): void {
  stopPointing();
  clearTimeout(arrival);
  started = performance.now();
  visit.classList.add('quick');
  show(index);
  arrival = window.setTimeout(arrive, 450, false);
}

/** The scenes share one place, so the browser cannot find them by itself. */
function followAddress(): void {
  const index = scenes.findIndex((scene) => `#${scene.id}` === location.hash.replace('#ledger-moment', '#refused'));
  if (!live || index < 0) return;
  go(index, { quick: true });
  // A scene left in the address would send the page back to it when loading ends.
  history.replaceState(null, '', location.href.split('#')[0]);
}
window.addEventListener('hashchange', followAddress);

/* ---------------------------------------------------------------- the scenes one below the other */

let passed = 0;
function readStill(): void {
  passed = Math.max(0, scenes.filter((scene) => scene.getBoundingClientRect().top < innerHeight * 0.5).length - 1);
  state(passed, true);
  phone.dataset.screen = 'waiting';
  const next = nextIn(passed);
  if (next && visit.getBoundingClientRect().bottom > innerHeight * 0.4) point(next, `scene ${passed}`);
  else stopPointing();
}
function goStill(index: number, byKeys: boolean): void {
  setTimeout(() => {
    jump(scenes[index]!.getBoundingClientRect().top + scrollY);
    const next = byKeys && nextIn(index);
    if (next) next.focus({ preventScroll: true });
  }, 140);
}

/* ---------------------------------------------------------------- pressing */

let pressed = -1000;
let held = false;
window.addEventListener('keydown', (event) => { held = event.repeat; }, true);
window.addEventListener('keyup', () => { held = false; }, true);
visit.addEventListener('click', (event) => {
  const node = (event.target as Element).closest<HTMLElement>('[data-to]');
  if (!node) return;
  event.preventDefault();
  // A double click or a held key does not skip a scene, and neither does a press while the scene changes.
  if (event.timeStamp - pressed < 450 || (held && !event.detail) || (live && performance.now() < started + MOVE * 0.6)) return;
  pressed = event.timeStamp;
  navigator.vibrate?.(12);
  const from = live ? step : passed;
  const byKeys = !event.detail || node.matches(':focus-visible');
  // The switch goes on into the night, back out of it, and at the end into the morning.
  const to = node.dataset.to !== 'switch' ? scenes.findIndex((scene) => scene.id === node.dataset.to)
    : node === bandSwitch || from === PAID ? LAST : from === 0 ? NIGHT : 0;
  if (live) go(to, { byKeys });
  else goStill(to, byKeys);
});

/** From the last scene the page glides on to the doors; from any other it is there at once. */
for (const link of all('a[href="#use"]')) link.addEventListener('click', (event) => {
  if (!live) return;
  event.preventDefault();
  if (event.timeStamp - pressed < 450 || (held && !event.detail)) return;
  pressed = event.timeStamp;
  if (step === LAST && spot === 'story') goToDoors();
  else {
    leave();
    showOnly(LAST);
    clearTimeout(arrival);
    spot = 'doors';
    jump(threshold());
  }
  // The next key goes on from here, to the first door.
  one('#use-title').focus({ preventScroll: true });
});
// They arrive under the finger: what was meant for the button before opens none of them.
doors.addEventListener('click', (event) => {
  if (live && (gliding || event.timeStamp - pressed < 450)) event.preventDefault();
}, true);

/* ---------------------------------------------------------------- one of the two, by the window */

const fits = () => !calm.matches && document.documentElement.clientHeight >= (tall.matches ? 600 : 500);
function start(index: number, at: typeof spot = 'story'): void {
  live = true;
  spot = at;
  // The scenes take their places at once; only what happens after that is animated.
  visit.classList.add('live', 'cut');
  show(index);
  if (spot === 'doors') jump(threshold());
  else if (spot === 'story' && index > 0) jump(place(index));
  void visit.offsetHeight;
  visit.classList.remove('cut');
  followAddress();
  arrival = window.setTimeout(arrive, 700, false);
}
function stop(): void {
  live = false;
  leave();
  visit.classList.remove('live', 'quick');
  delete bar.dataset.step;
  readStill();
}

// The photograph of the table is scaled by one length over another. A browser may not know how to divide them in
// the style, or say that it does and come to another number. So the result counts: where it is not near, this sets it.
function scaleTable(): void {
  const height = one('.far', visit).clientHeight;
  if (!height) return; // Not drawn yet.
  const scale = tall.matches
    ? Math.max(height, innerWidth * 0.759) / 1228
    : (Math.max(innerWidth, innerHeight <= 500 ? 800 : innerHeight * 1.7915) * 1.075) / 2200;
  for (const desk of all('.desk', visit)) {
    desk.style.removeProperty('--desk');
    const drawn = Number(/^matrix\(([^,]+)/.exec(getComputedStyle(desk).transform)?.[1]);
    // The bars of a phone's browser come and go, so the two may differ a little.
    if (!(Math.abs(drawn / scale - 1) < 0.15)) desk.style.setProperty('--desk', scale.toFixed(4));
  }
}
const markBar = () => bar.classList.toggle('filled', scrollY > (live ? place(LAST) + 1 : 24));

let size = [innerWidth, innerHeight];
function measure(): void {
  const [width, height] = size as [number, number];
  size = [innerWidth, innerHeight];
  // A phone's browser bars come and go while scrolling; that is not another window.
  if ((width !== innerWidth || Math.abs(height - innerHeight) > 150) && live !== fits()) {
    const inVisit = scrollY < visit.offsetTop + visit.offsetHeight - 1;
    if (live) {
      const seen = scenes[step]!;
      stop();
      if (inVisit) jump(seen.getBoundingClientRect().top + scrollY);
    } else if (inVisit) start(passed);
    else start(LAST, 'doors');
  } else if (live && spot !== 'below' && !zoomed()) jump(here()); // The same place is further up or down in a window of another height.
  if (!live) readStill();
  scaleTable();
  markBar();
}
window.addEventListener('resize', measure);
calm.addEventListener?.('change', () => { size = [0, 0]; measure(); });
window.addEventListener('scroll', () => {
  if (live) follow();
  else readStill();
  markBar();
}, { passive: true });

if (fits()) startWhereItWas();
else stop();
scaleTable();
markBar();

/** After a reload or the back button the browser has already put the page where it was. */
function startWhereItWas(): void {
  visit.classList.add('live');
  if (scrollY > threshold() + 1) start(LAST, 'below');
  else if (scrollY > (place(LAST) + threshold()) / 2) start(LAST, 'doors');
  else start(scrollY > 0 ? nearest() : 0);
}

// The first photograph comes first; the others follow when the page is there.
if (document.readyState === 'complete') warm();
else window.addEventListener('load', warm);
