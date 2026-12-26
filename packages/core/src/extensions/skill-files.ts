/**
 * A skill's scripts and reference files on the device its session works on.
 * The model gets the skill's text from the hub, but Bash and Read run on the
 * device, so a skill with more than its SKILL.md is copied there when it is
 * loaded, to <home>/.cache/conclave/skills/<name>-<hash>. The hash is of the
 * files, so an unchanged skill is sent once and a changed one gets a new folder.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Machine } from '../machine/types';

const MAX_BYTES = 20_000_000;
const MAX_FILES = 1000;
const AT_ONCE = 8;
/** Written last: a folder without it was cut off halfway and is sent again. */
const DONE = '.complete';

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The skill's folder on the device, or undefined when it is only a SKILL.md. Throws when it cannot be copied. */
export async function sendSkillFiles(machine: Machine, skill: { name: string; dir: string }): Promise<string | undefined> {
  // links are left out: one could bring in a file from outside the skill
  const files = readdirSync(skill.dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .sort();
  if (files.length < 2) return undefined;
  const stats = files.map((f) => statSync(f));
  if (files.length > MAX_FILES || stats.reduce((n, s) => n + s.size, 0) > MAX_BYTES) throw new Error('the folder is too large to copy');

  const hash = createHash('sha256');
  const items = files.map((f, i) => {
    const rel = relative(skill.dir, f).split(sep).join('/');
    const data = readFileSync(f);
    const exec = (stats[i].mode & 0o100) !== 0;
    hash.update(`${rel}\0${data.length}\0${exec}\0`).update(data);
    return { rel, data, exec };
  });
  const info = await machine.info();
  // shortcut: older copies stay until the owner clears the cache folder; worth a sweep if they add up
  const dest = `${info.home.replace(/[\\/]+$/, '')}/.cache/conclave/skills/${skill.name.replace(/[^\w.-]+/g, '-')}-${hash.digest('hex').slice(0, 12)}`;
  if (await machine.stat(`${dest}/${DONE}`)) return dest;

  for (let i = 0; i < items.length; i += AT_ONCE) await Promise.all(items.slice(i, i + AT_ONCE).map((f) => machine.writeFile(`${dest}/${f.rel}`, f.data)));
  const run = items.filter((f) => f.exec).map((f) => shq(`${dest}/${f.rel}`));
  if (run.length && info.platform !== 'win32') await machine.exec(`chmod u+x ${run.join(' ')}`, { cwd: info.home, timeoutMs: 10_000 });
  await machine.writeFile(`${dest}/${DONE}`, '');
  return dest;
}
