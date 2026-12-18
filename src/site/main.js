(() => {
  'use strict';

  // An in-page link into the closed Technical details opens them first. Chromium does this on its
  // own; other browsers would land on a hidden element.
  const openLinkedDetails = () => {
    const target = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
    const details = target && target.closest('details');
    if (details && !details.open) {
      details.open = true;
      target.scrollIntoView();
    }
  };
  window.addEventListener('hashchange', openLinkedDetails);
  openLinkedDetails();

  if (!('IntersectionObserver' in window)) return;

  // Mark the section in view in the top bar.
  const links = new Map();
  for (const a of document.querySelectorAll('.top nav a')) {
    const target = document.querySelector(a.getAttribute('href'));
    if (target) links.set(target, a);
  }
  const navObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      for (const a of links.values()) a.removeAttribute('aria-current');
      links.get(entry.target)?.setAttribute('aria-current', 'true');
    }
  }, { rootMargin: '-45% 0px -50% 0px' });
  for (const section of links.keys()) navObserver.observe(section);

  // The story: on wide screens the three screens stay in place while the text scrolls past.
  // Without the script, or with reduced motion, it stays a plain list with each screen inline.
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const story = document.querySelector('.story');
  const body = story?.querySelector('.story-body');
  if (!story || !body) return;
  const steps = [...story.querySelectorAll('.story-step')];
  const stage = document.createElement('div');
  stage.className = 'story-stage';
  stage.setAttribute('aria-hidden', 'true');
  const shown = steps.map((step) => {
    const figure = step.querySelector('.story-figure').cloneNode(true);
    for (const img of figure.querySelectorAll('img')) img.removeAttribute('loading');
    stage.append(figure);
    return figure;
  });
  body.append(stage);
  story.classList.add('live');

  const show = (index) => {
    steps.forEach((step, i) => step.classList.toggle('on', i === index));
    shown.forEach((figure, i) => figure.classList.toggle('on', i === index));
  };
  show(0);
  const stepObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) if (entry.isIntersecting) show(steps.indexOf(entry.target));
  }, { rootMargin: '-45% 0px -45% 0px' });
  for (const step of steps) stepObserver.observe(step);
})();
