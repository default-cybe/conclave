import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { firstUserText, startTestEngine, toolResults, type RequestBody, type TestEngine } from './harness';
import { lastToolResult, noHarnesses, runScript } from '../workflows/helpers';
import { builtinAgents } from '../../src/extensions/builtin-agents';
import { builtinTools } from '../../src/tools';
import { ToolSearchTool } from '../../src/tools/tool-search';
import { fakeHost, makeCtx } from '../tools/helpers';

/**
 * Prompt trims (usage-efficiency REPORT section 6): built-in tools an agent
 * rarely calls (frontmatter deferTools) stay out of requests and load through
 * ToolSearch, and an agent with memory: none gets no profile block.
 */

let t: TestEngine | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const names = (body: string) => ((JSON.parse(body) as RequestBody).tools ?? []).map((x) => x.name);

describe('deferTools', () => {
  test('the workflow, general-purpose and coder profiles defer only real tools they have', () => {
    const known = new Set(builtinTools().map((x) => x.name));
    for (const name of ['workflow', 'general-purpose', 'coder']) {
      const a = builtinAgents().find((x) => x.name === name)!;
      expect(a.deferTools?.length).toBeGreaterThan(0);
      for (const n of a.deferTools!) {
        expect(known.has(n)).toBe(true);
        expect(a.disallowedTools ?? []).not.toContain(n);
      }
    }
  });

  test('ToolSearch finds every deferred tool of every profile, by select: and by words from its own name', async () => {
    const all = builtinTools();
    for (const name of ['workflow', 'general-purpose', 'coder']) {
      const deferred = all.filter((x) => builtinAgents().find((a) => a.name === name)!.deferTools!.includes(x.name));
      const ctx = makeCtx({ cwd: '/', host: fakeHost({ deferredTools: () => deferred }) });
      for (const tool of deferred) {
        const bySelect = await ToolSearchTool.run({ query: `select:${tool.name}` }, ctx);
        expect(bySelect.meta?.promoted).toEqual([tool.name]);
        const query = tool.name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
        const byWords = await ToolSearchTool.run({ query }, ctx);
        expect(byWords.meta?.promoted as string[]).toContain(tool.name);
      }
    }
  });

  test('a deferred tool is out of the first request, ToolSearch finds it by words and by name, and it then runs', async () => {
    t = await startTestEngine({
      script: [
        [{ tool: 'GoalCreate', input: { title: 'Ship it', area: 'other' } }],
        [{ tool: 'ToolSearch', input: { query: 'create a goal' } }],
        [{ tool: 'GoalCreate', input: { title: 'Ship it', area: 'other' } }],
        [{ tool: 'ToolSearch', input: { query: 'select:NotebookEdit' } }],
        [{ text: 'done' }],
      ],
      approve: 'allow',
    });
    const s = await t.engine.createSession({ title: 't', cwd: t.cwd, agent: 'general-purpose' });
    await t.run(s.id, 'make a goal');
    const first = names(t.requests[0]);
    const deferred = builtinAgents().find((x) => x.name === 'general-purpose')!.deferTools!;
    for (const n of deferred) expect(first).not.toContain(n);
    expect(first).toContain('ToolSearch');
    expect(first).toContain('GoalList');
    expect(t.requests[0]).toContain('Conclave tools loaded on demand, the same way: ');
    const results = toolResults(t.engine, s.id);
    expect(results[0].content).toContain('GoalCreate is not loaded yet. Call ToolSearch with query "select:GoalCreate" first');
    expect(results[1].content).toContain('"name":"GoalCreate"');
    expect(results[2].content).not.toContain('not loaded yet');
    expect(results[2].isError).toBeFalsy();
    expect(results[3].content).toContain('"name":"NotebookEdit"');
    // loaded tools are appended; the tools before them keep their order (prompt cache)
    const before = names(t.requests[1]);
    const after = names(t.requests[2]);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(before.length)).toContain('GoalCreate');
  }, 60_000);

  test('a user agent can defer tools through its frontmatter', async () => {
    t = await startTestEngine({ script: [[{ text: 'ok' }]] });
    mkdirSync(join(t.home, 'agents'), { recursive: true });
    writeFileSync(join(t.home, 'agents', 'lean.md'), '---\nname: lean\ndescription: lean\ndeferTools: [WebFetch]\n---\nWork.\n');
    const s = await t.engine.createSession({ title: 't', cwd: t.cwd, agent: 'lean' });
    await t.run(s.id, 'go');
    expect(names(t.requests[0])).not.toContain('WebFetch');
    expect(names(t.requests[0])).toContain('ToolSearch');
    expect(t.requests[0]).toContain('Conclave tools loaded on demand, the same way: WebFetch.');
  });
});

/** Valid input for each deferred tool, so a call fails only for tool reasons (no goal, no maps key), never at the gate. */
const INPUT: Record<string, Record<string, unknown>> = {
  GoalGet: { id: 'goal_none' },
  GoalCreate: { title: 'Reach', area: 'other' },
  GoalUpdate: { id: 'goal_none', nextStep: 'x' },
  GoalLog: { id: 'goal_none', text: 'x' },
  PlaceSearch: { query: 'coffee' },
  PlaceDetails: { id: 'place_none' },
  MapImage: { route: 'Pittsburgh to Erie' },
  MailDraft: { to: ['a@example.com'], body: 'x', send: false },
  NotebookEdit: { notebook_path: 'n.ipynb', new_source: 'x' },
  BugList: {},
  BugSave: { bugs: [{ id: 'bug_none', status: 'fixed' }] },
  BugDelete: { id: 'bug_none' },
  LlmProbe: { target: { url: 'http://127.0.0.1:9/chat', preset: 'openai-chat' } },
  Callback: { action: 'hits' },
  HttpSend: { url: 'http://127.0.0.1:9/' },
  HttpRace: { url: 'http://127.0.0.1:9/', count: 2 },
  HttpRaw: { host: '127.0.0.1', port: 9, raw: 'GET / HTTP/1.1\r\n\r\n' },
  Traffic: { action: 'list' },
};
const GATE = /is not loaded yet|^Unknown tool|^Invalid input/;

describe('deferred tools stay reachable (quality proof)', () => {
  test('every deferred tool is found and callable through ToolSearch from a workflow step and a general-purpose subagent', async () => {
    const deferred = builtinAgents().find((x) => x.name === 'general-purpose')!.deferTools!;
    expect(builtinAgents().find((x) => x.name === 'workflow')!.deferTools).toEqual(deferred);
    // per child "wf-Tool" / "sub-Tool": its system prompt, tools on each step, and the tool's own result
    const seen = new Map<string, { system: string; tools: string[][]; result?: string }>();
    t = await startTestEngine({
      script: [[{ text: 'fallback' }]],
      approve: 'allow',
      route: (body) => {
        const first = firstUserText(body);
        if (first.includes('start reach')) {
          if ((body.messages ?? []).length > 1) return [{ text: 'all done' }];
          return deferred.map((n) => ({ tool: 'Task', input: { description: `reach ${n}`, prompt: `REACH-sub-${n}: load and call it`, subagent_type: 'general-purpose' } }));
        }
        const m = /REACH-(wf|sub)-(\w+)/.exec(first);
        if (!m) return undefined;
        const key = `${m[1]}-${m[2]}`;
        const rec = seen.get(key) ?? { system: JSON.stringify(body.system), tools: [] };
        seen.set(key, rec);
        rec.tools.push((body.tools ?? []).map((x) => x.name));
        const step = (body.messages as Array<{ role: string }>).filter((x) => x.role === 'assistant').length;
        if (step === 0) return [{ tool: 'ToolSearch', input: { query: `select:${m[2]}` } }];
        if (step === 1) return [{ tool: m[2], input: INPUT[m[2]] }];
        rec.result = lastToolResult(body);
        return [{ text: `REACHED ${m[2]}` }];
      },
    });
    noHarnesses(t.engine);
    const script = `export const meta = { name: 'reach', description: 'x' }\nreturn await Promise.all(${JSON.stringify(deferred)}.map((n) => agent('REACH-wf-' + n + ': load and call it')))`;
    const run = await runScript(t, script);
    expect(run.error).toBeUndefined();
    const parent = await t.engine.createSession({ title: 'p', cwd: t.cwd, agent: 'coder' });
    await t.run(parent.id, 'start reach');

    for (const n of deferred) {
      for (const [kind, who] of [['wf', 'You are one step of a workflow.'], ['sub', 'You are a general-purpose subagent.']] as const) {
        const rec = seen.get(`${kind}-${n}`);
        expect(rec, `${kind}-${n}`).toBeDefined();
        expect(rec!.system).toContain(who);
        expect(rec!.tools[0]).not.toContain(n);
        expect(rec!.tools[0]).toContain('ToolSearch');
        expect(rec!.tools[1], `${kind}-${n} loaded`).toContain(n);
        expect(rec!.result, `${kind}-${n} result`).toBeDefined();
        expect(rec!.result!, `${kind}-${n}: ${rec!.result}`).not.toMatch(GATE);
      }
    }
  }, 60_000);

  test('every tool an agent called in the last 30 days is still loaded directly; only deferTools moved', async () => {
    const used = new Set((JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'tools-used-30d.json'), 'utf8')) as { tools: string[] }).tools);
    const agents = ['workflow', 'general-purpose', 'coder'];
    t = await startTestEngine({ script: agents.flatMap(() => [[{ text: 'ok' }], [{ text: 'ok' }]]) });
    // baseline: the same agent with deferTools cleared (the tool list before the trims)
    const plain = new Set<string>();
    const base = t.engine.agentFor.bind(t.engine);
    t.engine.agentFor = (s) => (plain.has(s.id) ? { ...base(s), deferTools: undefined } : base(s));
    for (const name of agents) {
      const before = await t.engine.createSession({ title: 'b', cwd: t.cwd, agent: name });
      plain.add(before.id);
      await t.run(before.id, 'go');
      const was = names(t.requests.at(-1)!);
      const after = await t.engine.createSession({ title: 'a', cwd: t.cwd, agent: name });
      await t.run(after.id, 'go');
      const now = names(t.requests.at(-1)!);
      const defer = builtinAgents().find((x) => x.name === name)!.deferTools!;
      expect(was.filter((n) => !now.includes(n)).sort(), name).toEqual(defer.filter((n) => was.includes(n)).sort());
      for (const n of was) if (used.has(n)) expect(now, `${name} lost ${n}`).toContain(n);
      for (const n of defer) expect(used.has(n), `${n} was used`).toBe(false);
    }
  }, 60_000);
});

describe('memory: none', () => {
  test('an agent with memory: none gets no profile block; others still do', async () => {
    t = await startTestEngine({ script: [[{ text: 'ok' }], [{ text: 'ok' }]], overrides: { memory: { enabled: true } } as never });
    await t.engine.memory.save({ content: 'The owner is called Kaivo', kind: 'profile', scope: 'global' } as never);
    mkdirSync(join(t.home, 'agents'), { recursive: true });
    writeFileSync(join(t.home, 'agents', 'quiet.md'), '---\nname: quiet\ndescription: no memory\nmemory: none\n---\nWork.\n');
    const plain = await t.engine.createSession({ title: 't', cwd: t.cwd, agent: 'general-purpose' });
    await t.run(plain.id, 'go');
    expect(t.requests[0]).toContain('Kaivo');
    const quiet = await t.engine.createSession({ title: 't', cwd: t.cwd, agent: 'quiet' });
    await t.run(quiet.id, 'go');
    expect(t.requests[1]).not.toContain('Kaivo');
  });
});
