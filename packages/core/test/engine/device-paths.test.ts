/**
 * The three path bugs of ROUND-IMPORT-PATHS-WORKFLOWS.md 2.1, on the real
 * engine with the scripted fake model (no paid calls):
 *
 * 1. a session on an offline paired device never runs its tools on the hub;
 *    the turn parks until the device is back;
 * 2. Bash, the read state and the notice follow a change of folder;
 * 3. a harness that cannot resume still gets the conversation as context.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SkillTool } from '../../src/tools/skill';
import { startTestEngine, toolResults, until, type Step, type TestEngine } from './harness';
import { FakeMachine } from '../machine/fake-machine';
import { isOfflineMachine } from '../../src/projects/offline';
import type { Device } from '../../src/types';

let t: TestEngine | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

let plan: Step[] = [];

async function setup(opts: Partial<Parameters<typeof startTestEngine>[0]> = {}) {
  plan = [];
  t = await startTestEngine({ script: [[{ text: 'ok' }]], route: () => plan.shift(), ...opts });
  return t;
}

function pair(t: TestEngine, m: FakeMachine): void {
  t.engine.repos.devices.insert({ id: m.id, name: m.name, tokenHash: 'test', roots: [] });
}

function connect(t: TestEngine, m: FakeMachine): void {
  const row = t.engine.repos.devices.get(m.id)!;
  const device: Device = { ...row, online: true, info: { hostname: m.name, platform: 'linux', arch: 'x64', home: '/home/me', shell: '/bin/sh', clis: {}, capabilities: [] } };
  t.engine.devices.attach(device, m);
}

describe('bug 1: an offline device does not fall back to the hub', () => {
  test('tools get a machine that refuses, and the turn parks until the device is back', async () => {
    const t = await setup();
    const mac = new FakeMachine('mac', 'macbook');
    pair(t, mac);
    const s = await t.engine.createSession({ device: 'mac', cwd: '/home/me' });
    const machine = t.engine.machineFor(s);
    expect(isOfflineMachine(machine)).toBe(true);
    expect(machine).not.toBe(t.engine.localMachine);
    await expect(machine.exec('echo hi', { cwd: '/' })).rejects.toThrow('macbook is offline');
    // the hub's own sessions still run on the hub
    const local = await t.engine.createSession({ cwd: t.cwd });
    expect(t.engine.machineFor(local)).toBe(t.engine.localMachine);

    const runner = t.engine.runnerFor(s.id);
    await runner.enqueue({ text: 'go' });
    expect(await until(() => t.engine.requireSession(s.id).status === 'waiting_input')).toBe(true);
    expect(t.requests).toHaveLength(0);
    const notices = t.engine.getMessages(s.id).filter((m) => m.kind === 'notice').map((m) => JSON.stringify(m.content));
    expect(notices.some((n) => n.includes('macbook is offline. Wait, or run on another device.'))).toBe(true);

    connect(t, mac);
    await Promise.race([runner.waitIdle(), Bun.sleep(10_000)]);
    expect(t.requests).toHaveLength(1);
    expect(t.engine.requireSession(s.id).status).toBe('idle');
  });

  test('stopping a parked turn ends it without a model call', async () => {
    const t = await setup();
    const mac = new FakeMachine('mac', 'macbook');
    pair(t, mac);
    const s = await t.engine.createSession({ device: 'mac', cwd: '/home/me' });
    const runner = t.engine.runnerFor(s.id);
    await runner.enqueue({ text: 'go' });
    expect(await until(() => t.engine.requireSession(s.id).status === 'waiting_input')).toBe(true);
    t.engine.abort(s.id);
    await Promise.race([runner.waitIdle(), Bun.sleep(5_000)]);
    expect(t.requests).toHaveLength(0);
    expect(t.engine.requireSession(s.id).status).not.toBe('running');
  });
});

describe("a skill on the hub's disk loads in a session on another device", () => {
  test('same text as on the hub, and its scripts go to the device; a lost file is not "unknown"', async () => {
    const t = await setup();
    const dir = join(t.engine.config.paths.skills, 'tidy');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), '---\nname: tidy\ndescription: Tidy a folder\n---\nSort by date.\n');
    t.engine.extensions.reload();
    const mac = new FakeMachine('mac', 'macbook');
    pair(t, mac);
    connect(t, mac);
    const load = async (device: string) => {
      const s = await t.engine.createSession({ device, cwd: device === 'local' ? t.cwd : '/home/me' });
      const host = t.engine.toolHost(t.engine.runnerFor(s.id));
      return SkillTool.run({ skill: 'tidy' }, { host } as never);
    };
    const [here, there] = [await load('local'), await load('mac')];
    expect(here.isError).toBeFalsy();
    expect(there.isError).toBeFalsy();
    expect(here.content).toContain('Sort by date.');
    expect(there.content).toContain('Sort by date.');
    // only a SKILL.md: there is no folder worth naming on the device
    expect(here.content).toContain(`Base directory for this skill: ${dir}`);
    expect(there.content).not.toContain('Base directory');

    // with a script the folder goes along, once, until a file changes; a link in it does not
    mkdirSync(join(dir, 'scripts'));
    writeFileSync(join(dir, 'scripts', 'sort.sh'), 'echo one', { mode: 0o755 });
    writeFileSync(join(t.cwd, 'private.txt'), 'hub only');
    symlinkSync(join(t.cwd, 'private.txt'), join(dir, 'link.txt'));
    writeFileSync(join(dir, '.env'), 'KEY=1');
    writeFileSync(join(dir, '..\\up.txt'), 'x');
    const base = async () => /Base directory for this skill: (\S+)\n/.exec((await load('mac')).content as string)![1];
    // two loads at once end in one whole folder
    const [first, twin] = await Promise.all([base(), base()]);
    expect(twin).toBe(first);
    const sent = [...mac.files.keys()].filter((p) => p.includes('/.cache/conclave/skills/'));
    expect(sent.sort()).toEqual([`${first}/SKILL.md`, `${first}/scripts/sort.sh`]);
    expect(first).toStartWith('/home/me/.cache/conclave/skills/tidy-');
    expect(await mac.readText(`${first}/scripts/sort.sh`)).toBe('echo one');
    expect(mac.calls.some((c) => c.startsWith(`exec:chmod u+x '${first}.part_`))).toBe(true);
    let writes = 0;
    const write = mac.writeFile.bind(mac);
    mac.writeFile = async (p, d) => (writes++, write(p, d));
    expect(await base()).toBe(first);
    expect(writes).toBe(0);
    writeFileSync(join(dir, 'scripts', 'sort.sh'), 'echo two');
    const second = await base();
    expect(second).not.toBe(first);
    expect(await mac.readText(`${second}/scripts/sort.sh`)).toBe('echo two');

    // a copy that fails still loads the text, and says the files are missing
    writeFileSync(join(dir, 'scripts', 'sort.sh'), 'echo three');
    mac.writeFile = async () => {
      throw new Error('disk full');
    };
    const partly = await load('mac');
    expect(partly.isError).toBeFalsy();
    expect(partly.content).toContain('Sort by date.');
    expect(partly.content).toContain('could not be copied to the device');
    mac.writeFile = write;

    rmSync(join(dir, 'SKILL.md'));
    const lost = await load('mac');
    expect(lost.isError).toBe(true);
    expect(lost.content).toBe('Could not load skill "tidy": its file on the hub could not be read (ENOENT)');
  });

  test("a project skill comes from the device's folder, never from the hub's folder at the same path", async () => {
    const t = await setup();
    const path = join(t.cwd, '.conclave', 'skills', 'ship', 'SKILL.md');
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '---\nname: ship\ndescription: Ship it\n---\nThe hub folder.\n');
    const mac = new FakeMachine('mac', 'macbook');
    pair(t, mac);
    connect(t, mac);
    const s = await t.engine.createSession({ device: 'mac', cwd: t.cwd });
    const load = () => SkillTool.run({ skill: 'ship' }, { host: t.engine.toolHost(t.engine.runnerFor(s.id)) } as never);
    const none = await load();
    expect(none.isError).toBe(true);
    expect(none.content).toContain('its file on the device could not be read');
    await mac.writeFile(path, '---\nname: ship\n---\nThe device folder.\n');
    const own = await load();
    expect(own.content).toContain('The device folder.');
    expect(own.content).toContain(`Base directory for this skill: ${join(path, '..')}\n`);
  });

  test('a plugin skill that links out of its plugin is refused', async () => {
    const t = await setup();
    const src = join(t.cwd, 'linky');
    mkdirSync(join(src, '.claude-plugin'), { recursive: true });
    writeFileSync(join(src, '.claude-plugin', 'plugin.json'), '{"name":"linky"}');
    for (const name of ['good', 'bad']) {
      mkdirSync(join(src, 'skills', name), { recursive: true });
      writeFileSync(join(src, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: x\n---\nPlugin text.\n`);
    }
    await t.engine.extensions.installPlugin(src);
    const secret = join(t.cwd, 'private.txt');
    writeFileSync(secret, 'hub only');
    const file = join(t.engine.extensions.plugins().find((p) => p.name === 'linky')!.dir, 'skills', 'bad', 'SKILL.md');
    rmSync(file);
    symlinkSync(secret, file);
    const mac = new FakeMachine('mac', 'macbook');
    pair(t, mac);
    connect(t, mac);
    const s = await t.engine.createSession({ device: 'mac', cwd: '/home/me' });
    const load = (skill: string) => SkillTool.run({ skill }, { host: t.engine.toolHost(t.engine.runnerFor(s.id)) } as never);
    expect((await load('linky:good')).content).toContain('Plugin text.');
    // a folder above the hub's own files does not make them the device's
    for (const cwd of ['/', join(t.engine.config.paths.home, '..')]) {
      t.engine.updateSession(s.id, { cwd });
      expect((await load('linky:good')).content).toContain('Plugin text.');
    }
    const bad = await load('linky:bad');
    expect(bad.isError).toBe(true);
    expect(bad.content).toContain('a link to a file outside its plugin');
    expect(bad.content).not.toContain('hub only');
  });
});

describe('bug 2: a new folder resets the shell and the read state', () => {
  test('Bash starts in the new folder, an old read no longer allows an edit, and a notice says so', async () => {
    const t = await setup({ approve: 'allow' });
    const a = join(t.cwd, 'a');
    const b = join(t.cwd, 'b');
    mkdirSync(join(a, 'sub'), { recursive: true });
    mkdirSync(b, { recursive: true });
    writeFileSync(join(a, 'f.txt'), 'hello\n');
    const s = await t.engine.createSession({ cwd: a, permissionMode: 'bypass' });

    plan = [[{ tool: 'Bash', input: { command: 'cd sub && pwd' } }], [{ tool: 'Read', input: { file_path: join(a, 'f.txt') } }], [{ text: 'done' }]];
    await t.run(s.id, 'look around');
    expect(toolResults(t.engine, s.id).find((r) => r.name === 'Bash')?.content).toContain(join(a, 'sub'));

    t.engine.updateSession(s.id, { cwd: b });
    const notices = t.engine.getMessages(s.id).filter((m) => m.kind === 'notice').map((m) => JSON.stringify(m.content));
    expect(notices.some((n) => n.includes(`Working folder is now ${b}`))).toBe(true);

    // a loose match (trailing space) needs a Read; an exact one would go through unread
    plan = [[{ tool: 'Bash', input: { command: 'pwd' } }], [{ tool: 'Edit', input: { file_path: join(a, 'f.txt'), old_string: 'hello ', new_string: 'bye' } }], [{ text: 'done' }]];
    await t.run(s.id, 'where now');
    const after = toolResults(t.engine, s.id);
    const pwd = after.filter((r) => r.name === 'Bash').at(-1)!;
    expect(pwd.content.trim().split('\n')[0]).toBe(b);
    const edit = after.find((r) => r.name === 'Edit')!;
    expect(edit.isError).toBe(true);
    expect(edit.content.toLowerCase()).toContain('read');
  });
});

describe('bug 3: a harness that cannot resume gets the conversation', () => {
  test('a failed resume on the same device still sends the earlier turns as context', async () => {
    const t = await setup();
    const AGENT = join(import.meta.dir, '..', 'acp', 'fake-agent.ts');
    const cfg = t.engine.config.get();
    t.engine.config.update({ providers: { ...cfg.providers, fake: { type: 'acp', command: process.execPath, args: [AGENT], env: { FAKE_ACP_FAIL_LOAD: '1' } } } });
    const s = await t.engine.createSession({ cwd: t.cwd, model: 'fake/default' });
    await t.run(s.id, 'echo remember the word heliotrope');
    const first = t.engine.requireSession(s.id).external?.fake;
    expect(first).toBeTruthy();
    // a new harness process has no open sessions, so the next turn must load (and here fails to)
    await t.engine.acp?.shutdown();
    await t.run(s.id, 'echo what was the word');
    const text = JSON.stringify(t.engine.getMessages(s.id).filter((m) => m.role === 'assistant' && m.kind === 'normal').at(-1)?.content);
    expect(text).toContain('heliotrope');
    expect(t.engine.requireSession(s.id).external?.fake).not.toBe(first);
    const notices = t.engine.getMessages(s.id).filter((m) => m.kind === 'notice').map((m) => JSON.stringify(m.content));
    expect(notices.some((n) => n.includes('could not resume here, so the conversation so far was passed as context'))).toBe(true);
  });
});
