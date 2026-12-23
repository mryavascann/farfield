import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildSite } from '../scripts/build-site';
import { assertOutputFolder } from '../scripts/lib/output-folder';
import { ROOT } from '../scripts/lib/page';

let folder: string;
beforeAll(async () => { folder = await mkdtemp(join(tmpdir(), 'farfield-output-')); });
afterAll(() => rm(folder, { recursive: true, force: true }));

describe('the folder a build may empty and fill', () => {
  it('is one of its own, there already or not', async () => {
    await expect(assertOutputFolder(resolve(ROOT, 'site'))).resolves.toBeUndefined();
    await expect(assertOutputFolder(folder)).resolves.toBeUndefined();
    await expect(assertOutputFolder(join(folder, 'new', 'site'))).resolves.toBeUndefined();
  });

  it('is never the repository or a folder around it, however it is written', async () => {
    for (const output of [ROOT, `${ROOT}/`, join(ROOT, 'src', '..'), dirname(ROOT), dirname(dirname(ROOT)), resolve('/')]) {
      await expect(assertOutputFolder(output), output).rejects.toThrow(/repository/);
    }
    if (process.platform === 'win32') await expect(assertOutputFolder(ROOT.toUpperCase())).rejects.toThrow(/repository/);
  });

  // In a worktree, `.git` is a file.
  it.each(['folder', 'file'])('is never the top of another repository (.git as a %s)', async (kind) => {
    const other = join(folder, kind);
    await mkdir(other);
    if (kind === 'folder') await mkdir(join(other, '.git'));
    else await writeFile(join(other, '.git'), 'gitdir: elsewhere\n');
    await expect(assertOutputFolder(other)).rejects.toThrow(/\.git/);
  });

  it('is checked by the site build before anything is written or removed', async () => {
    const other = join(folder, 'another-repository');
    await mkdir(join(other, '.git'), { recursive: true });
    await writeFile(join(other, 'notes.md'), 'keep me\n');
    await expect(buildSite(other)).rejects.toThrow(/\.git/);
    expect((await readdir(other)).sort()).toEqual(['.git', 'notes.md']);
  });
});
