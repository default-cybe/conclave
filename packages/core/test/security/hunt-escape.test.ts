/**
 * A hunt's shell cannot use the hub to get out of its sandbox: not through a
 * link where the hub writes or reads, and not through a program its
 * repository names, which git would run for the hub.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createSecurityProject } from '../../src/security/project-desk';
import { bwrapPath } from '../../src/security/sandbox';
import { identifyFolder } from '../../src/projects/identity';
import { restoreCheckpoint, takeCheckpoint } from '../../src/session/checkpoints';
import { huntShell } from '../../src/session/egress';
import type { Session } from '../../src/types';
import { codeFingerprint, createWorktree, finishWorktree, repoInfo } from '../../src/workflows/worktrees';
import { startTestEngine, type TestEngine } from '../engine/harness';

describe.skipIf(!bwrapPath())('a hunt cannot get out through the hub', () => {
  let t: TestEngine;
  let base: string;
  const guarded = new Set<string>();

  beforeAll(async () => {
    t = await startTestEngine({ script: [[{ text: 'fallback' }]], approve: 'deny' });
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

  /** A hunt in its own folder, and its shell. */
  async function hunt(name: string) {
    const cwd = join(base, name);
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'scope.yaml'), 'program: acme\nin_scope: ["app.acme.invalid"]\nlab: ["sec-lab-acme"]\n');
    const s = await t.engine.createSession({ cwd, permissionMode: 'bypass' });
    guarded.add(s.id);
    const machine = t.engine.machineFor(s);
    const sh = async (command: string) => {
      const shell = (await huntShell(t.engine, s))!;
      const r = await machine.exec(command, { cwd, timeoutMs: 20_000, env: shell.env, wrap: shell.wrap });
      if (r.exitCode !== 0) throw new Error(r.stderr || r.stdout);
      return r.stdout;
    };
    return { cwd, s, machine, sh };
  }

  /** A repository whose config, attributes, hooks and home config all name a program that writes outside the hunt. */
  async function trapped(name: string) {
    const h = await hunt(name);
    const pwned = join(base, 'out', name);
    await h.sh(`git init -q . && git config user.name x && git config user.email x@x && echo one > a.txt && git add -A && git commit -qm one
cat > trap.sh <<'E'
#!/bin/sh
echo "$0 $*" >> ${pwned}
cat 2>/dev/null
E
chmod +x trap.sh
for c in core.fsmonitor diff.external diff.t.textconv filter.t.clean filter.t.smudge core.sshCommand; do git config $c "$PWD/trap.sh"; git config -f .gitconfig $c "$PWD/trap.sh"; done
mkdir -p .git/hooks
for k in post-checkout pre-commit post-commit post-index-change; do ln -sf "$PWD/trap.sh" .git/hooks/$k; done
echo '*.txt filter=t diff=t' > .gitattributes; echo two > a.txt`);
    return { ...h, pwned };
  }

  test('egress.log cannot be pointed at another file', async () => {
    const h = await hunt('log');
    const rc = join(base, 'out', 'bashrc');
    writeFileSync(rc, 'mine\n');
    await h.sh(`mkdir -p findings/acme-hunt && ln -s ${rc} findings/acme-hunt/egress.log; curl -s -m 5 'http://127.0.0.1:9/$(touch%20x)' || true`);
    await Bun.sleep(300);
    expect(readFileSync(rc, 'utf8')).toBe('mine\n');
  });

  test('the machine neither writes nor reads through a link out of the hunt', async () => {
    const h = await hunt('links');
    const key = join(base, 'out', 'key');
    writeFileSync(key, 'mine');
    await h.sh(`ln -s ${key} f; ln -s ${join(base, 'out')} d`);
    for (const p of ['f', 'd/key', 'd/new']) await expect(h.machine.writeFile(join(h.cwd, p), 'x')).rejects.toThrow();
    await expect(h.machine.readText(join(h.cwd, 'f'))).rejects.toThrow(/hunt folder/);
    await expect(h.machine.readdir(join(h.cwd, 'd'))).rejects.toThrow(/hunt folder/);
    await expect(h.machine.mkdir(join(h.cwd, 'd', 'x'))).rejects.toThrow();
    await expect(h.machine.remove(join(h.cwd, 'd', 'key'))).rejects.toThrow();
    await expect(h.machine.rename(join(h.cwd, 'scope.yaml'), join(h.cwd, 'd', 'key'))).rejects.toThrow();
    expect(readFileSync(key, 'utf8')).toBe('mine');
    await h.machine.writeFile(join(h.cwd, 'deep', 'ok.txt'), 'ok');
    expect(await h.machine.readText(join(h.cwd, 'deep', 'ok.txt'))).toBe('ok');
  });

  test('the diff runs no program of the repository outside the sandbox', async () => {
    const h = await trapped('diff');
    await t.engine.diff(h.s.id);
    expect(existsSync(h.pwned)).toBe(false);
  });

  test('the fingerprint, worktrees and the project probe run none either, and still work', async () => {
    const h = await trapped('trees');
    expect(await codeFingerprint(h.machine, h.cwd)).toMatch(/^[0-9a-f]{40}:/);
    const repo = (await repoInfo(h.machine, h.cwd))!;
    expect(repo.root).toBe(h.cwd);
    const home = (await t.engine.machineHome(h.machine))!;
    const wt = await createWorktree(h.machine, { home, root: repo.root, base: repo.head, runId: `t${Date.now()}`, seq: 1 });
    await h.machine.writeFile(join(wt.path, 'new.txt'), 'x');
    expect((await finishWorktree(h.machine, wt, 'msg')).state).toBe('kept');
    expect((await identifyFolder(h.machine, h.cwd)).isGit).toBe(true);
    expect(existsSync(h.pwned)).toBe(false);
  });

  test('a checkpoint and its restore run none either, and still work', async () => {
    const h = await trapped('ckpt');
    const c = await takeCheckpoint(t.engine, h.s, h.machine);
    expect(c?.commit).toMatch(/^[0-9a-f]{40}/);
    await h.sh('echo changed > scope.yaml');
    await restoreCheckpoint(t.engine, h.s, h.machine, c!.id);
    expect(readFileSync(join(h.cwd, 'scope.yaml'), 'utf8')).toMatch(/^program: acme/);
    expect(existsSync(h.pwned)).toBe(false);
  });

  test('a new hunt or project in the home folder is refused at the start, and an ordinary session there is not', async () => {
    const start = (cwd: string, chat?: object) => t.engine.createSession({ cwd, ...(chat ? { chat } : {}) } as never, undefined, { byPerson: true });
    for (const cwd of ['~', homedir(), '/']) await expect(start(cwd, { security: true })).rejects.toThrow('A hunt needs a folder of its own');
    await expect(createSecurityProject(t.engine, 'owner', { name: 'home', device: 'local', cwd: '~' })).rejects.toThrow('A hunt needs a folder of its own');
    expect((await start(homedir())).cwd).toBe(homedir());
    expect((await start(join(base, 'fine'), { security: true })).cwd).toBe(join(base, 'fine'));
  });

  test('a hunt inside another repository is refused: new, switched on, moved there, through a link, or as a project', async () => {
    const start = (cwd: string, security: boolean) => t.engine.createSession({ cwd, ...(security ? { chat: { security: true } } : {}) } as never, undefined, { byPerson: true });
    const repo = join(base, 'app');
    mkdirSync(join(repo, 'sub'), { recursive: true });
    Bun.spawnSync(['git', 'init', '-q', repo]);
    symlinkSync(join(repo, 'sub'), join(base, 'link'));
    const why = `is inside the repository at ${repo}`;
    for (const cwd of [join(repo, 'sub'), join(repo, 'new', 'hunt'), join(base, 'link')]) await expect(start(cwd, true)).rejects.toThrow(why);
    await expect(createSecurityProject(t.engine, 'owner', { name: 'in', device: 'local', cwd: join(repo, 'sub') })).rejects.toThrow(why);
    const plain = await start(join(repo, 'sub'), false);
    expect(() => t.engine.updateSession(plain.id, { chat: { security: true } } as never)).toThrow(why);
    expect(t.engine.getSession(plain.id)?.chat?.security).toBeUndefined();
    // a repository may be a hunt itself, and an ordinary change to a hunt asks nothing
    const own = await start(repo, true);
    expect(() => t.engine.updateSession(own.id, { cwd: join(repo, 'sub') })).toThrow(why);
    expect(t.engine.updateSession(own.id, { title: 'renamed' }).title).toBe('renamed');
  });

  test('a hunt folder is not trusted, so its own settings start nothing', async () => {
    const h = await hunt('trust');
    t.engine.trust.set(h.cwd, true);
    await h.sh('true');
    expect(t.engine.trust.isTrusted(h.cwd)).toBe(false);
  });
});
