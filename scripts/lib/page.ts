/**
 * Build one self-contained HTML page: esbuild bundles `<dir>/main.ts`, then the script and
 * `<dir>/styles.css` with its fonts are inlined into `<dir>/index.html`. No external resources.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The stylesheet with every font file it names embedded in it. The pages' policies allow no other font. */
async function inlineStyles(file: string): Promise<string> {
  const styles = await readFile(file, 'utf8');
  const fonts = new Map<string, string>();
  for (const [, path] of styles.matchAll(/url\("([^"]+\.woff2)"\)/g)) {
    fonts.set(path!, (await readFile(resolve(dirname(file), path!))).toString('base64'));
  }
  return styles.replace(/url\("([^"]+\.woff2)"\)/g, (_, path: string) => `url(data:font/woff2;base64,${fonts.get(path)})`);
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
  return template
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
