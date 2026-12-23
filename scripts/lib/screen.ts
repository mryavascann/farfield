/**
 * A screen as a recording keeps it: the page's own markup without scripts, with what fields and boxes hold
 * written into it, and the page's styles. What shows where to press is left out: a recording is not for pressing. Runs inside the page, so it uses nothing from around it.
 */
export function screen(): { html: string; styles: string } {
  const body = document.body.cloneNode(true) as HTMLElement;
  const fields = 'input, textarea, select';
  const live = document.body.querySelectorAll<HTMLInputElement>(fields);
  body.querySelectorAll<HTMLInputElement>(fields).forEach((copy, i) => {
    copy.setAttribute('value', live[i]!.value);
    copy.toggleAttribute('checked', live[i]!.checked);
  });
  body.querySelectorAll('script, video, iframe, .press-pointer').forEach((node) => node.remove());
  return { html: body.innerHTML, styles: [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n') };
}
