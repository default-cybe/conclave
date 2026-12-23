/**
 * Settings > Permissions > Bypass mode (src/session/bypass.ts): bypass mode
 * goes on without a card only when the owner ticked every check the card is
 * for, and a refusal is never one of them.
 */
import { describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startTestEngine, type Step, type TestEngineOptions } from '../engine/harness';
import { BYPASS_ASKS, configPatchProblem, type BypassAsk } from '../../src/config/schema';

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

    test('with everything ticked an out-of-scope host is refused, a hidden one too, also beside a change to scope.yaml', async () => {
      for (const command of ['echo https://admin.example.com/', 'echo https://$H/', 'echo https://admin.example.com/ > scope.yaml', 'echo https://$H/ > scope.yaml']) {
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

  test('the setting takes only names it knows', () => {
    expect(configPatchProblem({ permissions: { bypass: ALL } })).toBeUndefined();
    expect(configPatchProblem({ permissions: { bypass: [] } })).toBeUndefined();
    for (const bad of [['everything'], 'destructive', [1]]) expect(configPatchProblem({ permissions: { bypass: bad } })).toContain('permissions.bypass must be a list of');
  });
});
