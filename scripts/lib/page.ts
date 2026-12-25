/**
 * Build one self-contained HTML page: esbuild bundles `<dir>/main.ts`, then the script and
 * `<dir>/styles.css` with its fonts are inlined into `<dir>/index.html`. No external resources.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { withTabIcon } from './icon';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const EMBEDDED = { woff2: 'font/woff2', webp: 'image/webp' };

/** The stylesheet with every font and image file it names embedded in it. The pages' policies allow no other font. */
export async function inlineStyles(file: string): Promise<string> {
  const styles = await readFile(file, 'utf8');
  const named = /url\("([^"]+\.(woff2|webp))"\)/g;
  const files = new Map<string, string>();
  for (const [, path] of styles.matchAll(named)) {
    files.set(path!, (await readFile(resolve(dirname(file), path!))).toString('base64'));
  }
  return styles.replace(named, (_, path: string, type: keyof typeof EMBEDDED) => `url(data:${EMBEDDED[type]};base64,${files.get(path)})`);
}

/** `entry` replaces the page's own script; the browser tests draw their screens in the real page this way. */
export async function bundlePage(sourceDir: string, entry?: string): Promise<string> {
  const source = resolve(ROOT, sourceDir);
  const [result, template, styles] = await Promise.all([
    build({
      entryPoints: [entry ?? resolve(source, 'main.ts')],
      bundle: true,
      write: false,
      platform: 'browser',
      format: 'iife',
      target: ['es2020'],
      minify: true,
      legalComments: 'none',
      logLevel: 'silent',
      define: { global: 'globalThis' },
    }),
    readFile(resolve(source, 'index.html'), 'utf8'),
    inlineStyles(resolve(source, 'styles.css')),
  ]);
  const script = result.outputFiles[0]?.text;
  if (!script || !template.includes('/*BUNDLE*/') || !template.includes('/*STYLES*/')) {
    throw new Error(`${sourceDir}: HTML is missing its inline script or style`);
  }
  return withTabIcon(template)
    .replace('/*STYLES*/', () => styles)
    .replace('/*BUNDLE*/', () => script.replace(/<\/(script)/gi, '<\\/$1'));
}

export async function writePage(sourceDir: string, outFile: string): Promise<number> {
  const html = await bundlePage(sourceDir);
  const output = resolve(ROOT, outFile);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, html);
  return Buffer.byteLength(html);
}
