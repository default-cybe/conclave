/** The hub's own reads and writes in a hunt folder (security/hunt-files.ts): a link the hunt's shell plants never leads them out. */
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendHuntFile, mkdirHunt, readHuntFile, renameHuntFile, writeHuntFile } from '../../src/security/hunt-files';

let base: string;
let hunt: string;
let out: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'hunt-files-'));
  hunt = join(base, 'hunt');
  out = join(base, 'out');
  mkdirSync(hunt);
  mkdirSync(out);
  writeFileSync(join(out, 'rc'), 'mine\n');
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

test('writes, appends, reads and renames plain files, and makes their folders', async () => {
  const f = join(hunt, 'findings', 't', 'a.log');
  await appendHuntFile(hunt, f, 'one\n');
  await appendHuntFile(hunt, f, 'two\n', 0o600);
  expect((await readHuntFile(hunt, f)).toString()).toBe('one\ntwo\n');
  await writeHuntFile(hunt, f, 'new');
  expect(readFileSync(f, 'utf8')).toBe('new');
  await expect(writeHuntFile(hunt, f, 'x', { exclusive: true })).rejects.toMatchObject({ code: 'EEXIST' });
  await renameHuntFile(hunt, f, join(hunt, 'b', 'c.log'));
  expect(readFileSync(join(hunt, 'b', 'c.log'), 'utf8')).toBe('new');
  await expect(readHuntFile(hunt, f)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(readHuntFile(hunt, join(hunt, 'b', 'c.log'), 2)).rejects.toThrow('over 2 bytes');
});

test('a link as the file, a folder above it, or a name outside is refused', async () => {
  symlinkSync(join(out, 'rc'), join(hunt, 'log'));
  symlinkSync(join(out, 'new'), join(hunt, 'dangling'));
  symlinkSync(out, join(hunt, 'dir'));
  for (const p of ['log', 'dangling', 'dir/rc', 'dir/new', 'dir/deep/new', '../out/rc'].map((n) => join(hunt, n))) {
    await expect(appendHuntFile(hunt, p, 'x'), p).rejects.toMatchObject({ code: 'EACCES' });
    await expect(writeHuntFile(hunt, p, 'x'), p).rejects.toMatchObject({ code: 'EACCES' });
  }
  for (const p of ['log', 'dir/rc', '../out/rc'].map((n) => join(hunt, n))) await expect(readHuntFile(hunt, p), p).rejects.toMatchObject({ code: 'EACCES' });
  await expect(mkdirHunt(hunt, join(hunt, 'dir', 'made'))).rejects.toMatchObject({ code: 'EACCES' });
  expect(readdirSync(out)).toEqual(['rc']);
  expect(readFileSync(join(out, 'rc'), 'utf8')).toBe('mine\n');
});

test('a link that stays in the hunt can be read, and the hunt folder may be a link itself', async () => {
  writeFileSync(join(hunt, 'scope.yaml'), 'program: a');
  symlinkSync('scope.yaml', join(hunt, 'alias'));
  symlinkSync(hunt, join(base, 'link'));
  expect((await readHuntFile(join(base, 'link'), join(base, 'link', 'alias'))).toString()).toBe('program: a');
  // a rename replaces a link, it does not write through it
  symlinkSync(join(out, 'rc'), join(hunt, 'log'));
  await renameHuntFile(hunt, join(hunt, 'scope.yaml'), join(hunt, 'log'));
  expect(lstatSync(join(hunt, 'log')).isSymbolicLink()).toBe(false);
  expect(readFileSync(join(out, 'rc'), 'utf8')).toBe('mine\n');
});

test.skipIf(process.platform === 'win32')('a pipe does not hang the hub', async () => {
  expect(Bun.spawnSync(['mkfifo', join(hunt, 'p')]).exitCode).toBe(0);
  await expect(appendHuntFile(hunt, join(hunt, 'p'), 'x')).rejects.toThrow();
  await expect(readHuntFile(hunt, join(hunt, 'p'))).rejects.toThrow('not a plain file');
});

test.skipIf(process.platform !== 'linux')('swapping a folder for a link during the write never wins', async () => {
  // d is a real folder and a link to out, in turns, as fast as a process can
  const script = `import os, sys
os.chdir(sys.argv[1])
def go(f, *a):
    try: f(*a)
    except OSError: pass
print("up", flush=True)
i = 0
while True:
    i += 1
    go(os.mkdir, "d")
    go(os.rename, "d", "r%d" % i)
    go(os.symlink, sys.argv[2], "d")
    go(os.unlink, "d")
`;
  const swap = Bun.spawn(['python3', '-c', script, hunt, out], { stdout: 'pipe', stderr: 'ignore' });
  await swap.stdout.getReader().read();
  let ok = 0;
  let refused = 0;
  try {
    for (let i = 0; i < 3000; i++) await appendHuntFile(hunt, join(hunt, 'd', 'rc'), 'x\n').then(() => ok++, () => refused++);
  } finally {
    swap.kill('SIGKILL');
    await swap.exited;
  }
  expect(ok).toBeGreaterThan(0);
  expect(refused).toBeGreaterThan(0);
  expect(readFileSync(join(out, 'rc'), 'utf8')).toBe('mine\n');
  expect(existsSync(join(out, 'new'))).toBe(false);
}, 30_000);
