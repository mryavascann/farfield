/**
 * Bundle page.ts with esbuild and inline it into index.html: one self-contained file.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const HERE = dirname(fileURLToPath(import.meta.url));

export interface BuiltPage {
  html: string;
  scriptBytes: number;
}

export async function buildPage(): Promise<BuiltPage> {
  const result = await build({
    entryPoints: [resolve(HERE, 'page.ts')],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: ['es2020'],
    minify: true,
    legalComments: 'none',
    logLevel: 'silent',
  });
  const js = result.outputFiles[0]!.text.replace(/<\/(script)/gi, '<\\/$1');
  const template = readFileSync(resolve(HERE, 'index.html'), 'utf8');
  if (!template.includes('/*BUNDLE*/')) throw new Error('index.html has no /*BUNDLE*/ placeholder');
  return { html: template.replace('/*BUNDLE*/', () => js), scriptBytes: Buffer.byteLength(js) };
}
