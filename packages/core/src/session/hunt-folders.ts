/**
 * Which folders are a hunt's (machine/hunt-folders.ts), and the sandbox the
 * hub's own programs run in there: git for the diff, checkpoints, worktrees
 * and probes, a verify command, a worktree's setup.
 *
 * It is a second sandbox, without the gateway, so these programs have no
 * network, and it does not need the session: a folder stays marked when its
 * hunt is deleted, because its files are still what the hunt made of them.
 * Only the owner trusting the folder ends it (egress.ts releaseHuntFolder).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { appendFile, lstat, mkdir, readFile, readdir, rm, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { conclaveHome } from '../config/paths';
import { HUNT_RELEASE, addHuntFolder, removeHuntFolder, repoAt, type HuntFolder } from '../machine/hunt-folders';
import { hubHomes } from '../machine/private';
import type { GrantKv } from '../security/grants';
import { HuntSandbox, bwrapPath, heldIn } from '../security/sandbox';
import type { Session } from '../types';
import { worktreePath } from '../workflows/worktrees';
import type { ScopeGuardHost } from './scope-guard';

type Host = ScopeGuardHost & { config?: { paths: { home: string } } };
type MarkHost = Pick<Host, 'config' | 'repos'>;

const KV = 'security.huntFolders';

interface Folder {
  hunts: Set<string>;
  trees: string;
  mark: HuntFolder;
  box?: Promise<HuntSandbox>;
}

const known = new WeakMap<object, Map<string, Folder>>();

export const hubHomeOf = (host: Pick<Host, 'config'>) => host.config?.paths.home ?? conclaveHome();
/** Every home a hunt's sandbox hides. */
export const homesOf = (host: Pick<Host, 'config'>) => [...hubHomes(), hubHomeOf(host)];
export const sandboxDir = (host: Pick<Host, 'config'>, key: string) => join(hubHomeOf(host), 'sandbox', key.replace(/[^\w.-]/g, '-'));
/** Workflow worktrees of the repository at a hunt folder sit outside it. */
export const treesOf = (root: string) => dirname(worktreePath(homedir(), root, 'run', 0));

function add(host: MarkHost, root: string): Folder {
  let mine = known.get(host);
  if (!mine) known.set(host, (mine = new Map()));
  const have = mine.get(root);
  if (have) return have;
  const id = `folder-${createHash('sha256').update(root).digest('hex').slice(0, 16)}`;
  const checkpoints = join(hubHomeOf(host), 'checkpoints', id);
  const folder: Folder = { hunts: new Set(), trees: treesOf(root), mark: { root, checkpoints, wrap: () => wrap() } };
  mkdirSync(checkpoints, { recursive: true, mode: 0o700 });
  mkdirSync(folder.trees, { recursive: true });
  const wrap = async () => {
    const old = folder.box;
    const cur = await old?.catch(() => undefined);
    if (cur?.alive) return cur.wrap;
    // another call started one while this one waited
    if (folder.box === old) {
      const dir = sandboxDir(host, id);
      mkdirSync(folder.trees, { recursive: true });
      folder.box = HuntSandbox.start({ bwrap: bwrapPath() ?? 'bwrap', dir, cwd: root, writable: [folder.trees, checkpoints], hide: homesOf(host), listen: async () => () => {} });
    }
    try {
      return (await folder.box!).wrap;
    } catch (err) {
      throw Object.assign(new Error(`The sandbox of this hunt folder did not start, so Conclave ran nothing in it: ${(err as Error).message}. ${HUNT_RELEASE}`), { status: 409 });
    }
  };
  addHuntFolder([root, realpathSync(folder.trees), realpathSync(checkpoints)], folder.mark);
  mine.set(root, folder);
  return folder;
}

/**
 * Why a new hunt cannot work in this folder of the hub, or undefined. Either its
 * sandbox would not start there, or the folder is inside another repository: git
 * that someone runs in that one goes into the hunt's and runs what its config names.
 */
export function huntFolderProblem(host: Pick<Host, 'config'>, cwd: string): string | undefined {
  if (!bwrapPath()) return undefined;
  const own = 'A hunt needs a folder of its own, such as ~/hunts/acme.';
  if (heldIn(cwd, homesOf(host))) return `${own} ${cwd} also holds files a hunt must not reach.`;
  // a new folder is not there yet: start from the nearest one above it that is
  let above = existsSync(cwd) ? dirname(realpathSync(cwd)) : dirname(cwd);
  while (!existsSync(above)) above = dirname(above);
  const repo = repoAt(realpathSync(above));
  return repo && `${own} ${cwd} is inside the repository at ${repo}, and git run there could start a program the hunt left.`;
}

/** The folder a hunt works in on the hub, by real path, or undefined: on another device, or not there. */
function rootOf(host: Host, anchor: Session): string | undefined {
  if (anchor.device && anchor.device !== 'local') return undefined;
  try {
    return realpathSync(host.machineFor(anchor).resolve(anchor.cwd, ''));
  } catch {
    return undefined;
  }
}

/** From now on the hub treats this folder of its own (a real path) as a hunt's. */
export function markHuntFolder(host: MarkHost, root: string): void {
  // a hunt in the home folder gets no shell (HuntSandbox.start refuses), and marking it would sandbox every other session's git
  if (!bwrapPath() || known.get(host)?.has(root) || heldIn(root, homesOf(host))) return;
  add(host, root);
  const kv = host.repos.kv as GrantKv;
  const all = kv.get<string[]>(KV, []);
  if (!all.includes(root)) kv.set(KV, [...all, root]);
}

/** Mark a hunt's folder, before the hub or the hunt does anything in it. */
export function markHunt(host: Host, anchor: Session): void {
  const root = rootOf(host, anchor);
  if (!root) return;
  markHuntFolder(host, root);
  known.get(host)?.get(root)?.hunts.add(anchor.id);
}

/** At start: the folders of earlier hunts, those from before this list was kept included. */
export function loadHuntFolders(host: Host): void {
  if (!bwrapPath()) return;
  const homes = homesOf(host);
  for (const root of host.repos.kv.get<string[]>(KV, [])) if (existsSync(root) && !heldIn(root, homes)) add(host, root);
  for (const s of allSessions(host)) if (s.chat?.security) markHunt(host, s);
}

function allSessions(host: Host): Session[] {
  const { sessions } = host.repos as { sessions?: { list(f: { limit: number; incognito?: boolean }): Session[] } };
  return [false, true].flatMap((incognito) => sessions?.list({ limit: 100_000, incognito }) ?? []);
}

/** The sessions that still hunt in this folder. */
export function huntsIn(host: Host, root: string, anchorOf: (s: Session) => Session | undefined): Session[] {
  return allSessions(host).filter((s) => anchorOf(s)?.id === s.id && rootOf(host, s) === root);
}

/** End a folder's mark: its sandbox stops, and its checkpoints stay usable. False when the folder came into use meanwhile (`busy`), so the mark stays. */
export async function unmark(host: Host, root: string, busy: () => boolean): Promise<boolean> {
  const f = known.get(host)?.get(root);
  if (!f) return true;
  await stop(host, root, f);
  // the hub's own shadow repositories borrow the objects, never the config, which programs of the hunt could write
  const kept = join(hubHomeOf(host), 'checkpoints');
  for (const e of await readdir(f.mark.checkpoints, { withFileTypes: true }).catch(() => [])) {
    const objects = join(f.mark.checkpoints, e.name, 'objects');
    if (!e.isDirectory() || !/^[0-9a-f]{16}$/.test(e.name) || !(await lstat(objects).catch(() => undefined))?.isDirectory()) continue;
    const info = join(kept, e.name, 'objects', 'info');
    const list = join(info, 'alternates');
    await mkdir(info, { recursive: true });
    if (!(await readFile(list, 'utf8').catch(() => '')).split('\n').includes(objects)) await appendFile(list, `${objects}\n`);
  }
  if (busy() || f.box) return false;
  removeHuntFolder(f.mark);
  known.get(host)?.delete(root);
  const kv = host.repos.kv as GrantKv;
  kv.set(KV, kv.get<string[]>(KV, []).filter((d) => d !== root));
  return true;
}

async function stop(host: Host, root: string, f: Folder): Promise<void> {
  const box = f.box;
  f.box = undefined;
  await (await box?.catch(() => undefined))?.stop();
  await rm(sandboxDir(host, `folder-${createHash('sha256').update(root).digest('hex').slice(0, 16)}`), { recursive: true, force: true }).catch(() => {});
}

/** Stop the sandboxes of folders whose hunts are all deleted; the next call in one starts it again. */
export async function stopIdleFolders(host: Host): Promise<void> {
  for (const [root, f] of known.get(host) ?? []) if (f.box && ![...f.hunts].some((id) => host.getSession(id))) await stop(host, root, f);
}

/** Stop them all (shutdown, tests). */
export async function stopHuntFolders(host: Host): Promise<void> {
  for (const [root, f] of known.get(host) ?? []) {
    await stop(host, root, f);
    // only when empty
    await rmdir(f.trees).catch(() => {});
  }
}
