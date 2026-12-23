/**
 * Files the hub itself reads and writes in a hunt folder. The hunt's shell
 * can write there too, so any name below the folder may become a link at any
 * moment. A check followed by an open is a race the shell can win, so:
 *
 * - each folder is opened through the handle of the one above it, and where
 *   the handle really is must lie in the hunt folder;
 * - the last name is never followed when writing. When reading it may be a
 *   link, but the file that was opened must lie in the hunt folder;
 * - only plain files: a pipe would hang the hub.
 *
 * `root` is the hunt folder. It may be a link itself: the shell cannot
 * replace it, because it is a mount of the sandbox.
 * shortcut: handles by path need /proc, so macOS and Windows check the real path first and open after; there is no sandbox there, so the shell could write the target itself.
 */
import { constants as C } from 'node:fs';
import type { Dirent } from 'node:fs';
import { mkdir, open, readdir, readlink, realpath, rename, rm, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

const PROC = process.platform === 'linux';
const NOFOLLOW = C.O_NOFOLLOW ?? 0;
const NONBLOCK = C.O_NONBLOCK ?? 0;

export class HuntFileError extends Error {
  readonly code = 'EACCES';
}

const inside = (root: string, p: string) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);

interface Dir {
  /** Where the folder really is. */
  real: string;
  /** The path of a name in this very folder, whatever its own path points at by now. */
  at(name: string): string;
  close(): Promise<void>;
}

async function openDir(path: string): Promise<Dir> {
  if (!PROC) {
    const real = await realpath(path);
    return { real, at: (n) => join(real, n), close: async () => {} };
  }
  const h = await open(path, C.O_RDONLY | C.O_DIRECTORY);
  try {
    return { real: await readlink(`/proc/self/fd/${h.fd}`), at: (n) => `/proc/self/fd/${h.fd}/${n}`, close: () => h.close() };
  } catch (err) {
    await h.close();
    throw err;
  }
}

/** Run fn with a folder of the hunt open; create makes the missing ones. */
async function withDir<T>(root: string, path: string, create: boolean, fn: (dir: Dir, root: string) => Promise<T>): Promise<T> {
  const top = resolve(root);
  const full = resolve(path);
  if (!inside(top, full)) throw new HuntFileError(`${path} is not in the hunt folder ${root}`);
  let dir = await openDir(top);
  const base = dir.real;
  try {
    for (const name of relative(top, full).split(sep).filter(Boolean)) {
      if (create) await mkdir(dir.at(name)).catch((err: NodeJS.ErrnoException) => (err.code === 'EEXIST' ? undefined : Promise.reject(err)));
      const next = await openDir(dir.at(name));
      await dir.close();
      dir = next;
      if (!inside(base, dir.real)) throw new HuntFileError(`${path} leads out of the hunt folder through a link`);
    }
    return await fn(dir, base);
  } finally {
    await dir.close();
  }
}

async function plain(h: FileHandle, path: string): Promise<FileHandle> {
  try {
    if (!(await h.stat()).isFile()) throw new HuntFileError(`${path} is not a plain file`);
    return h;
  } catch (err) {
    await h.close();
    throw err;
  }
}

/** Open a file of the hunt to write, its folders made when missing. The caller closes it. */
async function openToWrite(root: string, path: string, flags: number, mode: number): Promise<FileHandle> {
  return withDir(root, dirname(resolve(path)), true, async (dir) => {
    const h = await open(dir.at(basename(path)), C.O_WRONLY | C.O_CREAT | NOFOLLOW | NONBLOCK | flags, mode).catch((err: NodeJS.ErrnoException) => {
      throw err.code === 'ELOOP' ? new HuntFileError(`${path} is a link, so the hub does not write to it`) : err;
    });
    return plain(h, path);
  });
}

export async function appendHuntFile(root: string, path: string, data: string, mode = 0o666): Promise<void> {
  const h = await openToWrite(root, path, C.O_APPEND, mode);
  try {
    await h.appendFile(data);
  } finally {
    await h.close();
  }
}

/** Write a whole file. exclusive: fail with EEXIST when the name is taken. */
export async function writeHuntFile(root: string, path: string, data: string | Uint8Array, opts: { mode?: number; exclusive?: boolean } = {}): Promise<void> {
  const h = await openToWrite(root, path, opts.exclusive ? C.O_EXCL : 0, opts.mode ?? 0o666);
  try {
    // only now: truncating at open would come before the check that it is a plain file
    await h.truncate(0);
    await h.writeFile(data);
  } finally {
    await h.close();
  }
}

/** Open a file of the hunt to read. The caller closes it. */
export async function openHuntFile(root: string, path: string): Promise<FileHandle> {
  return withDir(root, dirname(resolve(path)), false, async (dir, base) => {
    const name = dir.at(basename(path));
    const h = await plain(await open(name, C.O_RDONLY | NONBLOCK), path);
    try {
      const real = PROC ? await readlink(`/proc/self/fd/${h.fd}`) : await realpath(name);
      if (!inside(base, real)) throw new HuntFileError(`${path} is a link out of the hunt folder`);
      return h;
    } catch (err) {
      await h.close();
      throw err;
    }
  });
}

/** Read a whole file. max: refuse a bigger one. */
export async function readHuntFile(root: string, path: string, max = Infinity): Promise<Buffer> {
  const h = await openHuntFile(root, path);
  try {
    if ((await h.stat()).size > max) throw new HuntFileError(`${path} is over ${max} bytes`);
    return await h.readFile();
  } finally {
    await h.close();
  }
}

export async function mkdirHunt(root: string, path: string): Promise<void> {
  await withDir(root, path, true, async () => {});
}

export async function readHuntDir(root: string, path: string): Promise<Dirent[]> {
  return withDir(root, path, false, (dir) => readdir(dir.at('.'), { withFileTypes: true }));
}

/** Remove a file or folder. A link is removed itself, never followed. */
export async function removeHuntFile(root: string, path: string, opts: { recursive?: boolean } = {}): Promise<void> {
  await withDir(root, dirname(resolve(path)), false, (dir) => rm(dir.at(basename(path)), { recursive: !!opts.recursive, force: false }));
}

/** Rename inside the hunt folder. A link at either name is moved or replaced itself, never followed. */
export async function renameHuntFile(root: string, from: string, to: string): Promise<void> {
  await withDir(root, dirname(resolve(from)), false, (a) => withDir(root, dirname(resolve(to)), true, (b) => rename(a.at(basename(from)), b.at(basename(to)))));
}
