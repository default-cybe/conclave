/**
 * Browse on another device (@ menu, folder pickers): "~" and "~/sub" are that
 * device's home on every OS. readdir took "~" as is, so every device said
 * ENOENT: scandir '~' and the @ menu showed nothing.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startTestEngine, type TestEngine } from './harness';
import { twoDevices, winDevice, type TwoDevices } from '../projects/machines';

let t: TestEngine | undefined;
let d: TwoDevices | undefined;
afterEach(async () => {
  await t?.close();
  d?.cleanup();
  t = undefined;
  d = undefined;
});

describe('engine.browse', () => {
  test('"~" is a POSIX device\'s home, "~/sub" a folder in it, "" the home too', async () => {
    t = await startTestEngine({ script: [[{ text: 'ok' }]] });
    d = twoDevices(t.engine);
    mkdirSync(join(d.mac.home, 'code', 'app'), { recursive: true });
    writeFileSync(join(d.mac.home, 'notes.md'), 'hi');
    const home = await t.engine.browse('mac', '~');
    // entries keep the asked form, so the @ menus can match them against a "~" session folder
    expect(home.map((e) => [e.name, e.type, e.path]).sort()).toEqual([
      ['code', 'dir', '~/code'],
      ['notes.md', 'file', '~/notes.md'],
    ]);
    expect((await t.engine.browse('mac', '~/code')).map((e) => e.path)).toEqual(['~/code/app']);
    expect((await t.engine.browse('mac', d.mac.home)).map((e) => e.path).sort()).toEqual([join(d.mac.home, 'code'), join(d.mac.home, 'notes.md')]);
    expect((await t.engine.browse('mac', '')).length).toBe(2);
    expect((await t.engine.readDeviceFile('mac', '~/notes.md')).content).toBe('hi');
    await expect(t.engine.browse('mac', '~/missing')).rejects.toThrow(/ENOENT/);
  });

  test('"~" on a Windows device is C:\\Users\\<name>; a Windows path comes back with \\', async () => {
    t = await startTestEngine({ script: [[{ text: 'ok' }]] });
    d = twoDevices(t.engine);
    const real = join(d.base, 'win-home');
    mkdirSync(join(real, 'Projects', 'site'), { recursive: true });
    writeFileSync(join(real, 'todo.txt'), 'x');
    winDevice(t, d.base, [['C:\\Users\\nihir', real]]);
    const home = await t.engine.browse('win', '~');
    expect(home.map((e) => e.path).sort()).toEqual(['~/Projects', '~/todo.txt']);
    expect((await t.engine.browse('win', '~/Projects')).map((e) => e.path)).toEqual(['~/Projects/site']);
    expect((await t.engine.browse('win', 'C:\\Users\\nihir')).map((e) => e.path).sort()).toEqual(['C:\\Users\\nihir\\Projects', 'C:\\Users\\nihir\\todo.txt']);
    expect((await t.engine.readDeviceFile('win', '~/todo.txt')).content).toBe('x');
  });
});
