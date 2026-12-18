import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'src/recipient');
const output = resolve(root, 'dist/recipient.html');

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
  }),
  readFile(resolve(source, 'index.html'), 'utf8'),
  readFile(resolve(source, 'styles.css'), 'utf8'),
]);

const script = result.outputFiles[0]?.text;
if (!script || !template.includes('/*BUNDLE*/') || !template.includes('/*STYLES*/')) {
  throw new Error('Recipient HTML is missing its inline script or style');
}
const html = template
  .replace('/*STYLES*/', () => styles)
  .replace('/*BUNDLE*/', () => script.replace(/<\/(script)/gi, '<\\/$1'));
await mkdir(dirname(output), { recursive: true });
await writeFile(output, html);
console.log(`dist/recipient.html: ${Buffer.byteLength(html)} bytes`);
