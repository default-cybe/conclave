import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { BashTool, isBlockingWait, wrapCmdCommand, wrapCommand } from '../../src/tools/bash';
import type { Machine } from '../../src/machine/types';
import { BashOutputTool } from '../../src/tools/bash-output';
import { KillShellTool } from '../../src/tools/kill-shell';
import { shellRegistry } from '../../src/tools/shells';
import { fakeHost, makeCtx, tempDir, text } from './helpers';

const { dir: rawDir, cleanup } = tempDir();
const dir = realpathSync(rawDir);
afterAll(async () => {
  await shellRegistry.disposeAll();
  cleanup();
});

describe('Bash', () => {
  test('returns combined output and exit code', async () => {
    const ctx = makeCtx({ cwd: dir });
    const ok = await BashTool.run({ command: 'echo out; echo err >&2' }, ctx);
    expect(ok.isError).toBeFalsy();
    expect(text(ok)).toBe('out\nerr');
    expect(ok.meta?.exitCode).toBe(0);

    const bad = await BashTool.run({ command: 'echo nope; exit 3' }, ctx);
    expect(bad.isError).toBe(true);
    expect(text(bad)).toContain('nope');
    expect(text(bad)).toContain('Exit code 3');
    expect(bad.meta?.exitCode).toBe(3);
  });

  test('tracks the working directory without leaking the marker', async () => {
    mkdirSync(join(dir, 'sub'), { recursive: true });
    const ctx = makeCtx({ cwd: dir });
    const out = await BashTool.run({ command: 'cd sub && pwd' }, ctx);
    expect(text(out)).toContain(join(dir, 'sub'));
    expect(text(out)).not.toContain('__CONCLAVE_CWD_');
    expect(out.meta?.cwd).toBe(join(dir, 'sub'));

    const same = await BashTool.run({ command: 'true' }, ctx);
    expect(same.meta?.cwd).toBeUndefined();
    expect(text(same)).toBe('(no output)');
  });

  test('streams progress', async () => {
    const ctx = makeCtx({ cwd: dir });
    await BashTool.run({ command: 'echo one; echo two' }, ctx);
    expect(ctx.progressLog.join('')).toContain('one');
  });

  test('a transfer sends its parsed state with the output: at start (a silent copy too), then as it moves', async () => {
    const seen: unknown[] = [];
    const ctx = { ...makeCtx({ cwd: dir }), transfers: true, progress: (_t: string, transfer?: unknown) => void (transfer && seen.push(transfer)) };
    const cp = await BashTool.run({ command: `printf 'x' > a.bin && cp a.bin b.bin` }, ctx);
    expect(cp.isError).toBeFalsy();
    expect(seen).toEqual([expect.objectContaining({ verb: 'Copying', label: 'a.bin', items: [], revision: 0 })]);
    seen.length = 0;
    // silent curl prints no meter: recognized, nothing measured
    const silent = await BashTool.run({ command: `head -c 3000 /dev/zero > src.bin && curl -s -o dst.bin file://${dir}/src.bin` }, ctx);
    expect(silent.isError).toBeFalsy();
    expect(seen).toEqual([expect.objectContaining({ verb: 'Downloading', label: 'dst.bin', items: [] })]);
    seen.length = 0;
    await BashTool.run({ command: 'echo 12/40 done' }, ctx);
    expect(seen).toEqual([]);
  });

  test("curl's captured meter replayed through the Bash stream in split chunks gives a measured row", async () => {
    const meter = readFileSync(join(import.meta.dir, 'fixtures/transfer/curl.txt'), 'utf8');
    const machine = {
      id: 'mac',
      lastInfo: { shell: '/bin/bash' },
      exec: async (_c: string, o: { onOutput?: (chunk: string, stream: string) => void }) => {
        for (let i = 0; i < meter.length; i += 37) o.onOutput?.(meter.slice(i, i + 37), 'stdout');
        return { exitCode: 0, stdout: meter, stderr: '', timedOut: false, aborted: false, durationMs: 1 };
      },
    } as unknown as Machine;
    const seen: { items: { done?: number; total?: number }[] }[] = [];
    const ctx = { ...makeCtx({ cwd: '/w', machine }), transfers: true, progress: (_t: string, transfer?: unknown) => void (transfer && seen.push(transfer as never)) };
    const out = await BashTool.run({ command: 'curl -L -o big2.bin https://h/x' }, ctx);
    expect(out.isError).toBeFalsy();
    expect(seen[seen.length - 1]!.items[0]).toMatchObject({ done: 7287 * 1024, total: expect.any(Number) });
  });

  test('no transfer parsing where nobody sees it (Classic, members): the gate is off', async () => {
    const seen: unknown[] = [];
    const ctx = { ...makeCtx({ cwd: dir }), progress: (_t: string, transfer?: unknown) => void (transfer && seen.push(transfer)) };
    await BashTool.run({ command: `printf 'x' > c.bin && cp c.bin d.bin` }, ctx);
    expect(seen).toEqual([]);
  });

  test('times out and kills the command', async () => {
    const ctx = makeCtx({ cwd: dir });
    const started = Date.now();
    const out = await BashTool.run({ command: 'echo start; sleep 30', timeout: 1000 }, ctx);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(out.isError).toBe(true);
    expect(text(out)).toContain('timed out');
    expect(text(out)).toContain('start');
  });

  test('truncates huge output middle-out and stores the full text', async () => {
    const host = fakeHost();
    const ctx = makeCtx({ cwd: dir, host });
    const out = await BashTool.run({ command: 'seq 1 20000' }, ctx);
    const t = text(out);
    expect(t.length).toBeLessThan(31_000);
    expect(t).toContain('characters truncated');
    expect(t.startsWith('1\n2\n')).toBe(true);
    expect(t).toContain('20000');
    const id = String(out.meta?.outputId);
    expect(host.outputs.get(id)?.split('\n').length).toBe(20000);
  });

  test('syntax errors are reported, not thrown', async () => {
    const out = await BashTool.run({ command: 'if then fi (' }, makeCtx({ cwd: dir }));
    expect(out.isError).toBe(true);
    expect(text(out).toLowerCase()).toContain('syntax');
  });

  test('a command that only waits goes to the background', async () => {
    for (const c of ['gh run watch 123', 'gh run watch 1 --exit-status', 'gh pr checks 5 --watch', 'watch -n5 ls', 'sleep 120', 'sleep 2m', ' sleep 1m 30s\n']) {
      expect(isBlockingWait(c)).toBe(true);
    }
    for (const c of [
      'sleep 5',
      'sleep 30',
      'gh pr checks 5',
      'echo watch me',
      'ls | grep sleep',
      'rg -n while src; rg -n sleep src',
      'until curl -sf localhost:3000; do sleep 1; done && bun run e2e',
      'while true; do sleep 5; done',
      'git commit -m "$(cat <<\'EOF\'\nfix race\nwatch the cwd\nEOF\n)"',
      'echo "sleep 60" >> notes.txt',
      'gh run watch 1 --exit-status && gh pr merge 5',
      'cd sub && sleep 120',
      'sleep 120; true',
    ]) {
      expect(isBlockingWait(c)).toBe(false);
    }
  });

  test('a moved wait tells the session when it ends, and keeps its timeout', async () => {
    const ended: string[] = [];
    const host = fakeHost({ shellEnded: (_id, t) => void ended.push(t) });
    const ctx = makeCtx({ cwd: dir, host, sessionId: 'sess_wait' });
    const out = await BashTool.run({ command: 'sleep 31', timeout: 1000 }, ctx);
    expect(out.meta?.background).toBe(true);
    expect(text(out)).toContain('moved to the background');
    expect(ended).toHaveLength(0);
    for (let i = 0; i < 50 && !ended.length; i++) await Bun.sleep(100);
    expect(ended).toHaveLength(1);
    expect(ended[0]).toContain(`${out.meta?.shellId}) ended`);
    expect(shellRegistry.get('sess_wait', String(out.meta?.shellId))?.running).toBe(false);
  });

  test('a wait in a subagent or headless run stays in the foreground', async () => {
    const sub = await BashTool.run({ command: 'sleep 31', timeout: 1000 }, makeCtx({ cwd: dir, depth: 1 }));
    expect(sub.meta?.background).toBeFalsy();
    expect(text(sub)).toContain('timed out');
    for (const tags of [['workflow'], ['cli-run'], ['routine']]) {
      const ctx = makeCtx({ cwd: dir });
      ctx.session = { ...ctx.session, tags };
      const out = await BashTool.run({ command: 'sleep 31', timeout: 1000 }, ctx);
      expect(out.meta?.background).toBeFalsy();
      expect(text(out)).toContain('timed out');
    }
  });

  test('a killed moved wait stays quiet', async () => {
    const ended: string[] = [];
    const ctx = makeCtx({ cwd: dir, host: fakeHost({ shellEnded: (_id, t) => void ended.push(t) }), sessionId: 'sess_wait2' });
    const out = await BashTool.run({ command: 'sleep 31' }, ctx);
    await shellRegistry.kill('sess_wait2', String(out.meta?.shellId));
    await Bun.sleep(50);
    expect(ended).toHaveLength(0);
  });

  test('background shell with BashOutput and KillShell', async () => {
    const ctx = makeCtx({ cwd: dir, sessionId: 'sess_bg' });
    const started = await BashTool.run({ command: 'echo ready; sleep 30', run_in_background: true }, ctx);
    const id = String(started.meta?.shellId);
    expect(id).toMatch(/^bash_\d+$/);

    let saw = '';
    for (let i = 0; i < 40 && !saw.includes('ready'); i++) {
      await Bun.sleep(50);
      saw += text(await BashOutputTool.run({ bash_id: id }, ctx));
    }
    expect(saw).toContain('ready');
    expect(saw).toContain('<status>running</status>');

    // nothing new on the next read
    const again = text(await BashOutputTool.run({ bash_id: id }, ctx));
    expect(again).toContain('(no new output)');

    const killed = await KillShellTool.run({ shell_id: id }, ctx);
    expect(text(killed)).toContain('Killed');
    const after = text(await BashOutputTool.run({ bash_id: id }, ctx));
    expect(after).toContain('<status>killed</status>');

    const unknown = await BashOutputTool.run({ bash_id: 'bash_999' }, ctx);
    expect(unknown.isError).toBe(true);
  });

  test('background shell completion and filter', async () => {
    const ctx = makeCtx({ cwd: dir, sessionId: 'sess_bg2' });
    const started = await BashTool.run({ command: 'echo keep-1; echo drop; echo keep-2', run_in_background: true }, ctx);
    const id = String(started.meta?.shellId);
    await shellRegistry.get('sess_bg2', id)!.done;
    const out = text(await BashOutputTool.run({ bash_id: id, filter: '^keep' }, ctx));
    expect(out).toContain('<status>completed</status>');
    expect(out).toContain('<exit_code>0</exit_code>');
    expect(out).toContain('keep-1');
    expect(out).toContain('keep-2');
    expect(out).not.toContain('drop');
    // other sessions cannot see it
    const other = await BashOutputTool.run({ bash_id: id }, makeCtx({ cwd: dir, sessionId: 'sess_other' }));
    expect(other.isError).toBe(true);
  });

  test('a cmd.exe device gets the cmd wrapper; the cwd marker and exit code come back', async () => {
    const sent: Array<{ command: string; env?: Record<string, string> }> = [];
    let script = '';
    let removed = '';
    const machine = {
      id: 'win',
      lastInfo: { shell: 'C:\\WINDOWS\\system32\\cmd.exe' },
      writeFile: async (_path: string, data: string) => { script = data; },
      remove: async (path: string) => { removed = path; },
      exec: async (command: string, opts: { env?: Record<string, string> }) => {
        sent.push({ command, env: opts.env });
        if (command === 'chcp 65001 >nul & set TEMP') return { exitCode: 0, stdout: 'TEMP=C:\\Temp\r\n', stderr: '' };
        const marker = /(__CONCLAVE_CWD_\w+__)/.exec(command)![1];
        return { exitCode: 2, stdout: 'File Not Found\r\n', stderr: `nope\r\n${marker}D:\\proj\\sub \r\n`, timedOut: false, aborted: false, durationMs: 5 };
      },
    } as unknown as Machine;
    const out = await BashTool.run({ command: 'cd sub\ndir x' }, makeCtx({ cwd: 'D:\\proj', machine }));
    const { command, env } = sent[1]!;
    expect(script).toBe(wrapCmdCommand('cd sub\ndir x'));
    expect(command).toMatch(/^chcp 65001 >nul & call "%__CONCLAVE_SCRIPT%" & call set __conclave_exit=%\^errorlevel%& >&2 <nul set \/p "=__CONCLAVE_CWD_\w+__" & >&2 cd & call exit \/b %\^__conclave_exit%$/);
    expect(env?.__CONCLAVE_CMD).toBe('cd sub\ndir x');
    expect(removed).toBe(env!.__CONCLAVE_SCRIPT!);
    expect(out.isError).toBe(true);
    expect(out.meta?.exitCode).toBe(2);
    expect(out.meta?.cwd).toBe('D:\\proj\\sub');
    expect(text(out)).not.toContain('__CONCLAVE_CWD_');
    expect(text(out)).toContain('File Not Found');
    expect(text(out)).toContain('nope');
  });

  test('cmd temporary scripts are removed on write or execution failure', async () => {
    for (const stage of ['write', 'exec']) {
      let removed = '';
      let scriptPath = '';
      const machine = {
        id: 'win',
        lastInfo: { shell: 'cmd.exe' },
        writeFile: async (path: string) => {
          scriptPath = path;
          if (stage === 'write') throw new Error('write failed');
        },
        remove: async (path: string) => { removed = path; },
        exec: async (command: string) => {
          if (command.includes('set TEMP')) return { exitCode: 0, stdout: 'TEMP=C:\\Temp & More\r\nTEMP_OTHER=ignored\r\n' };
          throw new Error('exec failed');
        },
      } as unknown as Machine;
      const out = await BashTool.run({ command: 'echo hi' }, makeCtx({ cwd: 'D:\\proj', machine }));
      expect(out.isError).toBe(true);
      expect(text(out)).toContain(`${stage} failed`);
      expect(removed).toBe(scriptPath);
      expect(removed).toStartWith('C:\\Temp & More\\');
    }
  });

  test('the cmd batch wrapper preserves lines and does not nest user parentheses', () => {
    const command = 'rem setup\n:: note\nif exist a (\n  echo 100%% (a)\n) else (\n  echo b\n)';
    expect(wrapCmdCommand(command)).toBe(`@echo off\r\nchcp 65001 >nul\r\n${command.replace(/\n/g, '\r\n')}\r\n`);
  });

  test('a bash device still gets the POSIX wrapper', async () => {
    const sent: string[] = [];
    const machine = {
      id: 'mac',
      lastInfo: { shell: '/bin/zsh' },
      exec: async (command: string) => {
        sent.push(command);
        return { exitCode: 0, stdout: 'hi\n', stderr: '', timedOut: false, aborted: false, durationMs: 1 };
      },
    } as unknown as Machine;
    await BashTool.run({ command: 'echo hi' }, makeCtx({ cwd: '/w', machine }));
    const marker = /(__CONCLAVE_CWD_\w+__)/.exec(sent[0]!)![1]!;
    expect(sent[0]).toBe(wrapCommand(marker));
  });

  test('readOnly and rule hooks', () => {
    const ro = BashTool.readOnly as (i: any) => boolean;
    expect(ro({ command: 'ls -la' })).toBe(true);
    expect(ro({ command: 'ls -la', run_in_background: true })).toBe(false);
    expect(ro({ command: 'rm -rf x' })).toBe(false);
    expect(BashTool.ruleContent!({ command: ' npm test ' }, { cwd: dir } as any)).toBe('npm test');
    expect(BashTool.suggestRule!({ command: 'npm test -- --watch' })).toBe('Bash(npm test:*)');
  });
});
