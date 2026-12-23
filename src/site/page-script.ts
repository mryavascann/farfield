/** What the scripts of the landing page and of the details page both do. */
export const one = <E extends HTMLElement = HTMLElement>(selector: string, from: ParentNode = document) => from.querySelector<E>(selector)!;
export const all = <E extends HTMLElement = HTMLElement>(selector: string, from: ParentNode = document) => [...from.querySelectorAll<E>(selector)];

/** A photograph that cannot come leaves its colours, not the sign of a broken picture over a heading without its foot. */
export function watchPhotographs(): void {
  for (const image of all<HTMLImageElement>('img')) {
    const show = () => image.parentElement!.classList.toggle('bare', !image.naturalWidth);
    image.addEventListener('error', show);
    image.addEventListener('load', show);
    if (image.complete && image.currentSrc) show();
  }
}
