/**
 * The hub's own folders that a hunt's shell can write to. What lies in them
 * was chosen by the hunt, so LocalMachine runs programs there in a sandbox
 * (git runs what the repository's config names) and opens files there with
 * security/hunt-files.ts. Filled by session/hunt-folders.ts; empty in a daemon
 * and on a hub without bwrap, where the hunt's shell has no sandbox to leave.
 */
import { realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { ExecOptions } from './types';

export interface HuntFolder {
  /** Where the shadow repositories of its checkpoints are kept (session/checkpoints.ts). */
  checkpoints: string;
  /** Starts the folder's sandbox when needed. Rejects when it cannot start. */
  wrap(): Promise<NonNullable<ExecOptions['wrap']>>;
}

/** By real path. */
const folders = new Map<string, HuntFolder>();

export function addHuntFolder(dirs: string[], folder: HuntFolder): void {
  for (const d of dirs) folders.set(d, folder);
}

/** The hunt folder a path of the hub is in, with its own path as `path` spells it; links above it are followed. */
export function huntFolderOf(path: string): (HuntFolder & { dir: string }) | undefined {
  if (!folders.size) return undefined;
  const above = [resolve(path)];
  for (let up = dirname(above[0]); up !== above[0]; up = dirname(up)) above.unshift(up);
  // from the top: the first one found cannot be swapped by a hunt, a link below it can
  for (const dir of above) {
    let real: string;
    try {
      real = realpathSync(dir);
    } catch {
      return undefined;
    }
    const f = folders.get(real);
    if (f) return { ...f, dir };
  }
  return undefined;
}
