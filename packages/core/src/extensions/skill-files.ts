/**
 * A skill's scripts and reference files on the device its session works on.
 * The model gets the skill's text from the hub, but Bash and Read run on the
 * device, so a skill with more than its SKILL.md is copied there when it is
 * loaded, to <home>/.cache/conclave/skills/<name>-<hash>. The hash is of the
 * files, so an unchanged skill is sent once and a changed one gets a new folder.
 */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { Machine } from '../machine/types';
import { newId } from '../util/ids';

const MAX_BYTES = 20_000_000;
const MAX_FILES = 1000;
const AT_ONCE = 8;

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The skill's folder on the device, or undefined when it is only a SKILL.md. Throws when it cannot be copied. */
export async function sendSkillFiles(machine: Machine, skill: { name: string; dir: string }): Promise<string | undefined> {
  // left out: links (one could bring in a file from outside the skill), dot files (.env, .git), and names Windows reads as a path
  const files = (await readdir(skill.dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => relative(skill.dir, join(e.parentPath, e.name)).split(sep).join('/'))
    .filter((rel) => !/(^|\/)\.|[\\:*?"<>|]/.test(rel))
    .sort();
  if (files.length < 2) return undefined;
  if (files.length > MAX_FILES) throw new Error(`it has over ${MAX_FILES} files`);

  const hash = createHash('sha256');
  const items: Array<{ rel: string; data: Buffer; exec: boolean }> = [];
  let bytes = 0;
  for (const rel of files) {
    // opened without following a link, also one put there since the listing
    const f = await open(join(skill.dir, rel), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    let data: Buffer;
    let exec: boolean;
    try {
      const st = await f.stat();
      bytes += st.size;
      if (bytes > MAX_BYTES) throw new Error(`it is over ${MAX_BYTES / 1e6} MB`);
      data = await f.readFile();
      exec = (st.mode & 0o100) !== 0;
    } finally {
      await f.close();
    }
    hash.update(`${rel}\0${data.length}\0${exec}\0`).update(data);
    items.push({ rel, data, exec });
  }
  const info = await machine.info();
  // shortcut: older copies stay until the owner clears the cache folder; worth a sweep if they add up
  const dest = `${info.home.replace(/[\\/]+$/, '')}/.cache/conclave/skills/${skill.name.replace(/[^\w.-]+/g, '-')}-${hash.digest('hex').slice(0, 12)}`;
  if (await machine.stat(dest)) return dest;

  // written aside and renamed, so dest is always whole, also with two loads at once
  const tmp = `${dest}.${newId('part')}`;
  try {
    for (let i = 0; i < items.length; i += AT_ONCE) await Promise.all(items.slice(i, i + AT_ONCE).map((f) => machine.writeFile(`${tmp}/${f.rel}`, f.data)));
    const run = items.filter((f) => f.exec).map((f) => shq(`${tmp}/${f.rel}`));
    if (run.length && info.platform !== 'win32') {
      const res = await machine.exec(`chmod u+x ${run.join(' ')}`, { cwd: info.home, timeoutMs: 10_000 });
      if (res.exitCode !== 0) throw new Error(`chmod failed: ${res.stderr.trim().slice(0, 200)}`);
    }
    await machine.rename(tmp, dest);
  } catch (err) {
    await machine.remove(tmp, { recursive: true }).catch(() => {});
    if (!(await machine.stat(dest).catch(() => null))) throw err;
  }
  return dest;
}
