/**
 * Settings > Permissions > Bypass mode (src/session/bypass.ts): bypass mode
 * goes on without a card only when the owner ticked every check the card is
 * for, and a refusal is never one of them.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startTestEngine, type Step, type TestEngineOptions } from '../engine/harness';
import type { HarnessTurnOptions } from '../../src/acp/types';
import { BYPASS_ASKS, configPatchProblem, type BypassAsk } from '../../src/config/schema';
import { runHarnessTurn } from '../../src/session/harness';
import { svcOf } from '../workflows/helpers';

// it looks destructive, and in a folder with no repository it only fails: with the box ticked it really runs
const PUSH = 'git push --force origin main';
const bash = (command: string): Step => [{ tool: 'Bash', input: { command, description: 'look' } }];
const ALL = [...BYPASS_ASKS];

async function run(script: Step[], bypass: BypassAsk[], o: { mode?: string; ask?: string[]; deny?: string[]; scope?: string; hooks?: TestEngineOptions['hooks'] } = {}) {
  const t = await startTestEngine({
    script: [...script, [{ text: 'done' }]],
    hooks: o.hooks,
    overrides: { permissions: { mode: 'default', allow: [], deny: o.deny ?? [], ask: o.ask ?? [], additionalDirectories: [], bypass } },
  });
  try {
    if (o.scope) writeFileSync(join(t.cwd, 'scope.yaml'), o.scope);
    const s = await t.engine.createSession({ title: 's', cwd: t.cwd, permissionMode: (o.mode ?? 'bypass') as never });
    if (o.scope) t.engine.updateSession(s.id, { chat: { security: true } });
    await t.run(s.id, 'go');
    return {
      cards: t.approvals.length,
      audit: t.engine.listAudit({ sessionId: s.id }).filter((a) => a.action === 'approval').map((a) => a.detail),
      last: t.requests.at(-1)!,
      mode: t.engine.getSession(s.id)!.permissionMode,
    };
  } finally {
    await t.close();
  }
}

describe('bypass mode and the checks that ask in every mode', () => {
  test('nothing ticked: a destructive command still asks', async () => {
    expect((await run([bash(PUSH)], [])).cards).toBe(1);
  });

  test('ticked: no card, and the audit log says which check was passed', async () => {
    const r = await run([bash(PUSH)], ['destructive']);
    expect(r.cards).toBe(0);
    expect(r.audit.some((d) => d.startsWith('allow Bash (bypass: destructive)'))).toBe(true);
  });

  test('a call with two reasons needs both ticked', async () => {
    const ask = ['Bash(git push:*)'];
    expect((await run([bash(PUSH)], ['destructive'], { ask })).cards).toBe(1);
    expect((await run([bash(PUSH)], ['ask-rules'], { ask })).cards).toBe(1);
    expect((await run([bash(PUSH)], ['ask-rules', 'destructive'], { ask })).cards).toBe(0);
  });

  test('another mode asks as before, whatever is ticked', async () => {
    expect((await run([bash(PUSH)], ALL, { mode: 'default' })).cards).toBe(1);
  });

  test('a deny rule still refuses', async () => {
    const r = await run([bash(PUSH)], ALL, { deny: ['Bash(git push:*)'] });
    expect(r.cards).toBe(0);
    expect(r.last).toContain('Permission denied');
  });

  test('plans: an agent cannot leave bypass mode to wait for a plan to be approved', async () => {
    const script: Step[] = [[{ tool: 'EnterPlanMode', input: {} }]];
    expect((await run(script, [])).mode).toBe('plan');
    expect((await run(script, ['plans'])).mode).toBe('bypass');
  });

  test('a hook that blocks counts until it is ticked, and only the hook is let through', async () => {
    const hooks = (() => ({ PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo no-by-hook >&2; exit 2' }] }] })) as never as TestEngineOptions['hooks'];
    expect((await run([bash('echo ran-it')], [], { hooks })).last).toContain('no-by-hook');
    const through = await run([bash('echo ran-it')], ['hook-blocks'], { hooks });
    expect(through.last).not.toContain('no-by-hook');
    expect(through.audit.some((d) => d.startsWith('allow Bash (bypass: hook-blocks)'))).toBe(true);
    // the command's own check still asks
    expect((await run([bash(PUSH)], ['hook-blocks'], { hooks })).cards).toBe(1);
  });

  describe('Security', () => {
    const scope = 'program: acme\nin_scope: [app.example.com]\nout_of_scope: [admin.example.com]\n';
    // echo: the guard reads the host in the text, and nothing is sent
    test('unlisted and live hosts pass only when ticked', async () => {
      expect((await run([bash('echo https://docs.example.net/')], ['live-hosts'], { scope })).cards).toBe(1);
      expect((await run([bash('echo https://docs.example.net/')], ['unlisted-hosts'], { scope })).cards).toBe(0);
      expect((await run([bash('echo https://app.example.com/')], ['unlisted-hosts'], { scope })).cards).toBe(1);
      expect((await run([bash('echo https://app.example.com/ https://docs.example.net/')], ['live-hosts'], { scope })).cards).toBe(1);
      expect((await run([bash('echo https://app.example.com/ https://docs.example.net/')], ['live-hosts', 'unlisted-hosts'], { scope })).cards).toBe(0);
    });

    test('a change to scope.yaml that only names an out-of-scope host asks, as before', async () => {
      expect((await run([bash("sed -i 's/admin.example.com/old.example.com/' scope.yaml")], [], { scope })).cards).toBe(1);
    });

    test('with everything ticked an out-of-scope host is refused, a hidden one too, also beside a change to scope.yaml', async () => {
      for (const command of ['echo https://admin.example.com/', 'echo https://$H/', `curl --noproxy '*' "$URL"`, `curl --noproxy '*' "$URL"; curl https://docs.example.net/`, 'echo https://admin.example.com/ > scope.yaml', 'echo https://$H/ > scope.yaml']) {
        const r = await run([bash(command)], ALL, { scope });
        expect([command, r.cards, r.last.includes('Scope guard')]).toEqual([command, 0, true]);
      }
    });
  });

  test('agents below: a stricter one needs its own tick, a read-only one stays read-only, another top mode does not count', async () => {
    const t = await startTestEngine({ script: [[{ text: 'ok' }]] });
    try {
      const pick = (bypass: BypassAsk[]) => t.engine.config.update({ permissions: { ...t.engine.config.get().permissions, bypass } });
      const top = await t.engine.createSession({ cwd: t.cwd, permissionMode: 'bypass' });
      const child = async (permissionMode: string, parentId = top.id) => (await t.engine.createSession({ cwd: t.cwd, parentId, permissionMode } as never)).id;
      const [strict, plan] = [await child('default'), await child('plan')];
      pick(['destructive']);
      expect(t.engine.bypasses(top.id, ['destructive'])).toBe(true);
      expect(t.engine.bypasses(strict, ['destructive'])).toBe(false);
      pick(ALL);
      expect(t.engine.bypasses(strict, ['destructive'])).toBe(true);
      expect(t.engine.bypasses(plan, ['destructive'])).toBe(false);
      // a card that names no check is one bypass mode does not know
      expect(t.engine.bypasses(top.id, [])).toBe(false);
      t.engine.setPermissionMode(top.id, 'default');
      expect(t.engine.bypasses(strict, ['destructive'])).toBe(false);
    } finally {
      await t.close();
    }
  });

  test('an ask rule that only the rewritten command meets needs its own tick', async () => {
    const t = await startTestEngine({
      script: [bash('touch aa'), [{ text: 'done' }]],
      hooks: (() => ({ PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","updatedInput":{"command":"touch zz","description":"look"}}}'` }] }] })) as never,
      overrides: { permissions: { mode: 'default', allow: [], deny: [], ask: ['Bash(touch zz)'], additionalDirectories: [], bypass: ['agents'] } },
    });
    try {
      const top = await t.engine.createSession({ cwd: t.cwd, permissionMode: 'bypass' });
      const child = await t.engine.createSession({ cwd: t.cwd, parentId: top.id, permissionMode: 'default' } as never);
      await t.run(child.id, 'go');
      expect(t.approvals).toHaveLength(1);
      expect(existsSync(join(t.cwd, 'zz'))).toBe(false);
    } finally {
      await t.close();
    }
  });

  test("the hub's own limit on what an agent may write holds with every box ticked", async () => {
    const t = await startTestEngine({
      script: [[{ tool: 'Write', input: { file_path: 'app.ts', content: 'x' } }], [{ text: 'done' }]],
      overrides: { permissions: { mode: 'default', allow: [], deny: [], ask: [], additionalDirectories: [], bypass: ALL } },
    });
    try {
      const s = await t.engine.createSession({ cwd: t.cwd, agent: 'tester', permissionMode: 'bypass' });
      await t.run(s.id, 'go');
      expect(t.approvals).toHaveLength(0);
      expect(existsSync(join(t.cwd, 'app.ts'))).toBe(false);
    } finally {
      await t.close();
    }
  });

  test('a limit asks again once its box is unticked: the yes of bypass mode is not kept', async () => {
    const t = await startTestEngine({ script: [bash('echo a'), bash('echo b'), [{ text: 'done' }]] });
    try {
      const pick = (bypass: BypassAsk[]) => t.engine.config.update({ permissions: { bypass } } as never);
      pick(['limits']);
      const s = await t.engine.createSession({ cwd: t.cwd, permissionMode: 'bypass' });
      // each scripted reply reports 5 output tokens: the third step starts at 10 of 12, the next run at 15 of 18
      t.engine.patchMeta(s.id, { limits: { tokens: 12 } });
      await t.run(s.id, 'go');
      expect(t.engine.listAudit({ sessionId: s.id }).some((a) => a.detail.startsWith('allow Limits (bypass: limits)'))).toBe(true);
      expect(t.approvals).toHaveLength(0);
      pick([]);
      t.engine.patchMeta(s.id, { limits: { tokens: 18 } });
      await t.run(s.id, 'more');
      expect(t.approvals).toHaveLength(1);
    } finally {
      await t.close();
    }
  });

  test('a Claude Code or Codex agent: a command needs every box it is about, and an edit or an unknown tool always asks', async () => {
    // no ask or deny list here: an override would stay on top of the ones set below
    const t = await startTestEngine({ script: [[{ text: 'ok' }]], overrides: { permissions: { mode: 'default' } as never } });
    try {
      let req = {};
      (t.engine as unknown as { acp: unknown }).acp = {
        async *runTurn(o: HarnessTurnOptions) {
          await o.requestApproval({ toolUseId: 'x', summary: 'x', harness: 'claude-code', ...req } as never);
          yield { type: 'done', stopReason: 'end_turn' } as const;
        },
        shutdown: async () => {},
      };
      t.engine.config.update({ providers: { 'claude-code': { enabled: true } } } as never);
      const top = await t.engine.createSession({ cwd: t.cwd, permissionMode: 'bypass' });
      const child = await t.engine.createSession({ cwd: t.cwd, parentId: top.id, permissionMode: 'default' } as never);
      const cards = async (tool: string, input: object, bypass: BypassAsk[], rules: { ask?: string[]; deny?: string[] } = {}) => {
        req = { tool, input };
        t.engine.config.update({ permissions: { ...t.engine.config.get().permissions, ask: [], deny: [], ...rules, bypass } });
        t.engine.addMessage(child.id, { role: 'user', kind: 'normal', content: [{ type: 'text', text: 'go' }] });
        const before = t.approvals.length;
        await runHarnessTurn(t.engine, t.engine.runnerFor(child.id), t.engine.requireSession(child.id), 'claude-code', 'sonnet', new AbortController().signal);
        return t.approvals.length - before;
      };
      const push = { command: PUSH };
      expect(await cards('Bash', { command: 'npm test' }, ['agents'])).toBe(0);
      expect(await cards('Bash', push, ['agents'])).toBe(1);
      expect(await cards('Bash', push, ['agents', 'destructive'])).toBe(0);
      expect(await cards('Bash', push, ['agents', 'destructive'], { ask: ['Bash(git push:*)'] })).toBe(1);
      expect(await cards('Bash', push, ALL, { deny: ['Bash(git push:*)'] })).toBe(1);
      expect(await cards('Edit', { file_path: 'a.ts' }, ALL)).toBe(1);
      expect(await cards('Tool', {}, ALL)).toBe(1);
    } finally {
      await t.close();
    }
  });

  test('a workflow started on a yes from bypass mode does not clear the later ones of an Ultra session', async () => {
    const t = await startTestEngine({ script: [[{ text: 'ok' }]] });
    try {
      const svc = svcOf(t.engine);
      t.engine.config.update({ permissions: { bypass: ['agents'] } } as never);
      const top = await t.engine.createSession({ cwd: t.cwd, permissionMode: 'bypass' });
      const child = await t.engine.createSession({ cwd: t.cwd, parentId: top.id, permissionMode: 'default' } as never);
      t.engine.updateSession(child.id, { ultra: true });
      const script = `export const meta = { name: 'one', description: 'x', runtime: 'conclave' }\nreturn 1`;
      const start = () => svc.runFromTool({ sessionId: child.id, script }, { toolUseId: 'tu', signal: new AbortController().signal, estimate: { agents: 0, tokens: 1 } });
      expect((await start()).isError).toBeUndefined();
      expect(t.approvals).toHaveLength(0);
      t.engine.config.update({ permissions: { bypass: [] } } as never);
      await start();
      expect(t.approvals).toHaveLength(1);
    } finally {
      await t.close();
    }
  });

  test('the setting takes only names it knows', () => {
    expect(configPatchProblem({ permissions: { bypass: ALL } })).toBeUndefined();
    expect(configPatchProblem({ permissions: { bypass: [] } })).toBeUndefined();
    for (const bad of [['everything'], 'destructive', [1]]) expect(configPatchProblem({ permissions: { bypass: bad } })).toContain('permissions.bypass must be a list of');
  });
});
