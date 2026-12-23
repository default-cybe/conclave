/**
 * A hunt's shell sandbox (security/sandbox.ts, session/egress.ts). Local
 * listeners only: 192.0.2.1 is a documentation address nothing answers on,
 * and the gateway's dial is pointed at a local server.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';
import type { AgentDef } from '../../src/extensions/types';
import { LocalMachine } from '../../src/machine/local';
import type { ExecOptions } from '../../src/machine/types';
import { EgressGateway } from '../../src/security/gateway';
import { addGrant, countUse, grantsOf } from '../../src/security/grants';
import { parseScope, type ScopeState } from '../../src/security/scope';
import { HuntSandbox, bwrapPath } from '../../src/security/sandbox';
import { endHunt, huntShell, stopEgress, type EgressHost } from '../../src/session/egress';
import { BashTool } from '../../src/tools/bash';
import { shellRegistry } from '../../src/tools/shells';
import type { Session } from '../../src/types';
import { fakeHost, makeCtx } from '../tools/helpers';

const machine = new LocalMachine();

function memKv() {
  const m = new Map<string, unknown>();
  return { get: <T>(k: string, f: T) => (m.has(k) ? (structuredClone(m.get(k)) as T) : f), set: (k: string, v: unknown) => void m.set(k, structuredClone(v)) };
}

// not under /tmp: the sandbox has its own, which would hide these files whatever the rules say
const newBase = () => mkdtempSync(join(resolve(import.meta.dir, '../../../..'), '.sbx-'));

/** A hub with one hunt per id, each in its own folder. */
function hub(base: string, ids: string[], device = 'local') {
  const home = join(base, 'hub');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'secrets.json'), 'TOP-SECRET');
  const sessions = new Map<string, Session>();
  for (const id of ids) {
    const cwd = join(base, id);
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, 'scope.yaml'), 'program: acme\nin_scope: ["app.acme.com"]\nlab: ["sec-lab-acme"]\n');
    sessions.set(id, { id, agent: 'sec-lead', cwd, device } as unknown as Session);
  }
  const host: EgressHost = {
    getSession: (id) => sessions.get(id),
    agentFor: () => ({ name: 'sec-lead', description: '', prompt: '', recipes: ['scope-guard'] }) as AgentDef,
    machineFor: () => machine,
    isMemberSession: () => false,
    repos: { kv: memKv() },
    config: { paths: { home } },
  };
  const run = async (id: string, command: string, opts: Partial<ExecOptions> = {}) => {
    const sh = (await huntShell(host, sessions.get(id)!))!;
    return machine.exec(command, { cwd: join(base, id), timeoutMs: 20_000, env: sh.env, wrap: sh.wrap, ...opts });
  };
  const bash = (id: string, input: { command: string; run_in_background?: boolean; timeout?: number }) =>
    BashTool.run(input, makeCtx({ cwd: join(base, id), machine, sessionId: id, host: fakeHost({ huntShell: () => huntShell(host, sessions.get(id)!) }) }));
  return { home, host, sessions, run, bash };
}

/** Wait until a command in the hunt succeeds. */
async function until(run: () => Promise<{ exitCode: number | null; stdout: string }>) {
  for (let i = 0; i < 50; i++) {
    const r = await run();
    if (r.exitCode === 0) return r;
    await Bun.sleep(100);
  }
  throw new Error('never succeeded');
}

describe.skipIf(!bwrapPath())('the hunt sandbox', () => {
  let base: string;
  let h: ReturnType<typeof hub>;
  let lab: Server;
  let labPort = 0;
  beforeAll(async () => {
    base = newBase();
    h = hub(base, ['a', 'b']);
    lab = createServer((_q, res) => res.end('hub lab'));
    await new Promise<void>((r) => lab.listen(0, '127.0.0.1', () => r()));
    labPort = (lab.address() as { port: number }).port;
  });
  afterAll(async () => {
    await stopEgress(h.host);
    lab.close();
    rmSync(base, { recursive: true, force: true });
  });

  test('there is no way out around the gateway: curl --noproxy, a raw socket, the hub loopback', async () => {
    const curl = await h.run('a', 'curl -sS -m 5 --noproxy "*" http://192.0.2.1/');
    expect(curl.exitCode).toBe(7);
    const raw = await h.run('a', `python3 -c 'import socket; socket.create_connection(("192.0.2.1", 80), 5)'`);
    expect(raw.exitCode).toBe(1);
    expect(raw.stderr).toMatch(/Network is unreachable/);
    expect((await h.run('a', `curl -sS -m 5 --noproxy "*" http://127.0.0.1:${labPort}/`)).exitCode).toBe(7);
  });

  test('through the proxy an ungranted host gets 403, and a lab on the hub loopback answers', async () => {
    const live = await h.run('a', 'curl -s -m 10 -w "%{http_code}" http://app.acme.com/');
    expect(live.stdout).toMatch(/no approval grant[\s\S]*403$/);
    expect((await h.run('a', `curl -s -m 10 http://127.0.0.1:${labPort}/`)).stdout).toBe('hub lab');
    expect((await h.run('a', `curl -s -m 10 -p http://127.0.0.1:${labPort}/`)).stdout).toBe('hub lab');
  });

  test('the hub secrets and home are hidden, and only the hunt folder is writable', async () => {
    for (const p of [join(h.home, 'secrets.json'), join(process.env.HOME ?? '/root', '.ssh')]) {
      // machine.exec refuses the secrets path by name, so the shell builds it
      const r = await h.run('a', `ls "$(printf %s ${p.slice(0, -4)})"${p.slice(-4)}`);
      expect(r.exitCode, p).not.toBe(0);
      expect(r.stderr, p).toMatch(/No such file/);
    }
    expect((await h.run('a', `echo x > ${join(base, 'out.txt')}`)).stderr).toMatch(/Read-only file system/);
    expect((await h.run('a', `echo x > ${join(base, 'b', 'out.txt')}`)).stderr).toMatch(/Read-only file system/);
    expect((await h.run('a', 'echo mine > in.txt')).exitCode).toBe(0);
    expect(readFileSync(join(base, 'a', 'in.txt'), 'utf8')).toBe('mine\n');
  });

  test('a server one command starts answers the next one, directly and through the proxy; /tmp persists; another hunt sees none of it', async () => {
    writeFileSync(join(base, 'a', 'page.txt'), 'from a');
    const started = await h.bash('a', { command: 'python3 -m http.server 18080 --bind 127.0.0.1', run_in_background: true });
    expect(started.isError).toBeFalsy();
    expect((await until(() => h.run('a', 'curl -sf -m 5 --noproxy "*" http://127.0.0.1:18080/page.txt'))).stdout).toBe('from a');
    expect((await h.run('a', 'curl -sf -m 5 http://localhost:18080/page.txt')).stdout).toBe('from a');
    await h.run('a', 'echo kept > /tmp/kept.txt');
    expect((await h.run('a', 'cat /tmp/kept.txt')).stdout).toBe('kept\n');

    expect((await h.run('b', 'curl -s -m 5 --noproxy "*" http://127.0.0.1:18080/page.txt')).exitCode).toBe(7);
    expect((await h.run('b', 'curl -s -o /dev/null -w "%{http_code}" -m 5 http://127.0.0.1:18080/page.txt')).stdout).toBe('502');
    expect((await h.run('b', 'ls /tmp/kept.txt')).exitCode).not.toBe(0);
    expect(existsSync(join(h.home, 'sandbox', 'a', 'gw', 'gw.sock'))).toBe(true);
    expect((await h.run('b', `ls ${join(h.home, 'sandbox', 'a', 'gw', 'gw.sock')}`)).exitCode).not.toBe(0);
    expect((await h.run('b', 'ps ax')).stdout).not.toContain('18080');

    await shellRegistry.disposeSession('a');
    expect((await h.run('a', 'curl -s -m 5 --noproxy "*" http://127.0.0.1:18080/page.txt')).exitCode).toBe(7);
  });

  test('exit code, stdin, streaming, the followed folder and a missing folder work as outside', async () => {
    expect((await h.run('a', 'exit 7')).exitCode).toBe(7);
    expect((await h.run('a', 'cat', { stdin: 'typed' })).stdout).toBe('typed');
    const seen: string[] = [];
    await h.run('a', 'echo one; sleep 0.4; echo two', { onOutput: (c) => void seen.push(c) });
    expect(seen).toEqual(['one\n', 'two\n']);
    expect((await h.bash('a', { command: 'mkdir -p sub && cd sub' })).meta?.cwd).toBe(join(base, 'a', 'sub'));
    expect((await h.run('a', 'true', { cwd: join(base, 'a', 'nope') })).stderr).toMatch(/Working directory does not exist: /);
  });

  test('a timeout and an abort kill the command and its children; a trap still gets its grace', async () => {
    const out = await h.run('a', '(sleep 313 & sleep 313); echo no', { timeoutMs: 1_000 });
    expect(out.timedOut).toBe(true);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 700);
    expect((await h.run('a', "trap 'echo bye > trap.txt; exit 0' TERM; sleep 314 & wait", { signal: ac.signal })).aborted).toBe(true);
    expect(readFileSync(join(base, 'a', 'trap.txt'), 'utf8')).toBe('bye\n');
    await Bun.sleep(200);
    expect((await h.run('a', 'ps ax -o args')).stdout).not.toMatch(/^sleep 31[34]/m);
  });

  test('a deleted session takes its sandbox, socket and /tmp along; what a crashed hub left does not block the next start', async () => {
    const dir = join(h.home, 'sandbox', 'b');
    await h.run('b', 'true');
    expect(existsSync(dir)).toBe(true);
    const b = h.sessions.get('b')!;
    h.sessions.delete('b');
    await endHunt(h.host, 'b');
    expect(existsSync(dir)).toBe(false);
    h.sessions.set('b', b);
    mkdirSync(join(dir, 'gw'), { recursive: true });
    writeFileSync(join(dir, 'gw', 'gw.sock'), '');
    expect((await h.run('b', 'echo up')).stdout).toBe('up\n');
  });

  test('a sandbox that cannot start fails the command', async () => {
    const f = hub(join(base, 'bad'), ['x']);
    // the hunt folder holds the hub's home
    f.sessions.get('x')!.cwd = join(base, 'bad');
    const r = await f.bash('x', { command: 'echo ran > ran.txt' });
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/did not start, so the command was not run: the hunt folder .* holds /);
    expect(existsSync(join(base, 'bad', 'x', 'ran.txt'))).toBe(false);
    await stopEgress(f.host);
  });
});

test.skipIf(!bwrapPath())('a granted host passes and is counted; home logins are hidden while home tools run', async () => {
  const base = newBase();
  const home = join(base, 'home');
  const cwd = join(home, 'hunts', 'acme');
  for (const d of ['hunts/acme', '.ssh', '.aws', '.config/gh', '.gnupg', '.mozilla', '.local/bin', '.local/share/keyrings', 'pw-secrets']) mkdirSync(join(home, d), { recursive: true });
  for (const f of ['.ssh/id', '.aws/credentials', '.config/gh/hosts.yml', '.gnupg/k', '.mozilla/cookies', '.local/share/keyrings/k', '.netrc', 'pw-secrets/k']) writeFileSync(join(home, f), 'LOGIN');
  writeFileSync(join(home, '.local/bin/mytool'), '#!/bin/sh\necho tool ran\n', { mode: 0o755 });

  const up = createServer((_q, res) => res.end('live answer'));
  await new Promise<void>((r) => up.listen(0, '127.0.0.1', () => r()));
  const kv = memKv();
  const scope = parseScope('program: acme\nin_scope: ["app.acme.com"]\n');
  const ok: ScopeState = { kind: 'ok', scopes: [scope], files: [] };
  addGrant(kv, 'hunt', { hosts: ['app.acme.com'], accounts: [], requestBudget: 50, used: 0, rateRps: 50 }, Date.now(), 'g1');
  const gw = new EgressGateway({ scope: async () => ok, grants: () => grantsOf(kv, 'hunt'), count: (id) => void countUse(kv, 'hunt', id), log: () => {}, dial: () => connect({ host: '127.0.0.1', port: (up.address() as { port: number }).port }) });
  await gw.start();
  const box = await HuntSandbox.start({ bwrap: bwrapPath()!, dir: join(base, 'box'), cwd, hide: [], home, listen: (s) => gw.listen(s) });
  const proxy = box.proxyUrl(gw.url);
  const run = (command: string) => machine.exec(command, { cwd, timeoutMs: 20_000, env: { HTTP_PROXY: proxy, http_proxy: proxy }, wrap: box.wrap });
  try {
    expect((await run('curl -s -m 10 http://app.acme.com/')).stdout).toBe('live answer');
    // plain HTTP inside a tunnel: the CONNECT path of the forwarder and the gateway
    expect((await run('curl -s -m 10 -p http://app.acme.com/')).stdout).toBe('live answer');
    expect(grantsOf(kv, 'hunt')[0].used).toBe(2);
    expect((await run(`ls ${home}/hunts`)).stdout).toBe('acme\n');
    expect((await run(`grep -r LOGIN ${home}`)).stdout).toBe('');
    expect((await run(`${home}/.local/bin/mytool`)).stdout).toBe('tool ran\n');
    expect((await run(`echo x > ${home}/.bashrc`)).exitCode).not.toBe(0);
  } finally {
    await box.stop();
    gw.stop();
    up.close();
    rmSync(base, { recursive: true, force: true });
  }
}, 30_000);

test('without a sandbox the shell says so once per hunt', async () => {
  const base = newBase();
  const h = hub(base, ['p'], 'laptop');
  try {
    const first = await huntShell(h.host, h.sessions.get('p')!);
    expect(first?.wrap).toBeUndefined();
    expect(first?.note).toMatch(/no network sandbox, because it runs on a paired device/);
    expect((await huntShell(h.host, h.sessions.get('p')!))?.note).toBeUndefined();
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
