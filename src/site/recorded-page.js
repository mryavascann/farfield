// Steps through the recorded screens. The frame runs no scripts: its sandbox does not allow them.
(() => {
  const at = (id) => document.getElementById(id);
  const { styles, steps } = JSON.parse(at('run').textContent);
  const frame = at('screen');
  const names = { panel: 'Recorded screen: organisation panel', recipient: 'Recorded screen: recipient’s phone' };
  // A phone draws no scroll bar beside its screen.
  const PHONE = 'html{scrollbar-width:none}html::-webkit-scrollbar{display:none}';
  let index = 0;

  const link = (text, href) => {
    const a = document.createElement('a');
    a.textContent = text;
    a.href = href;
    a.target = '_blank';
    a.rel = 'noreferrer';
    return a;
  };

  function show(next) {
    index = Math.min(Math.max(next, 0), steps.length - 1);
    const step = steps[index];
    at('step-count').textContent = `Step ${index + 1} of ${steps.length}`;
    at('step-title').textContent = step.title;
    at('step-text').textContent = step.text;
    at('screen-name').textContent = names[step.page];
    at('previous').disabled = index === 0;
    at('next').disabled = index === steps.length - 1;
    at('step-txs').replaceChildren(...step.transactions.map((tx) => {
      const item = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = `${tx.label}: ${tx.failed ? 'failed on the ledger' : 'succeeded'}`;
      const where = document.createElement('span');
      where.textContent = `Ledger ${tx.ledger.toLocaleString('en-US')}, ${tx.time}`;
      item.className = tx.failed ? 'failed' : '';
      item.append(name, where, link(tx.hash, tx.explorer));
      if (tx.record) item.append(link('Kept record', tx.record));
      return item;
    }));
    document.body.dataset.page = step.page;
    frame.onload = async () => {
      const inside = frame.contentDocument;
      const view = frame.contentWindow;
      // The yellow button on the screen is what somebody presses there: it goes on, as Next does.
      const button = inside.querySelector('.primary');
      if (button && index < steps.length - 1) {
        button.style.pointerEvents = 'auto';
        button.addEventListener('click', (event) => {
          event.preventDefault();
          show(index + 1);
        });
      }
      await inside.fonts.ready;
      const parts = (step.focus ?? []).map((selector) => inside.querySelector(selector)).filter(Boolean);
      if (inside !== frame.contentDocument || !parts.length) return;
      // From the highest place that still shows the last part whole: the top of the screen, or where one of the parts begins.
      const gap = parseFloat(view.getComputedStyle(inside.documentElement).scrollPaddingTop) || 0;
      const boxes = parts.map((part) => part.getBoundingClientRect());
      const places = [0, ...boxes.map((box) => Math.max(0, box.top - gap))];
      const end = boxes[boxes.length - 1].bottom;
      const top = places.find((place) => end - place <= view.innerHeight) ?? places[places.length - 1];
      // A short screen could not scroll that far and would begin in the middle of a line.
      inside.body.style.minHeight = `${top + view.innerHeight}px`;
      // Only the frame moves. scrollIntoView would move this page too.
      view.scrollTo(0, top);
    };
    frame.srcdoc = `<!doctype html><html lang="en"><meta charset="utf-8"><style>${styles[step.page]}</style><style>body{pointer-events:none}${step.page === 'recipient' ? PHONE : ''}</style><body>${step.html}</body></html>`;
  }

  at('previous').addEventListener('click', () => show(index - 1));
  at('next').addEventListener('click', () => show(index + 1));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight') show(index + 1);
    if (event.key === 'ArrowLeft') show(index - 1);
  });
  // An address may name a step; anything else opens the first one.
  show(steps.findIndex(({ id }) => id && location.hash === `#${id}`));
})();
