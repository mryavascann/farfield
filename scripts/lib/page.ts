/**
 * Build one self-contained HTML page: esbuild bundles `<dir>/main.ts`, then the script and
 * `<dir>/styles.css` are inlined into `<dir>/index.html`. No external resources.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export async function bundlePage(sourceDir: string): Promise<string> {
  const source = resolve(ROOT, sourceDir);
  const [result, template, styles] = await Promise.all([
    build({
      entryPoints: [resolve(source, 'main.ts')],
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
    readFile(resolve(source, 'styles.css'), 'utf8'),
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
