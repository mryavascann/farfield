/*
 * The landing page's script. The visit is driven by one number: how far the page has been scrolled
 * into it, in screens. Light, phone and switches are read from that number, so scrolling by hand and
 * pressing what a scene offers show the same scenes in the same order.
 *
 * With reduced motion, or in a window too short for a scene, the scenes stay one below the other and
 * pressing goes to the next one.
 */
(() => {
  'use strict';
  const one = (selector, from = document) => from.querySelector(selector);
  const all = (selector, from = document) => [...from.querySelectorAll(selector)];
  document.documentElement.classList.add('js');

  const visit = one('#visit');
  const stage = one('.stage', visit);
  const scenes = all('.scene', stage);
  const bar = one('#bar');
  const signal = one('#signal');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const tall = matchMedia('(max-aspect-ratio: 3/4)');
  let live = false;

  /* ---------------------------------------------------------------- the rest of the page */

  // A photograph that cannot come leaves its colours, not the sign of a broken picture over a heading without its foot.
  for (const image of all('img')) {
    const show = () => image.parentElement.classList.toggle('bare', !image.naturalWidth);
    image.addEventListener('error', show);
    image.addEventListener('load', show);
    if (image.complete && image.currentSrc) show();
  }

  // A link into closed details opens them first.
  const openLinkedDetails = () => {
    const target = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
    const details = target && target.closest('details');
    if (details && !details.open) {
      details.open = true;
      target.scrollIntoView();
    }
  };
  addEventListener('hashchange', openLinkedDetails);
  openLinkedDetails();

  // The three needs are struck out once, when they come into view.
  const needs = one('.needs');
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries, observer) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      needs.classList.add('seen');
      observer.disconnect();
    }, { threshold: 0.55 }).observe(needs);
  } else needs.classList.add('seen');

  // The top bar gets a ground after the visit and marks the section in view.
  const links = all('nav a', bar);
  const sections = links.map((link) => one(link.getAttribute('href')));
  const visitEnd = () => visit.offsetTop + visit.offsetHeight - stage.offsetHeight;
  const markBar = () => {
    bar.classList.toggle('filled', scrollY > (live ? visitEnd() + 1 : 24));
    const reached = (section) => section.getBoundingClientRect().top < innerHeight * 0.42;
    let current = 0;
    sections.forEach((section, index) => { if (reached(section)) current = index; });
    if (current === 0 && reached(signal)) current = -1;
    links.forEach((link, index) => {
      if (index === current) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
  };

  /* ---------------------------------------------------------------- the visit: what can be pressed */

  const phone = one('#phone');
  const phoneSwitch = one('.switch', phone);
  const bandSwitch = one('.in-band', visit);
  const attests = all('[data-attest]', visit).map((node) => ({ node, before: node.textContent, after: node.dataset.attest }));
  const isOn = (node) => node.getAttribute('aria-checked') === 'true';
  const turn = (node, on) => {
    node.setAttribute('aria-checked', String(on));
    if (node === phoneSwitch) one('small', node).textContent = on ? 'On' : 'Off';
  };
  const attest = (done) => {
    for (const { node, before, after } of attests) {
      node.textContent = done ? after : before;
      node.classList.toggle('done', done);
    }
  };
  const visible = (nodes) => nodes.find((node) => node.getClientRects().length && getComputedStyle(node).visibility === 'visible');
  const jump = (top) => scrollTo({ top, behavior: 'instant' });

  /* ---------------------------------------------------------------- scenes one below the other */

  const passed = (scene) => scene.getBoundingClientRect().top < innerHeight * 0.5;
  let lastPassed = scenes[0];
  const readStill = () => {
    lastPassed = scenes.filter(passed).pop() || scenes[0];
    turn(phoneSwitch, passed(one('#night')));
    turn(bandSwitch, !passed(one('#morning')));
  };
  const goStill = (target, node, byKeys) => {
    let to = target;
    if (to === 'switch') {
      to = node === bandSwitch ? (isOn(node) ? '#morning' : '#ledger-moment') : isOn(node) ? '#evening' : '#night';
      turn(node, !isOn(node));
    }
    setTimeout(() => {
      const scene = one(to);
      if (!scene) return;
      jump(scene.getBoundingClientRect().top + scrollY);
      const next = byKeys && visible(all('.switch, [data-to], .go a', scene));
      if (next) next.focus({ preventScroll: true });
    }, 140);
  };

  /* ---------------------------------------------------------------- scenes in one place */

  const END = 1.62;
  // Where pressing leads, and how long the line of the day is at each point.
  const STOPS = { '#evening': 0, '#night': 0.22, '#code': 0.45, '#table': 0.74, '#ledger-moment': 1.16, '#morning': 1.55 };
  const LINE = [[0, 0], [0.22, 0.3], [0.45, 0.39], [0.74, 0.735], [1.16, 0.88], [1.55, 1], [END, 1]];
  // Milliseconds before the light starts to change, and how long it takes.
  const PACE = { '#evening': [140, 900], '#night': [90, 980], '#code': [60, 700], '#table': [60, 1000], '#morning': [180, 1250] };
  const SCENES = [0.09, 0.56, 0.86, 1.38];
  const PARTS = [[0.09, 'waiting'], [0.33, 'key'], [0.56, 'code'], [0.86, 'table'], [1.06, 'refused'], [1.38, 'signal'], [Infinity, 'account']];
  const SCREENS = [[0.09, 'waiting'], [0.33, 'welcome'], [0.86, 'registration'], [1.4, 'signal'], [Infinity, 'account']];
  // The one place that is yellow at each point.
  const NEXT = {
    waiting: [phoneSwitch], key: [one('.create', phone)], code: all('.moment-code .go a', visit), table: all('.scene-table button', visit),
    refused: [bandSwitch], signal: [phoneSwitch, bandSwitch], account: all('.scene-morning .go a', visit),
  };

  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const ramp = (value, from, to) => clamp((value - from) / (to - from), 0, 1);
  const ease = (t) => t * t * (3 - 2 * t);
  const named = (list, value) => list.find(([end]) => value < end)[1];
  const days = all('.day a', stage);
  const news = one('#news');

  let at = 0;          // what is drawn
  let goal = 0;        // where the page is scrolled to
  let run = null;      // a press on its way: { to, end, path, start, byKeys }
  let frame = 0;
  let last = 0;
  let scene = -1;
  let part = '';
  let state = '';
  let places = [];     // left edge and width of each link in the top bar

  const set = (name, value) => stage.style.setProperty(name, value);
  const colourBar = () => {
    const [ink, white] = ['var(--c2)', '#fff'];
    bar.style.setProperty('--bar-left', [ink, white, white, white, ink][scene]);
    bar.style.setProperty('--bar-right', [ink, white, white, tall.matches ? white : ink, ink][scene]);
    places = links.map((link) => {
      const box = link.getBoundingClientRect();
      link.style.color = '';
      link.classList.remove('split');
      return [box.left, box.width];
    });
  };

  function draw(p) {
    set('--night', ease(ramp(p, 0.03, 0.19)).toFixed(3));
    set('--table', ease(ramp(p, 0.54, 0.62)).toFixed(3));
    set('--ledger', ease(ramp(p, 0.84, 0.9)).toFixed(3));
    const open = ease(ramp(p, 0.93, 1.04));
    const whole = ease(ramp(p, 1.33, 1.45));
    set('--open', open.toFixed(4));
    set('--last', whole.toFixed(4));
    const i = Math.max(1, LINE.findIndex(([point]) => p <= point));
    const [[from, short], [to, long]] = [LINE[i - 1], LINE[i]];
    set('--progress', (short + (long - short) * ramp(p, from, to)).toFixed(4));
    if (p > 0.01) visit.classList.add('warm');

    const nowScene = SCENES.filter((end) => p >= end).length;
    if (nowScene !== scene) {
      scene = nowScene;
      stage.dataset.scene = scene;
      scenes.forEach((node, index) => node.classList.toggle('on', index === scene));
      days.forEach((day, index) => {
        if (index === Math.min(scene, 3)) day.setAttribute('aria-current', 'step');
        else day.removeAttribute('aria-current');
      });
      colourBar();
    }
    const nowPart = named(PARTS, p);
    if (nowPart !== part) stage.dataset.part = part = nowPart;
    const screen = named(SCREENS, p);
    if (phone.dataset.screen !== screen) phone.dataset.screen = screen;

    // The edge of the morning passes under the links in the top bar.
    if (scene === 3 && !tall.matches) {
      const edge = (1 - 0.47 * open - 0.53 * whole) * innerWidth;
      links.forEach((link, index) => {
        const [left, width] = places[index];
        const night = width ? clamp((edge - left) / width, 0, 1) : 0;
        link.style.color = night === 1 ? '#fff' : '';
        link.style.setProperty('--night-side', night.toFixed(3));
        link.classList.toggle('split', night > 0 && night < 1);
      });
    }

    // A pressed switch shows at once where it leads; the light follows.
    const toward = run ? run.end : p;
    const on = toward >= 0.025 && toward < 1.335;
    const attested = toward >= 0.8;
    const next = (part === 'waiting' && !(run && !on)) || (part === 'signal' && on);
    const nowState = `${on} ${attested} ${next}`;
    if (nowState !== state) {
      state = nowState;
      for (const node of [phoneSwitch, bandSwitch]) {
        turn(node, on);
        node.classList.toggle('next', next);
      }
      attest(attested);
    }
  }

  const read = () => { goal = clamp((scrollY - visit.offsetTop) / stage.offsetHeight, 0, END); };
  function step(now) {
    frame = 0;
    if (!live) return;
    const seconds = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    if (run) {
      const { path, start } = run;
      const passedTime = now - start;
      let i = 1;
      while (i < path.length - 1 && passedTime > path[i][0]) i += 1;
      const [[t0, p0], [t1, p1]] = [path[i - 1], path[i]];
      at = goal = p0 + (p1 - p0) * ease(ramp(passedTime, t0, t1));
      jump(visit.offsetTop + at * stage.offsetHeight);
      const done = passedTime >= path[path.length - 1][0] ? run : null;
      if (done) run = null;
      draw(at);
      if (done) arrive(done);
      frame = requestAnimationFrame(step);
      return;
    }
    // Fast scrolling plays the scenes quickly; it does not skip them.
    const most = (scrollY > visitEnd() ? 2.4 : 0.8) * seconds;
    at += clamp((goal - at) * (1 - Math.exp(-seconds * 10)), -most, most);
    if (Math.abs(goal - at) < 0.0008) at = goal;
    draw(at);
    if (at !== goal) frame = requestAnimationFrame(step);
  }
  const wake = () => {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  };
  const follow = () => {
    if (!run) read();
    wake();
  };

  // Pressing scrolls the page to the next stop. On the ledger the refusal stays long enough to be read.
  const goLive = (target, node, byKeys) => {
    const to = target !== 'switch' ? target : !isOn(node) ? '#night' : at < 0.6 ? '#evening' : '#morning';
    if (run && run.to === to) return;
    const end = STOPS[to];
    const [wait, length] = PACE[to] || [];
    const path = to === '#ledger-moment'
      ? [[0, at], [480, at], [1250, 0.92], [2150, 0.92], [3100, end]]
      : [[0, at], [wait, at], [wait + length, end]];
    run = { to, end, path, start: performance.now(), byKeys };
    draw(at);
    wake();
  };
  function arrive({ to, byKeys }) {
    if (to === '#ledger-moment' && navigator.vibrate) navigator.vibrate([18, 70, 18]);
    const next = byKeys && visible(NEXT[part]);
    if (next) next.focus({ preventScroll: true });
    news.textContent = to === '#code'
      ? all('.registration .show-code, .registration .giant-code', phone).map((node) => node.textContent.trim()).join(' ')
      : all('h1, h2', scenes[scene]).map((node) => node.innerText.replace(/\s+/g, ' ')).join('. ');
  }

  // Scrolling by hand, or following another link, takes the page over at once.
  const release = () => {
    if (!run) return;
    run = null;
    follow();
  };
  addEventListener('wheel', release, { passive: true });
  addEventListener('touchmove', release, { passive: true });
  addEventListener('keydown', (event) => {
    if (/^(Arrow|Page|Home|End)/.test(event.key) || (event.key === ' ' && !event.target.closest('button, a'))) release();
  });
  addEventListener('click', (event) => { if (event.target.closest('a, summary') && !event.target.closest('[data-to]')) release(); }, true);

  const goToStop = (hash, behavior) => scrollTo({ top: visit.offsetTop + STOPS[hash] * stage.offsetHeight, behavior });
  days.forEach((day) => day.addEventListener('click', (event) => {
    if (!live) return;
    event.preventDefault();
    goToStop(day.getAttribute('href'), 'smooth');
  }));
  // The scenes share one place, so the browser cannot find them by itself. A scene left in the address
  // would send the page back to the first one when loading ends.
  const followAddress = () => {
    if (!live || !(location.hash in STOPS)) return;
    goToStop(location.hash, 'instant');
    history.replaceState(null, '', location.href.split('#')[0]);
  };
  addEventListener('hashchange', followAddress);

  /* ---------------------------------------------------------------- one of the two, by the window */

  const fits = () => !calm.matches && document.documentElement.clientHeight >= (tall.matches ? 620 : 500);
  const start = (from) => {
    live = true;
    scene = -1;
    part = state = '';
    // The scenes take their places at once; only what happens after that is animated.
    visit.classList.add('live', 'cut');
    if (from > 0) jump(visit.offsetTop + from * stage.offsetHeight);
    followAddress();
    read();
    at = goal;
    draw(at);
    void visit.offsetHeight;
    visit.classList.remove('cut');
  };
  const stop = () => {
    live = false;
    run = null;
    visit.classList.remove('live');
    stage.removeAttribute('style');
    bar.removeAttribute('style');
    links.forEach((link) => { link.removeAttribute('style'); link.classList.remove('split'); });
    phone.dataset.screen = 'waiting';
    attest(false);
    for (const node of [phoneSwitch, bandSwitch]) node.classList.add('next');
    readStill();
  };
  // The photograph of the table is scaled by one length over another. Where the style cannot divide them, this does.
  const divides = window.CSS && CSS.supports && CSS.supports('transform', 'scale(tan(atan2(1px, 2px)))');
  const scaleTable = () => {
    if (divides) return;
    const scale = tall.matches
      ? Math.max(one('.far', visit).clientHeight, innerWidth * 0.749) / 1228
      : (Math.max(innerWidth, innerHeight <= 500 ? 800 : innerHeight * 1.7915) * 1.075) / 2200;
    for (const desk of all('.desk', visit)) desk.style.setProperty('--desk', scale.toFixed(4));
  };

  let size = [innerWidth, innerHeight];
  let stageHeight = 0; // what the visit is measured in while the scenes share one place
  const measure = () => {
    const [width, height] = size;
    size = [innerWidth, innerHeight];
    // The scenes go on in a window of another height: the same point of the visit is now further up or down.
    if (live && fits() && goal < END && stage.offsetHeight !== stageHeight) jump(visit.offsetTop + goal * stage.offsetHeight);
    // A phone's browser bars come and go while scrolling; that is not another window.
    if ((width !== innerWidth || Math.abs(height - innerHeight) > 150) && live !== fits()) {
      const inVisit = scrollY < visit.offsetTop + visit.offsetHeight - 1;
      if (live) {
        const seen = scenes[scene];
        stop();
        if (inVisit) jump(seen.getBoundingClientRect().top + scrollY);
      } else start(inVisit ? STOPS[`#${lastPassed.id}`] : 0); // The scenes have new heights: what was in view is what counts.
    }
    if (live) {
      colourBar();
      follow();
    } else readStill();
    stageHeight = stage.offsetHeight;
    scaleTable();
    markBar();
  };
  addEventListener('resize', measure);
  calm.addEventListener?.('change', () => { size = [0, 0]; measure(); });
  addEventListener('scroll', () => {
    if (live) follow();
    else readStill();
    markBar();
  }, { passive: true });

  // A double click or a held key does not skip a scene.
  let pressed = -1000;
  let held = false;
  addEventListener('keydown', (event) => { held = event.repeat; }, true);
  addEventListener('keyup', () => { held = false; }, true);
  visit.addEventListener('click', (event) => {
    const node = event.target.closest('[data-to]');
    if (!node) return;
    event.preventDefault();
    if (event.timeStamp - pressed < 450 || (held && !event.detail)) return;
    pressed = event.timeStamp;
    if (navigator.vibrate) navigator.vibrate(12);
    (live ? goLive : goStill)(node.dataset.to, node, !event.detail || node.matches(':focus-visible'));
  });

  if (fits()) start(0);
  else stop();
  stageHeight = stage.offsetHeight;
  scaleTable();
  markBar();

  // The first photograph comes first; the others follow when the page is there.
  const warm = () => visit.classList.add('warm');
  if (document.readyState === 'complete') warm();
  else addEventListener('load', warm);

  // A second after opening the switch moves once. Whoever has pressed or scrolled does not see it.
  setTimeout(() => {
    if (!live || run || part !== 'waiting' || at > 0.02) return;
    phoneSwitch.classList.add('nudge');
    phoneSwitch.addEventListener('animationend', () => phoneSwitch.classList.remove('nudge'), { once: true });
  }, 1000);
})();
