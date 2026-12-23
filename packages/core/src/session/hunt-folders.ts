/**
 * Which folders are a hunt's (machine/hunt-folders.ts), and the sandbox the
 * hub's own programs run in there: git for the diff, checkpoints, worktrees
 * and probes, a verify command, a worktree's setup.
 *
 * It is a second sandbox, without the gateway, so these programs have no
 * network, and it does not need the session: a folder stays marked when its
 * hunt is deleted, because its files are still what the hunt made of them.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { rm, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { conclaveHome } from '../config/paths';
import { addHuntFolder } from '../machine/hunt-folders';
import { hubHomes } from '../machine/private';
import type { GrantKv } from '../security/grants';
import { HuntSandbox, bwrapPath, heldIn } from '../security/sandbox';
import type { Session } from '../types';
import { worktreePath } from '../workflows/worktrees';
import type { ScopeGuardHost } from './scope-guard';

type Host = ScopeGuardHost & { config?: { paths: { home: string } } };

const KV = 'security.huntFolders';

interface Folder {
  hunts: Set<string>;
  trees: string;
  box?: Promise<HuntSandbox>;
}

const known = new WeakMap<object, Map<string, Folder>>();

export const hubHomeOf = (host: Pick<Host, 'config'>) => host.config?.paths.home ?? conclaveHome();
/** Every home a hunt's sandbox hides. */
export const homesOf = (host: Pick<Host, 'config'>) => [...hubHomes(), hubHomeOf(host)];
export const sandboxDir = (host: Host, key: string) => join(hubHomeOf(host), 'sandbox', key.replace(/[^\w.-]/g, '-'));
/** Workflow worktrees of the repository at a hunt folder sit outside it. */
export const treesOf = (root: string) => dirname(worktreePath(homedir(), root, 'run', 0));

function add(host: Host, root: string): Folder {
  let mine = known.get(host);
  if (!mine) known.set(host, (mine = new Map()));
  const have = mine.get(root);
  if (have) return have;
  const id = `folder-${createHash('sha256').update(root).digest('hex').slice(0, 16)}`;
  const checkpoints = join(hubHomeOf(host), 'checkpoints', id);
  const folder: Folder = { hunts: new Set(), trees: treesOf(root) };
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
      throw Object.assign(new Error(`The sandbox of this hunt folder did not start, so Conclave ran nothing in it: ${(err as Error).message}`), { status: 409 });
    }
  };
  addHuntFolder([root, realpathSync(folder.trees), realpathSync(checkpoints)], { checkpoints, wrap });
  mine.set(root, folder);
  return folder;
}

/** Why a new hunt cannot work in this folder of the hub, or undefined: its sandbox would not start there. */
export function huntFolderProblem(host: Pick<Host, 'config'>, cwd: string): string | undefined {
  if (!bwrapPath() || !heldIn(cwd, homesOf(host))) return undefined;
  return `A hunt needs a folder of its own, such as ~/hunts/acme. ${cwd} also holds files a hunt must not reach.`;
}

/** A hunt is about to do something in its folder: from now on the hub treats the folder as the hunt's. */
export function markHunt(host: Host, anchor: Session): void {
  if (!bwrapPath() || (anchor.device && anchor.device !== 'local')) return;
  let root: string;
  try {
    root = realpathSync(host.machineFor(anchor).resolve(anchor.cwd, ''));
  } catch {
    return;
  }
  const have = known.get(host)?.get(root);
  if (have) return void have.hunts.add(anchor.id);
  // a hunt in the home folder gets no shell (HuntSandbox.start refuses), and marking it would sandbox every other session's git
  if (heldIn(root, homesOf(host))) return;
  add(host, root).hunts.add(anchor.id);
  const kv = host.repos.kv as GrantKv;
  const all = kv.get<string[]>(KV, []);
  if (!all.includes(root)) kv.set(KV, [...all, root]);
}

/** At start: the folders of earlier hunts, those from before this list was kept included. */
export function loadHuntFolders(host: Host): void {
  if (!bwrapPath()) return;
  const homes = homesOf(host);
  for (const root of host.repos.kv.get<string[]>(KV, [])) if (existsSync(root) && !heldIn(root, homes)) add(host, root);
  const { sessions } = host.repos as { sessions?: { list(f: { limit: number }): Session[] } };
  for (const s of sessions?.list({ limit: 100_000 }) ?? []) if (s.chat?.security) markHunt(host, s);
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
