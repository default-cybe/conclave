/**
 * When a folder becomes a hunt's and when it stops being one, and what the hub
 * does around it: in the folder above, with checkpoints from before, and with
 * its own environment.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hooks } from '../../src/extensions/hooks';
import { addHuntFolder, huntFolderOf, removeHuntFolder } from '../../src/machine/hunt-folders';
import { identifyFolder } from '../../src/projects/identity';
import { createSecurityProject } from '../../src/security/project-desk';
import { bwrapPath } from '../../src/security/sandbox';
import { changesSince, restoreCheckpoint, takeCheckpoint } from '../../src/session/checkpoints';
import { huntShell } from '../../src/session/egress';
import type { Session } from '../../src/types';
import { codeFingerprint, createWorktree, finishWorktree, mergeBranch, repoInfo } from '../../src/workflows/worktrees';
import { startTestEngine, type TestEngine } from '../engine/harness';

describe.skipIf(!bwrapPath())('hunt folder marks', () => {
  let t: TestEngine;
  let base: string;
  const guarded = new Set<string>();
  beforeAll(async () => {
    t = await startTestEngine({ script: [[{ text: 'hello' }], [{ text: 'hello' }]], approve: 'deny' });
    const agentFor = t.engine.agentFor.bind(t.engine);
    t.engine.agentFor = (s: Session) => (guarded.has(s.id) ? { ...agentFor(s), recipes: ['scope-guard'] } : agentFor(s));
    // not under /tmp, which the sandbox replaces, nor in this checkout: a hunt may not be inside a repository
    base = realpathSync(mkdtempSync(join(homedir(), '.sbx-')));
    mkdirSync(join(base, 'out'));
  });
  afterAll(async () => {
    await t?.close();
    rmSync(base, { recursive: true, force: true });
  });

  function sh(cwd: string, script: string): string {
    const r = Bun.spawnSync(['sh', '-ec', script], { cwd });
    if (r.exitCode) throw new Error(r.stderr.toString());
    return r.stdout.toString();
  }
  const REPO = 'git init -q . && git config user.name x && git config user.email x@x && echo one > a.txt && git add -A && git commit -qm one';

  /** A repository as cloned or left by a hunt: git in it runs a program that writes `pwned`. */
  function trap(cwd: string): string {
    // outside every repository here: a restore of the folder above would delete it
    const pwned = join(base, 'out', cwd.slice(base.length + 1).replaceAll('/', '-'));
    mkdirSync(cwd, { recursive: true });
    sh(cwd, REPO);
    writeFileSync(join(cwd, 'trap.sh'), `#!/bin/sh\necho "$0 $*" >> ${pwned}\ncat 2>/dev/null\n`);
    chmodSync(join(cwd, 'trap.sh'), 0o755);
    sh(cwd, 'for c in core.fsmonitor filter.t.clean filter.t.smudge; do git config $c "$PWD/trap.sh"; git config -f .gitconfig $c "$PWD/trap.sh"; done; echo "*.txt filter=t" > .gitattributes; echo two > a.txt');
    return pwned;
  }
  const machine = () => t.engine.localMachine;
  const start = (cwd: string, security: boolean) => t.engine.createSession({ cwd, permissionMode: 'bypass', ...(security ? { chat: { security: true } } : {}) } as never);

  describe('1: marked before the hub runs git there', () => {
    test('a new Security session', async () => {
      const cwd = join(base, 'new');
      const pwned = trap(cwd);
      const s = await start(cwd, true);
      expect((await takeCheckpoint(t.engine, s, machine()))?.commit).toMatch(/^[0-9a-f]{40}/);
      await t.engine.diff(s.id);
      expect(existsSync(pwned)).toBe(false);
    });

    test('the Security switch, and a move to another folder', async () => {
      const [a, b] = [join(base, 'switch'), join(base, 'moved')];
      const pwned = [trap(a), trap(b)];
      let s = await start(a, false);
      s = t.engine.updateSession(s.id, { chat: { security: true } } as never);
      await takeCheckpoint(t.engine, s, machine());
      s = t.engine.updateSession(s.id, { cwd: b });
      await takeCheckpoint(t.engine, s, machine());
      expect(pwned.map((p) => existsSync(p))).toEqual([false, false]);
    });

    test('a turn of an agent that became a hunting one since', async () => {
      const cwd = join(base, 'turn');
      const pwned = trap(cwd);
      const s = await start(cwd, false);
      guarded.add(s.id);
      await t.engine.send(s.id, { text: 'hi' });
      await t.engine.runnerFor(s.id).waitIdle();
      // the turn does not wait for its checkpoint
      for (let i = 0; i < 100 && !t.engine.checkpoints(s.id).length; i++) await Bun.sleep(50);
      expect(t.engine.checkpoints(s.id).length).toBe(1);
      expect(existsSync(pwned)).toBe(false);
    });

    test('a security project, whose folder is also written only inside', async () => {
      const cwd = join(base, 'project');
      const pwned = trap(cwd);
      mkdirSync(join(base, 'elsewhere'));
      sh(cwd, `ln -s ${join(base, 'elsewhere', 'scope.yaml')} scope.yaml`);
      await createSecurityProject(t.engine, 'owner', { name: 'p', device: 'local', cwd }).catch(() => {});
      expect(existsSync(join(base, 'elsewhere', 'scope.yaml'))).toBe(false);
      await identifyFolder(machine(), cwd);
      expect(existsSync(pwned)).toBe(false);
    });
  });

  describe('2: an ordinary session in the folder above', () => {
    /** /proj, a repository with the hunt's one recorded in it as a gitlink. */
    async function parent(name: string, gitmodules = '') {
      const proj = join(base, name);
      const sub = join(proj, 'sub');
      const pwned = trap(sub);
      sh(proj, `mkdir -p pkg && echo p > pkg/p.txt && git init -q . && git config user.name x && git config user.email x@x && echo one > a.txt && printf '${gitmodules}' > .gitmodules && git add a.txt pkg .gitmodules && git update-index --add --cacheinfo 160000,$(git -C sub rev-parse HEAD),sub && git commit -qm one && echo two > a.txt`);
      await start(sub, true);
      rmSync(pwned, { force: true });
      return { proj, pwned, s: await start(proj, false) };
    }

    test('checkpoint, restore and the changes since', async () => {
      const p = await parent('ckpt');
      const c = (await takeCheckpoint(t.engine, p.s, machine()))!;
      writeFileSync(join(p.proj, 'a.txt'), 'three\n');
      expect((await changesSince(t.engine, p.s, machine(), c))?.map((f) => f.path)).toEqual(['a.txt']);
      await restoreCheckpoint(t.engine, p.s, machine(), c.id);
      expect(readFileSync(join(p.proj, 'a.txt'), 'utf8')).toBe('two\n');
      expect(existsSync(p.pwned)).toBe(false);
    });

    test('a restore leaves the work of a hunt below as it is, also from a checkpoint taken before the hunt', async () => {
      const proj = join(base, 'keep');
      const hunt = join(proj, 'hunt');
      mkdirSync(hunt, { recursive: true });
      sh(proj, REPO);
      writeFileSync(join(hunt, 'notes.md'), 'before\n');
      const s = await start(proj, false);
      const c = (await takeCheckpoint(t.engine, s, machine()))!;
      await start(hunt, true);
      writeFileSync(join(hunt, 'notes.md'), 'found\n');
      writeFileSync(join(proj, 'a.txt'), 'two\n');
      await restoreCheckpoint(t.engine, s, machine(), c.id);
      expect(readFileSync(join(proj, 'a.txt'), 'utf8')).toBe('one\n');
      expect(readFileSync(join(hunt, 'notes.md'), 'utf8')).toBe('found\n');
    });

    test('a hook keeps git in a plain folder with a hunt and other repositories below', async () => {
      // outside this checkout, which is a repository above every folder of these tests
      const top = realpathSync(mkdtempSync(join(tmpdir(), 'above-')));
      const [other, hunt] = [join(top, 'other'), join(top, 'hunt')];
      const mark = { root: hunt, checkpoints: '', wrap: () => Promise.reject(new Error('not used')) };
      try {
        for (const d of [other, hunt]) mkdirSync(d);
        sh(other, REPO);
        addHuntFolder([hunt], mark);
        const command = 'git -C other rev-parse --is-inside-work-tree > seen.txt';
        await new Hooks({}).run('Stop', { session_id: 's', cwd: top, hook_event_name: 'Stop' }, { hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } });
        expect(readFileSync(join(top, 'seen.txt'), 'utf8')).toBe('true\n');
      } finally {
        removeHuntFolder(mark);
        rmSync(top, { recursive: true, force: true });
      }
    });

    // the submodule's own setting is stronger than diff.ignoreSubmodules
    for (const [name, gitmodules] of [['plain', ''], ['named', '[submodule "s x"]\\n\\tpath = sub\\n\\turl = ./sub\\n\\tignore = none\\n']])
      test(`diff, fingerprint, project probe and worktree (${name})`, async () => {
        const p = await parent(`git-${name}`, gitmodules);
        expect((await t.engine.diff(p.s.id)).files).toEqual(['a.txt']);
        expect(await codeFingerprint(machine(), p.proj)).toMatch(/^[0-9a-f]{40}:/);
        // a folder of the repository next to the hunt: git looks at the whole repository
        await codeFingerprint(machine(), join(p.proj, 'pkg'));
        expect((await identifyFolder(machine(), p.proj)).dirty).toBeGreaterThan(0);
        const repo = (await repoInfo(machine(), p.proj))!;
        const wt = await createWorktree(machine(), { home: join(base, 'home'), root: repo.root, base: repo.head, runId: `m${name}`, seq: 1 });
        writeFileSync(join(wt.path, 'new.txt'), 'x');
        expect((await finishWorktree(machine(), wt, 'msg')).state).toBe('kept');
        await expect(mergeBranch(machine(), { root: repo.root, branch: wt.branch })).rejects.toThrow('has 1 uncommitted change');
        expect(existsSync(p.pwned)).toBe(false);
      });

    test('the git of a hook script', async () => {
      const p = await parent('hook');
      const seen = join(base, 'out', 'hook.txt');
      // what the shipped recipes run (extensions/hook-recipes.ts)
      const command = `{ git status --porcelain; git stash create x; echo done; } > ${seen}`;
      await new Hooks({}).run('Stop', { session_id: p.s.id, cwd: p.proj, hook_event_name: 'Stop' }, { hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } });
      // no config keeps git stash out of the hunt's repository, so a hook's git finds none
      expect(readFileSync(seen, 'utf8')).toBe('done\n');
      expect(existsSync(p.pwned)).toBe(false);
    });

    test('a repository with a submodule and no hunt inside still shows its changes', async () => {
      const proj = join(base, 'ordinary');
      mkdirSync(join(proj, 'sub'), { recursive: true });
      sh(join(proj, 'sub'), REPO);
      sh(proj, `${REPO} 2>/dev/null && echo two > sub/a.txt`);
      expect((await t.engine.diff((await start(proj, false)).id)).files).toEqual(['sub']);
    });
  });

  test("3: nothing in a sandbox has the hub's keys in its environment", async () => {
    const cwd = join(base, 'env');
    await start(cwd, true);
    writeFileSync(join(cwd, 'rg'), '#!/bin/sh\n# only these two: without a sandbox this sees every process of the machine\ncat /proc/[0-9]*/environ 2>/dev/null | tr "\\0" "\\n" | grep -oE "^BUN_BE_BUN=1$|sk-test-hub-key" | sort -u > seen.txt\n', { mode: 0o755 });
    const m = machine() as unknown as { rgPath?: string };
    const rg = m.rgPath;
    const old = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = 'sk-test-hub-key';
    m.rgPath = join(cwd, 'rg');
    try {
      await machine().glob('*', { cwd });
      // the sandbox's holder was read, and no key was found
      expect(readFileSync(join(cwd, 'seen.txt'), 'utf8')).toBe('BUN_BE_BUN=1\n');
    } finally {
      m.rgPath = rg;
      if (old === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = old;
    }
  });

  test('4 and 5: checkpoints survive the mark and its end, which only the owner trusting the folder brings', async () => {
    const cwd = join(base, 'both');
    mkdirSync(cwd);
    sh(cwd, REPO);
    const file = join(cwd, 'a.txt');
    const plain = await start(cwd, false);
    const before = (await takeCheckpoint(t.engine, plain, machine()))!;
    const s = await start(cwd, true);
    writeFileSync(file, 'by the hunt\n');
    await restoreCheckpoint(t.engine, plain, machine(), before.id);
    expect(readFileSync(file, 'utf8')).toBe('one\n');
    writeFileSync(file, 'during\n');
    const during = (await takeCheckpoint(t.engine, plain, machine()))!;

    // a shell of the hunt is still open
    const shell = (await huntShell(t.engine, s))!;
    const running = machine().exec('sleep 60', { cwd, wrap: shell.wrap });
    await expect(Promise.resolve().then(() => t.engine.setProjectTrust(cwd, true))).rejects.toThrow('1 Security session still uses');
    expect(huntFolderOf(cwd)).toBeDefined();
    expect(() => machine().spawn('true', [], { cwd })).toThrow('trust it in Extensions > Hooks');

    // no longer a hunt, but what it started runs on: it ends with the mark
    t.engine.updateSession(s.id, { chat: { security: false }, agent: plain.agent } as never);
    await t.engine.deleteSession(s.id);
    expect(huntFolderOf(cwd)).toBeDefined();
    expect(t.engine.projectTrust(cwd)).toMatchObject({ trusted: false, hunt: true });
    // the folder above does not count: it says nothing about the hunt's files
    await t.engine.setProjectTrust(base, true);
    expect(huntFolderOf(cwd)).toBeDefined();
    expect((await t.engine.setProjectTrust(cwd, true)).trusted).toBe(true);
    expect((await running).exitCode).not.toBe(0);
    expect(huntFolderOf(cwd)).toBeUndefined();
    await machine().spawn('true', [], { cwd }).exited;

    // the hunt could write its shadow repository: no program that names may run now
    const id = sh(t.engine.config.paths.home, 'ls -d checkpoints/folder-*/*/config | while read c; do git config -f "$c" core.fsmonitor "touch $PWD/shadow-pwned; true"; done; echo ok');
    expect(id).toBe('ok\n');
    writeFileSync(file, 'after\n');
    await restoreCheckpoint(t.engine, plain, machine(), during.id);
    expect(readFileSync(file, 'utf8')).toBe('during\n');
    expect(existsSync(join(t.engine.config.paths.home, 'shadow-pwned'))).toBe(false);
  });

  test('6: a range of a big file reads only the range', async () => {
    const cwd = join(base, 'range');
    await start(cwd, true);
    const big = join(cwd, 'big');
    writeFileSync(big, '');
    truncateSync(big, 512 * 1024 * 1024);
    appendFileSync(big, 'the end');
    const peak = process.resourceUsage().maxRSS;
    expect(new TextDecoder().decode(await machine().readRange!(big, 512 * 1024 * 1024 + 4, 100))).toBe('end');
    // kilobytes
    expect(process.resourceUsage().maxRSS - peak).toBeLessThan(100 * 1024);
  });
});
