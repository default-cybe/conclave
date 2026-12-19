import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startTestEngine, toolResults, type RequestBody, type TestEngine } from './harness';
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
