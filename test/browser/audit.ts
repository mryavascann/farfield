/** Checks that run inside a page. Each is sent there as text, so it uses nothing from around it. */

/**
 * What is wrong with the screen as drawn. Every control is at least `target` pixels wide and high.
 * Inside `pictures` only words and controls have to stay in the window, and their contrast is not judged here.
 * A link in a sentence of `text` is as high as its line.
 */
export function audit(target: number, pictures = 'none', text = 'none'): string[] {
  const problems: string[] = [];
  const view = document.documentElement;
  const name = (e: Element) => `<${e.tagName.toLowerCase()}${e.id && ` id="${e.id.replace(/-G[A-Z2-7]{55}/, '-…')}"`}${e.className && ` class="${String(e.className)}"`}> ${(e.textContent ?? '').trim().slice(0, 28)}`;
  const drawn = (e: Element) => {
    const box = e.getBoundingClientRect();
    // One pixel is how words for screen readers alone are drawn. What is folded away has a size but is not drawn.
    return box.width > 1 && box.height > 1 && !e.closest('.visually-hidden') && e.checkVisibility() && getComputedStyle(e).visibility !== 'hidden';
  };
  const everything = [...document.body.querySelectorAll<HTMLElement>('*')].filter(drawn);
  const says = (e: Element) => [...e.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim()) || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName);

  if (view.scrollWidth > view.clientWidth) problems.push(`the page is ${view.scrollWidth - view.clientWidth}px wider than the window`);
  for (const e of everything) {
    const box = e.getBoundingClientRect();
    if (e.closest('.table-scroll') && !e.classList.contains('table-scroll')) continue;
    if (e.closest(pictures) && !says(e) && !e.matches('a, button')) continue;
    if (box.right > view.clientWidth + 1 || box.left < -1) problems.push(`outside the window: ${name(e)}`);
    const { overflowX, display } = getComputedStyle(e);
    if (overflowX !== 'visible' && display !== 'inline' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && !e.classList.contains('table-scroll')
      && e.scrollWidth > e.clientWidth + 1) problems.push(`cut off: ${name(e)}`);
  }

  for (const e of everything) {
    if (!e.matches('a[href], button, input, select, summary, textarea')) continue;
    if (e.closest(text) && getComputedStyle(e).display === 'inline' && says(e.parentElement!)) continue;
    // A press on its label reaches a check box or the file button as well.
    const box = ((e as HTMLInputElement).type === 'checkbox' ? e.closest('label') ?? e : e).getBoundingClientRect();
    if (box.width < target || box.height < target) problems.push(`a target of ${Math.round(box.width)}×${Math.round(box.height)}: ${name(e)}`);
  }

  const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const seen = new Map<string, number[]>();
  const channels = (color: string): number[] => {
    if (!seen.has(color)) {
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillStyle = color;
      pixel.fillRect(0, 0, 1, 1);
      seen.set(color, [...pixel.getImageData(0, 0, 1, 1).data]);
    }
    return seen.get(color)!;
  };
  const light = (color: string) => {
    const [r, g, b] = channels(color).map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const ground = (e: Element | null): string => {
    for (let at = e; at; at = at.parentElement) {
      const { backgroundColor } = getComputedStyle(at);
      if (channels(backgroundColor)[3] === 255) return backgroundColor;
    }
    return 'rgb(255, 255, 255)';
  };
  for (const e of everything) {
    if (!says(e) || (e as HTMLInputElement).type === 'checkbox' || e.closest(pictures)) continue;
    const [a, b] = [light(getComputedStyle(e).color), light(ground(e))].sort((x, y) => y - x);
    const contrast = (a! + 0.05) / (b! + 0.05);
    if (contrast < 4.5) problems.push(`contrast ${contrast.toFixed(2)}: ${name(e)}`);
  }

  for (const e of document.querySelectorAll('[hidden]')) if (e.getClientRects().length) problems.push(`hidden but drawn: ${name(e)}`);
  for (const e of everything) {
    if (e.matches('.field-error, .notice, [role="alert"], [role="status"]') && !e.innerText.trim() && e.offsetHeight > 0) problems.push(`an empty box: ${name(e)}`);
  }
  return [...new Set(problems)];
}

/** The focused control, also in a frame, and whether its ring can be told from what is around it; null when the focus has left the page. */
export function ring(): { control: string; visible: boolean } | null {
  const frame = document.activeElement instanceof HTMLIFrameElement ? document.activeElement.contentDocument : null;
  const page = frame ?? document;
  const e = page.activeElement;
  if (!e || e === page.body) return null;
  const style = getComputedStyle(e);
  const pixel = document.createElement('canvas').getContext('2d')!;
  const light = (color: string) => {
    pixel.fillStyle = color;
    pixel.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...pixel.getImageData(0, 0, 1, 1).data].map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const inside = parseFloat(style.outlineOffset) < 0;
  let ground = 'rgb(255, 255, 255)';
  for (let at = inside ? e : e.parentElement; at; at = at.parentElement) {
    const { backgroundColor } = getComputedStyle(at);
    if (!/, 0\)$|transparent/.test(backgroundColor)) { ground = backgroundColor; break; }
  }
  const colors = [
    ...(style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 3 ? [style.outlineColor] : []),
    ...(style.boxShadow.match(/(?:rgba?|oklab|oklch|color)\([^)]*\)/g) ?? []),
  ];
  const visible = colors.some((color) => {
    const [a, b] = [light(color), light(ground)].sort((x, y) => y - x);
    return (a! + 0.05) / (b! + 0.05) >= 3;
  });
  const all = [...page.querySelectorAll('*')];
  return { control: `${frame ? 'frame ' : ''}${all.indexOf(e)} ${e.tagName.toLowerCase()} ${(e.id || e.className || (e.textContent ?? '')).slice(0, 40)}`, visible };
}
