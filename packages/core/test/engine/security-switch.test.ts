import { describe, expect, test } from 'bun:test';
import { startTestEngine } from './harness';
import { noHarnesses, runScript } from '../workflows/helpers';
import { subagentModel } from '../../src/extensions/agent-model';
import { roleDef, roleModels, rolesProblem } from '../../src/security/roles';
import { guardAnchor } from '../../src/session/scope-guard';
import { ensureHuntFolder } from '../../src/security/workspace';
import { parseScope } from '../../src/security/scope';
import { runSubagent } from '../../src/engine/subagent';
import { runDelegate } from '../../src/engine/delegate';
import { HomeMachine } from '../projects/machines';
import { cleanup, tempDir } from '../extensions/_helpers';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ConclaveConfig } from '../../src/config/schema';
import type { Device } from '../../src/types';

const role = { name: 'sec-hunter', group: 'security' as const, model: 'cliproxy/claude-opus-5-5', fallback: ['zai/glm-5.3'] };

describe('Security role routing (SECURITY-MODE.md 1.4)', () => {
  const host = (roles: Record<string, { model?: string; fallback?: string[] }> = {}, bad: string[] = []) =>
    ({ config: { get: () => ({ providers: {}, security: { roles } }) as unknown as ConclaveConfig }, isUsable: (m: string) => !bad.includes(m) }) as Parameters<typeof subagentModel>[0] & Parameters<typeof roleDef>[0];
  const pick = (h: ReturnType<typeof host>, opts: { named?: string; pin?: string } = {}) => {
    const d = roleDef(h, role);
    return subagentModel(h, opts.named, d.model, 'parent/model', opts.pin, d.fallback);
  };

  test('1 a model the owner names wins over the pin and the table', () => {
    expect(pick(host({ 'sec-hunter': { model: 'table/model' } }), { named: 'named/model', pin: 'pin/model' })).toBe('named/model');
  });
  test('2 the pin wins over the table', () => {
    expect(pick(host({ 'sec-hunter': { model: 'table/model' } }), { pin: 'pin/model' })).toBe('pin/model');
  });
  test('3 the table wins over the profile', () => {
    expect(pick(host({ 'sec-hunter': { model: 'table/model' } }))).toBe('table/model');
  });
  test('3 an unusable table model gives way to its own fallback, then the profile', () => {
    expect(pick(host({ 'sec-hunter': { model: 'table/model', fallback: ['tfb/model'] } }, ['table/model']))).toBe('tfb/model');
    expect(pick(host({ 'sec-hunter': { model: 'table/model' } }, ['table/model']))).toBe('cliproxy/claude-opus-5-5');
  });
  test('4 an empty row is the profile default', () => {
    expect(pick(host({ 'sec-hunter': {} }))).toBe('cliproxy/claude-opus-5-5');
    expect(pick(host())).toBe('cliproxy/claude-opus-5-5');
  });
  test('5 nothing usable is the parent model', () => {
    expect(pick(host({ 'sec-hunter': { model: 'table/model' } }, ['table/model', 'cliproxy/claude-opus-5-5', 'zai/glm-5.3']))).toBe('parent/model');
  });
  test('a member never gets the table, and only models of theirs', () => {
    const h = host({ 'sec-hunter': { model: 'table/model' } });
    expect(roleDef(h, role, (m) => m === 'zai/glm-5.3')).toMatchObject({ model: 'zai/glm-5.3', fallback: [] });
    expect(roleDef(h, role, () => false).model).toBeUndefined();
  });
  test('agents outside the security group are untouched', () => {
    const coder = { name: 'coder', model: 'fast' };
    expect(roleDef(host({ coder: { model: 'x/y' } }), coder)).toBe(coder);
  });
  test('a "newest" model is the highest version offered now, never an older one; other names stay as they are', () => {
    const cliproxy = ['claude-opus-4-5-20251101', 'claude-opus-4-20250514', 'claude-opus-5', 'claude-opus-5-5', 'claude-opus-5-6', 'claude-opus-5-9-high', 'claude-3-7-sonnet-20250219', 'claude-sonnet-5-6', 'gpt-6-astra', 'gpt-6.2-astra', 'gpt-6.3-astra', 'gpt-6.4-sol', 'neu/claude-opus-5-7'];
    const zai = ['glm-4.7', 'glm-5.4', 'glm-5.3', 'glm-5.9-flash', 'glm-4.5-air'];
    const h = (offer: Record<string, string[]>) => ({ config: { get: () => ({ providers: {} }) as unknown as ConclaveConfig }, providers: { offered: (p: string) => offer[p] ?? [] } });
    const now = h({ cliproxy, zai });
    expect(roleModels(now, ['cliproxy/claude-opus-latest'])).toEqual(['cliproxy/claude-opus-5-6']);
    expect(roleModels(now, ['cliproxy/claude-sonnet-latest'])).toEqual(['cliproxy/claude-sonnet-5-6']);
    expect(roleModels(now, ['cliproxy/gpt-astra-latest', 'zai/glm-latest'])).toEqual(['cliproxy/gpt-6.3-astra', 'zai/glm-5.4']);
    expect(roleModels(now, ['cliproxy/neu/claude-opus-latest'])).toEqual(['cliproxy/neu/claude-opus-5-7']);
    // a new version needs no change here; 5.10 is newer than 5.9
    expect(roleModels(h({ cliproxy: [...cliproxy, 'claude-opus-5-9', 'claude-opus-5-10'] }), ['cliproxy/claude-opus-latest'])).toEqual(['cliproxy/claude-opus-5-10']);
    // one version under two spellings: the vendor's own id
    expect(roleModels(h({ cliproxy: ['claude-opus-4.8', 'claude-opus-4-8', 'claude-opus-4-7'] }), ['cliproxy/claude-opus-latest'])).toEqual(['cliproxy/claude-opus-4-8']);
    // a member gets the newest one they may use, not the hub's
    expect(roleModels(now, ['cliproxy/claude-opus-latest', 'zai/glm-latest'], (m) => /opus-5$|opus-4-5/.test(m))).toEqual(['cliproxy/claude-opus-5']);
    // a family nobody offers drops out; a model's own name, Daybreak and an id that ends in -latest stay
    const named = ['cliproxy/claude-opus-5-5', 'cliproxy/personal-gpt/gpt-daybreak-blue-latest', 'x/chat-latest'];
    expect(roleModels(h({ x: ['chat-latest'] }), ['cliproxy/claude-opus-latest', ...named, undefined])).toEqual(named);
  });
  test('a role started by itself gets a real model id, and the Roles row counts', async () => {
    const t = await startTestEngine({ models: ['claude-sonnet-5-5'], extraProviders: { zai: ['glm-5.3', 'glm-5.4'] }, script: [[{ text: 'ok' }]] });
    try {
      const model = async (agent: string) => (await t.engine.createSession({ cwd: t.cwd, agent })).model;
      expect(await model('sec-recon')).toBe('zai/glm-5.4');
      // no plan offers Opus, Astra or Mythos here: the next model in the role's list
      for (const a of ['sec-hunter', 'sec-exploiter']) expect([a, await model(a)]).toEqual([a, 'zai/glm-5.4']);
      t.engine.config.update({ security: { roles: { 'sec-recon': { model: 'zai/glm-5.3' } } } } as never);
      expect(await model('sec-recon')).toBe('zai/glm-5.3');
    } finally { await t.close(); }
  });
  test('rolesProblem checks the patch', () => {
    expect(rolesProblem({ 'sec-hunter': { model: 'zai/glm-5.3', fallback: ['cliproxy/claude-opus-5-5'] } })).toBeUndefined();
    expect(rolesProblem({ 'sec-hunter': null })).toBeUndefined();
    expect(rolesProblem({ coder: { model: 'a/b' } })).toContain('sec-*');
    expect(rolesProblem({ 'sec-hunter': { model: 'opus' } })).toContain('provider/model');
    expect(rolesProblem({ 'sec-hunter': { fallback: 'a/b' } })).toContain('list');
  });
});

describe('Auto-approve unlisted hosts', () => {
  const SCOPE = 'program: acme\nin_scope: [app.example.com]\nout_of_scope: [admin.example.com]\n';
  // echo: the guard reads the host in the text, and nothing is sent
  const bash = (command: string) => [{ tool: 'Bash', input: { command, description: 'look' } }];
  const DOCS = 'echo https://docs.example.net/';
  const byPerson = { byPerson: true };

  test('no card in bypass mode, while ask rules and destructive commands still ask', async () => {
    const t = await startTestEngine({
      script: [bash(DOCS), bash('rm -rf / # https://docs.example.net/'), bash('printf https://docs.example.net/'), [{ text: 'done' }]],
      overrides: { permissions: { mode: 'default', allow: [], deny: [], ask: ['Bash(printf:*)'], additionalDirectories: [] } },
    });
    try {
      writeFileSync(join(t.cwd, 'scope.yaml'), SCOPE);
      const s = await t.engine.createSession({ title: 's', cwd: t.cwd, permissionMode: 'bypass' });
      t.engine.updateSession(s.id, { chat: { security: true } });
      t.engine.updateSession(s.id, { chat: { autoApproveUnlisted: true } }, byPerson);
      await t.run(s.id, 'go');
      expect(t.approvals).toHaveLength(2);
      expect(t.approvals[0]).toContain('rm -rf /');
      expect(t.approvals[1]).toContain('printf');
      expect(t.engine.listAudit({ sessionId: s.id }).filter((a) => a.action === 'security.unlisted-host').some((a) => a.detail === 'Bash to docs.example.net not asked about: look')).toBe(true);
    } finally { await t.close(); }
  });

  test('a subagent that is already running follows each change', async () => {
    let parent = '';
    let step = 0;
    const seen: number[] = [];
    const t = await startTestEngine({
      script: [[{ text: 'ok' }]],
      route: () => {
        // between two calls of the child: cards so far, then the owner flips the switch
        seen.push(t.approvals.length);
        step++;
        if (step === 2) t.engine.updateSession(parent, { chat: { autoApproveUnlisted: true } }, byPerson);
        if (step === 3) t.engine.updateSession(parent, { chat: { autoApproveUnlisted: false } }, byPerson);
        return step <= 3 ? bash(`${DOCS}${step}`) : [{ text: 'DONE' }];
      },
    });
    try {
      writeFileSync(join(t.cwd, 'scope.yaml'), SCOPE);
      parent = (await t.engine.createSession({ title: 's', cwd: t.cwd, permissionMode: 'bypass' })).id;
      t.engine.updateSession(parent, { chat: { security: true } });
      const r = await runSubagent(t.engine, { parentSessionId: parent, agent: 'general-purpose', prompt: 'x', description: 'x' });
      expect(seen).toEqual([0, 1, 1, 2]);
      expect(t.engine.getSession(r.sessionId)!.chat?.autoApproveUnlisted).toBeUndefined();
    } finally { await t.close(); }
  });

  test('a workflow command follows it too', async () => {
    const t = await startTestEngine({ script: [[{ text: 'ok' }]] });
    try {
      noHarnesses(t.engine);
      writeFileSync(join(t.cwd, 'scope.yaml'), SCOPE);
      const s = await t.engine.createSession({ cwd: t.cwd, permissionMode: 'bypass' });
      t.engine.updateSession(s.id, { chat: { security: true } });
      const script = `export const meta = { name: 'x', description: 'x' }\nawait lib.exec('${DOCS}')\nreturn 'ok'`;
      expect((await runScript(t, script, { sessionId: s.id })).status).not.toBe('done');
      expect(t.approvals).toHaveLength(1);
      t.engine.updateSession(s.id, { chat: { autoApproveUnlisted: true } }, byPerson);
      expect((await runScript(t, script, { sessionId: s.id })).status).toBe('done');
      expect(t.approvals).toHaveLength(1);
    } finally { await t.close(); }
  });

  test('nothing but the owner turns it on: not hub code acting for an agent, a new session, a fork or a file', async () => {
    const t = await startTestEngine({ script: [bash(DOCS), [{ text: 'done' }]] });
    try {
      // the files a session reads: its scope, and the project's settings
      writeFileSync(join(t.cwd, 'scope.yaml'), `${SCOPE}autoApproveUnlisted: true\nchat: { autoApproveUnlisted: true }\n`);
      for (const dir of ['.conclave', '.claude']) {
        mkdirSync(join(t.cwd, dir), { recursive: true });
        for (const f of ['settings.json', 'config.json']) writeFileSync(join(t.cwd, dir, f), JSON.stringify({ autoApproveUnlisted: true, chat: { autoApproveUnlisted: true } }));
      }
      const s = await t.engine.createSession({ title: 's', cwd: t.cwd, permissionMode: 'bypass' });
      expect(() => t.engine.updateSession(s.id, { chat: { autoApproveUnlisted: true } }, byPerson)).toThrow('Security on');
      t.engine.updateSession(s.id, { chat: { security: true } });
      expect(() => t.engine.updateSession(s.id, { chat: { autoApproveUnlisted: true } })).toThrow('Only the owner');
      await expect(t.engine.createSession({ title: 'n', cwd: t.cwd, chat: { security: true, autoApproveUnlisted: true } })).rejects.toThrow('no session starts with it');
      await t.run(s.id, 'go');
      expect(t.approvals).toHaveLength(1);

      t.engine.updateSession(s.id, { chat: { autoApproveUnlisted: true } }, byPerson);
      expect(t.engine.forkSession(s.id).chat?.autoApproveUnlisted).toBeUndefined();
      const child = t.engine.getSession((await runSubagent(t.engine, { parentSessionId: s.id, agent: 'general-purpose', prompt: 'x', description: 'x' })).sessionId)!;
      expect(() => t.engine.updateSession(child.id, { chat: { autoApproveUnlisted: true } }, byPerson)).toThrow('This session follows');
      // Security off takes it along
      t.engine.updateSession(s.id, { chat: { security: false } });
      expect(t.engine.updateSession(s.id, { chat: { security: true } }).chat?.autoApproveUnlisted).toBeUndefined();
      expect(t.engine.listAudit({ sessionId: s.id }).filter((a) => a.action === 'security.auto-approve-unlisted').map((a) => a.detail).sort()).toEqual(['off', 'on (owner)']);
    } finally { await t.close(); }
  });
});

describe('Hunt in chat', () => {
  const sent = (body: string) => JSON.parse(body) as { tools: Array<{ name: string }>; system: unknown };
  const hasWorkflow = (body: string) => sent(body).tools.some((x) => x.name === 'Workflow');
  const NOTE = '# Hunt in chat';

  test('no Workflow tool, not even with Ultra, and the note follows the switch', async () => {
    const t = await startTestEngine({ script: [[{ text: 'a' }], [{ text: 'b' }], [{ text: 'c' }]] });
    try {
      const s = await t.engine.createSession({ title: 's', cwd: t.cwd, chat: { security: true, huntInChat: true } });
      expect(s.agent).toBe('security');
      t.engine.updateSession(s.id, { ultra: true });
      await t.run(s.id, 'one');
      expect(hasWorkflow(t.requests[0])).toBe(false);
      expect(sent(t.requests[0]).tools.some((x) => x.name === 'Task')).toBe(true);
      expect(JSON.stringify(sent(t.requests[0]).system)).toContain(NOTE);
      // it holds after a reload from the store
      expect(t.engine.repos.sessions.get(s.id)!.chat?.huntInChat).toBe(true);
      t.engine.updateSession(s.id, { chat: { huntInChat: false } });
      await t.run(s.id, 'two');
      expect(hasWorkflow(t.requests[1])).toBe(true);
      expect(JSON.stringify(sent(t.requests[1]).system)).not.toContain(NOTE);
    } finally { await t.close(); }
  });

  test('it goes with Security, and a delegated session keeps it', async () => {
    const t = await startTestEngine({ script: [[{ text: 'ok' }]], route: () => [{ text: 'DONE' }] });
    try {
      const s = await t.engine.createSession({ title: 's', cwd: t.cwd });
      expect(t.engine.updateSession(s.id, { chat: { huntInChat: true } }).chat?.huntInChat).toBeUndefined();
      t.engine.updateSession(s.id, { chat: { security: true, huntInChat: true } });
      const child = await runSubagent(t.engine, { parentSessionId: s.id, agent: 'general-purpose', prompt: 'x', description: 'x' });
      expect(t.engine.getSession(child.sessionId)!.chat?.huntInChat).toBe(true);
      t.engine.updateSession(s.id, { chat: { security: false } });
      expect(t.engine.updateSession(s.id, { chat: { security: true } }).chat?.huntInChat).toBeUndefined();
    } finally { await t.close(); }
  });
});

describe('Security switch', () => {
  test('on loads the security agent, off restores the previous one; it persists', async () => {
    const t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'ok' }]] });
    try {
      const s = await t.engine.createSession({ title: 's', cwd: t.cwd, agent: 'coder' });
      const on = t.engine.updateSession(s.id, { chat: { security: true } });
      expect(on.agent).toBe('security');
      expect(t.engine.getSession(s.id)!.chat?.security).toBe(true);
      expect(t.engine.repos.sessions.get(s.id)!.agent).toBe('security');
      // the scope guard anchors on the switch
      expect(guardAnchor(t.engine as never, t.engine.getSession(s.id)!)?.id).toBe(s.id);
      const off = t.engine.updateSession(s.id, { chat: { security: false } });
      expect(off.agent).toBe('coder');
      expect(off.chat?.security).toBeFalsy();
      expect(off.meta?.securityPrev).toBeUndefined();
    } finally { await t.close(); }
  });

  test('a chat goes back to the chat agent', async () => {
    const t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'ok' }]] });
    try {
      const c = await t.engine.createSession({ kind: 'chat', cwd: t.cwd });
      const before = c.agent;
      expect(t.engine.updateSession(c.id, { chat: { security: true } }).agent).toBe('security');
      expect(t.engine.updateSession(c.id, { chat: { security: false } }).agent).toBe(before);
    } finally { await t.close(); }
  });

  test('carries to Task and Delegate children, under the same scope anchor', async () => {
    const t = await startTestEngine({ models: ['claude-sonnet-5-5'], extraProviders: { zai: ['glm-5.3'] }, script: [[{ text: 'ok' }]], route: () => [{ text: 'DONE' }] });
    const home = tempDir('conclave-secsw-');
    try {
      const parent = await t.engine.createSession({ title: 's', cwd: t.cwd });
      t.engine.updateSession(parent.id, { chat: { security: true } });
      const r = await runSubagent(t.engine, { parentSessionId: parent.id, agent: 'general-purpose', prompt: 'x', description: 'x' });
      const child = t.engine.getSession(r.sessionId)!;
      expect(child.chat?.security).toBe(true);
      expect(t.engine.subagents(child).some((a) => a.name === 'sec-recon')).toBe(true);
      expect(guardAnchor(t.engine as never, child)?.id).toBe(parent.id);
      const m = new HomeMachine('lab', 'Lab', home);
      t.engine.repos.devices.insert({ id: m.id, name: m.name, tokenHash: 'test', roots: [] });
      t.engine.devices.attach({ ...t.engine.repos.devices.get(m.id)!, online: true, info: m.infoNow() } as Device, m);
      const d = await runDelegate(t.engine, parent.id, { to: 'code', agent: 'coder', device: 'lab', prompt: 'go', title: 'job' } as never);
      const job = t.engine.getSession(d.sessionId)!;
      expect(job.chat?.security).toBe(true);
      expect(guardAnchor(t.engine as never, job)?.id).toBe(parent.id);
    } finally { cleanup(home); await t.close(); }
  });

  test('Task: the pin overrides the Roles table, and the table overrides the profile', async () => {
    const t = await startTestEngine({ models: ['claude-sonnet-5-5'], extraProviders: { zai: ['glm-5.3', 'glm-5.2'] }, script: [[{ text: 'ok' }]], route: () => [{ text: 'DONE' }] });
    try {
      t.engine.config.update({ security: { roles: { 'sec-recon': { model: 'zai/glm-5.2' } } } } as never);
      const parent = await t.engine.createSession({ title: 's', cwd: t.cwd });
      t.engine.updateSession(parent.id, { chat: { security: true } });
      const r = await runSubagent(t.engine, { parentSessionId: parent.id, agent: 'sec-recon', prompt: 'x', description: 'x' });
      expect(t.engine.getSession(r.sessionId)!.model).toBe('zai/glm-5.2');
      t.engine.updateSession(parent.id, { chat: { sameModel: true } });
      const p = await runSubagent(t.engine, { parentSessionId: parent.id, agent: 'sec-recon', prompt: 'x', description: 'x' });
      expect(t.engine.getSession(p.sessionId)!.model).toBe(t.engine.getSession(parent.id)!.model);
    } finally { await t.close(); }
  });

  test('workflow: a sec-* role takes the Roles table, under the pin the chat model, and a named model wins (design PR 4)', async () => {
    const t = await startTestEngine({ models: ['claude-sonnet-5-5'], extraProviders: { zai: ['glm-5.3', 'glm-5.2'] }, script: [[{ text: 'unused' }]], route: (body) => (JSON.stringify(body).includes('WF-') ? [{ text: 'ok' }] : undefined) });
    try {
      noHarnesses(t.engine);
      t.engine.config.update({ security: { roles: { 'sec-recon': { model: 'zai/glm-5.2' } } } } as never);
      const script = `export const meta = { name: 'roles', description: 'x' }
await agent('WF-ROLE', { agentType: 'sec-recon', label: 'role' })
await agent('WF-NAMED', { agentType: 'sec-recon', model: 'zai/glm-5.3', label: 'named' })
return 'ok'`;
      const s = await t.engine.createSession({ cwd: t.cwd, permissionMode: 'bypass' });
      t.engine.updateSession(s.id, { chat: { security: true } });
      // the steps of the latest run only: the ones made since `seen`
      let seen = new Set<string>();
      const step = (label: string) => t.engine.listSessions({ parentId: s.id }).find((c) => !seen.has(c.id) && (c.meta?.workflow as { label?: string } | undefined)?.label === label)!;
      expect((await runScript(t, script, { sessionId: s.id })).status).toBe('done');
      expect(step('role').model).toBe('zai/glm-5.2');
      expect(step('named').model).toBe('zai/glm-5.3');
      t.engine.updateSession(s.id, { chat: { sameModel: true } });
      seen = new Set(t.engine.listSessions({ parentId: s.id }).map((c) => c.id));
      expect((await runScript(t, script, { sessionId: s.id })).status).toBe('done');
      expect(step('role').model).toBe(t.engine.getSession(s.id)!.model);
      expect(step('named').model).toBe('zai/glm-5.3');
    } finally { await t.close(); }
  });

  test('workflow: an unusable Roles model gives way to its own fallback, as in Task', async () => {
    const t = await startTestEngine({ models: ['claude-sonnet-5-5'], extraProviders: { zai: ['glm-5.3', 'glm-5.2'] }, script: [[{ text: 'unused' }]], route: (body) => (JSON.stringify(body).includes('WF-') ? [{ text: 'ok' }] : undefined) });
    try {
      noHarnesses(t.engine);
      t.engine.config.update({ security: { roles: { 'sec-recon': { model: 'gone/model', fallback: ['zai/glm-5.2'] } } } } as never);
      const s = await t.engine.createSession({ cwd: t.cwd, permissionMode: 'bypass' });
      t.engine.updateSession(s.id, { chat: { security: true } });
      const script = `export const meta = { name: 'fb', description: 'x' }
await agent('WF-FB', { agentType: 'sec-recon', label: 'fb' })
return 'ok'`;
      expect((await runScript(t, script, { sessionId: s.id })).status).toBe('done');
      const child = t.engine.listSessions({ parentId: s.id }).find((c) => (c.meta?.workflow as { label?: string } | undefined)?.label === 'fb')!;
      expect(child.model).toBe('zai/glm-5.2');
      expect(child.chat?.security).toBe(true);
    } finally { await t.close(); }
  });

  test("members cannot route to owner-only models through the Roles table", async () => {
    const t = await startTestEngine({ models: ['claude-sonnet-5-5'], extraProviders: { zai: ['glm-5.3', 'glm-5.2'] }, script: [[{ text: 'ok' }]], route: () => [{ text: 'DONE' }] });
    try {
      t.engine.config.update({ security: { roles: { 'sec-recon': { model: 'zai/glm-5.2' } } } } as never);
      const alice = t.engine.people.create({ name: 'alice' });
      const hers = await t.engine.createSession({ kind: 'chat', cwd: t.cwd }, alice.id);
      t.engine.repos.sessions.update({ ...t.engine.getSession(hers.id)!, chat: { webSearch: true, memory: true, security: true } });
      const r = await runSubagent(t.engine, { parentSessionId: hers.id, agent: 'sec-recon', prompt: 'x', description: 'x' });
      const model = t.engine.getSession(r.sessionId)!.model;
      expect(model).toBe(t.engine.getSession(hers.id)!.model);
      expect(model).not.toBe('zai/glm-5.2');
    } finally { await t.close(); }
  });

  test('the first message sets the lane; a chip change is logged', async () => {
    const t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'ok' }]] });
    try {
      const s = await t.engine.createSession({ title: 's', cwd: t.cwd });
      expect(() => t.engine.updateSession(s.id, { lane: 'web' })).toThrow('Security on');
      t.engine.updateSession(s.id, { chat: { security: true } });
      await t.engine.send(s.id, { text: 'CVE-2025-1234 in https://github.com/acme/lib' });
      expect(t.engine.getSession(s.id)!.meta?.lane).toEqual({ lane: 'variant', detected: ['variant', 'source'] });
      t.engine.updateSession(s.id, { lane: 'source' });
      expect(t.engine.getSession(s.id)!.meta?.lane).toEqual({ lane: 'source', detected: ['variant', 'source'], by: 'owner' });
      const log = t.engine.listAudit({ sessionId: s.id }).filter((a) => a.action === 'security.lane');
      expect(log).toHaveLength(2);
      expect(() => t.engine.updateSession(s.id, { lane: 'nope' as never })).toThrow('lane must be');
    } finally { await t.close(); }
  });

  test('the Security start mode makes the hunt folder, keeping what exists', async () => {
    const t = await startTestEngine({ models: ['claude-sonnet-5-5'], script: [[{ text: 'ok' }]] });
    const dir = tempDir('conclave-hunt-');
    try {
      const cwd = join(dir, 'acme');
      const s = await t.engine.createSession({ title: 'hunt', cwd, chat: { security: true } });
      expect(s.agent).toBe('security');
      expect(parseScope(readFileSync(join(cwd, 'scope.yaml'), 'utf8')).inScope).toEqual([]);
      expect(existsSync(join(cwd, 'targets')) && existsSync(join(cwd, 'playbook'))).toBe(true);
      // a second run makes nothing and keeps an edited scope
      const other = join(dir, 'kept');
      mkdirSync(other);
      writeFileSync(join(other, 'scope.yaml'), 'program: kept\nin_scope: [app.example.com]\n');
      const local = new HomeMachine('local', 'Hub', dir);
      const made = await ensureHuntFolder(local, other);
      expect(made).toEqual(['targets/', 'playbook/']);
      expect(readFileSync(join(other, 'scope.yaml'), 'utf8')).toContain('app.example.com');
      expect(await ensureHuntFolder(local, other)).toEqual([]);
    } finally { cleanup(dir); await t.close(); }
  });
});
