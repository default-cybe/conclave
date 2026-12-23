/**
 * The hub's own folders that a hunt's shell can write to. What lies in them
 * was chosen by the hunt, so LocalMachine runs programs there in a sandbox
 * (git runs what the repository's config names) and opens files there with
 * security/hunt-files.ts. Filled by session/hunt-folders.ts; empty in a daemon
 * and on a hub without bwrap, where the hunt's shell has no sandbox to leave.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import type { ExecOptions } from './types';

/** How the owner ends it, for the messages that refuse something in a hunt folder (session/egress.ts releaseHuntFolder). */
export const HUNT_RELEASE = 'When no Security session uses the folder any more, trust it in Extensions > Hooks to end this.';

export interface HuntFolder {
  /** The hunt folder itself, by real path; its worktrees and checkpoints lie elsewhere. */
  root: string;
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

export function removeHuntFolder(folder: HuntFolder): void {
  for (const [d, f] of folders) if (f === folder) folders.delete(d);
}

function realOf(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

/** The hunt folders below a real path, relative to it. */
function huntsBelow(top: string): string[] {
  const start = top.endsWith(sep) ? top : top + sep;
  return [...folders.keys()].filter((d) => d.startsWith(start)).map((d) => d.slice(start.length));
}

/**
 * Pathspecs that keep git add (and a restore) in this folder out of the hunt
 * folders below it. add asks a nested repository for its status whatever the
 * config says, and that runs what the hunt put in its config. A repository
 * between the two is left out whole: its status would go on into the hunt's.
 */
export function huntExcludes(cwd: string): string[] {
  const top = folders.size ? realOf(cwd) : undefined;
  if (!top) return [];
  const out = huntsBelow(top).map((rel) => {
    const names = rel.split(sep);
    let n = 1;
    while (n < names.length && !existsSync(join(top, ...names.slice(0, n), '.git'))) n++;
    return `:(exclude,literal)${names.slice(0, n).join('/')}`;
  });
  return [...new Set(out)];
}

/** The repository a real path is in. */
export function repoAt(path: string): string | undefined {
  for (let dir = path; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir;
    if (dir === dirname(dir)) return undefined;
  }
}

/** Whether the repository this folder is in has a hunt folder in it. */
export function huntInRepo(cwd: string): boolean {
  const real = folders.size ? realOf(cwd) : undefined;
  const top = real && repoAt(real);
  return !!top && huntsBelow(top).length > 0;
}

/**
 * Environment that keeps the hub's git in this folder out of nested
 * repositories, when a hunt folder lies in the same repository. For git add see huntExcludes.
 */
export function huntGitEnv(cwd: string): Record<string, string> {
  const real = folders.size ? realOf(cwd) : undefined;
  if (!real) return {};
  // git works on the whole repository, also from a folder next to the hunt's; a checkpoint has its repository elsewhere
  const top = repoAt(real) ?? real;
  if (!huntsBelow(top).length) return {};
  const config = [['diff.ignoreSubmodules', 'all'], ['submodule.recurse', 'false']];
  // a submodule's own setting is stronger than diff.ignoreSubmodules
  // shortcut: names from the .gitmodules on disk; git also reads a deleted one from its index. Matters only when that one sets ignore itself.
  try {
    for (const m of readFileSync(join(top, '.gitmodules'), 'utf8').matchAll(/^\s*\[submodule\s+"((?:[^"\\]|\\.)*)"\]/gim)) config.push([`submodule.${m[1].replace(/\\(.)/g, '$1')}.ignore`, 'all']);
  } catch {
    /* no submodules named */
  }
  return Object.fromEntries([['GIT_CONFIG_COUNT', String(config.length)], ...config.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])]);
}

/** The hunt folder a path of the hub is in, with its own path as `path` spells it; links above it are followed. */
export function huntFolderOf(path: string): (HuntFolder & { dir: string }) | undefined {
  if (!folders.size) return undefined;
  const above = [resolve(path)];
  for (let up = dirname(above[0]); up !== above[0]; up = dirname(up)) above.unshift(up);
  // from the top: the first one found cannot be swapped by a hunt, a link below it can
  for (const dir of above) {
    const real = realOf(dir);
    if (!real) return undefined;
    const f = folders.get(real);
    if (f) return { ...f, dir };
  }
  return undefined;
}
