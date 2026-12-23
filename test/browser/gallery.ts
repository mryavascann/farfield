/** Builds `gallery-page.ts` like the site builds a page, so every screen has the page's own template, stylesheet and policy. */
import { resolve } from 'node:path';
import { siteCsp } from '../../scripts/build-site';
import { bundlePage } from '../../scripts/lib/page';

export const galleryHtml = (page: 'org' | 'recipient') => pageHtml(page, resolve(import.meta.dirname, 'gallery-page.ts'));

/** The page as the site serves it, before its settings are filled in. */
export async function pageHtml(page: 'org' | 'recipient', entry?: string): Promise<string> {
  const html = await bundlePage(`src/${page}`, entry);
  return html.replace('<meta charset="utf-8">', `$&<meta http-equiv="Content-Security-Policy" content="${siteCsp({ installable: page === 'recipient', frames: page === 'org' })}">`);
}
