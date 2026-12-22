import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const files = ['README.md', ...readdirSync('docs').filter((name) => name.endsWith('.md')).map((name) => `docs/${name}`)];

describe.each(files)('repository links in %s', (file) => {
  const links = [...readFileSync(file, 'utf8').matchAll(/\[([^\]]*)\]\((?!https?:|#)([^)\s]+)\)/g)]
    .map(([, text, target]) => ({ text: text!, target: target!, path: resolve(dirname(file), target!.split('#')[0]!) }));

  it('point at files that exist, without line numbers that drift', () => {
    for (const { target, path } of links) {
      expect(existsSync(path), target).toBe(true);
      expect(target).not.toMatch(/#L\d/);
    }
  });

  it('name tests that the linked file still has', () => {
    for (const { text, path } of links.filter(({ path }) => /[\\/]test\.rs$|\.test\.ts$/.test(path))) {
      const name = /^`([^`]+)`$/.exec(text)?.[1];
      if (!name) continue;
      const source = readFileSync(path, 'utf8');
      expect(path.endsWith('.rs') ? source.includes(`fn ${name}(`) : source.includes(`('${name}'`), name).toBe(true);
    }
  });
});
