/** The details page's script. Everything on the page can be read without it. */
import { all, one, watchPhotographs } from './page-script';

document.documentElement.classList.add('js');
watchPhotographs();

// A link into a closed part opens it first.
const open = () => {
  const target = location.hash.length > 1 ? document.getElementById(location.hash.slice(1)) : null;
  const details = target?.closest('details');
  if (!details || details.open) return;
  details.open = true;
  target!.scrollIntoView();
};
window.addEventListener('hashchange', open);
open();

const bar = one('#bar');
const markBar = () => bar.classList.toggle('filled', scrollY > 24);
window.addEventListener('scroll', markBar, { passive: true });
markBar();

// The three needs are struck out once, when they come into view.
for (const needs of all('.needs')) {
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries, observer) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      needs.classList.add('seen');
      observer.disconnect();
    }, { threshold: 0.55 }).observe(needs);
  } else needs.classList.add('seen');
}
