/**
 * A build removes what an earlier one left at the top of its output folder, so it must never be pointed
 * at a folder that holds anything else: not the repository, no folder around it, no other repository.
 */
import { lstat, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { ROOT } from './page';

/** The path with every link in it followed; the end of it may not be there yet. */
async function real(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(await real(parent), relative(parent, path));
  }
}

/** Throws unless `output` is a folder that a build may empty and fill. Call it before anything is written. */
export async function assertOutputFolder(output: string): Promise<void> {
  const folder = await real(resolve(output));
  const toRoot = relative(folder, await real(ROOT));
  if (!toRoot || !(isAbsolute(toRoot) || toRoot.split(/[\\/]/)[0] === '..')) {
    throw new Error(`${folder} is the repository or a folder around it; a build needs a folder of its own`);
  }
  // A folder in a clone, a file in a worktree.
  const git = await lstat(join(folder, '.git')).catch(() => undefined);
  if (git) throw new Error(`${folder} contains .git; a build needs a folder of its own`);
}
