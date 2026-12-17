import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { Tool } from '../../src/tools/types';
import { rankTools, ToolSearchTool } from '../../src/tools/tool-search';
import { buildProviderMessages } from '../../src/session/transcript';
import type { Message } from '../../src/types';
import { truncateMiddle } from '../../src/util/text';
import { CATALOG } from './fixtures/mcp-catalog';
import { startTestEngine, toolResults, type RequestBody } from './harness';
import { fakeHost, makeCtx } from '../tools/helpers';

/**
 * HARNESS-REVIEW item 18: past mcp.deferAbove MCP tools, their schemas stay
 * out of the request and load through ToolSearch.
 */

const SERVER = join(import.meta.dir, 'fixtures', 'mcp-catalog-server.ts');
const tools: Tool[] = CATALOG.map((c) => ({ name: `mcp__gh__${c.name}`, description: c.description, inputSchema: c.inputSchema as never, readOnly: !!c.annotations?.readOnlyHint, run: async () => ({ content: '' }) }));

describe('ToolSearch ranker', () => {
  test('Recall@5 on a dozen queries over a 45-tool catalog', () => {
    const queries: Array<[string, string]> = [
      ['create a github issue', 'create_issue'],
      ['merge the pull request', 'merge_pull_request'],
      ['list commits on a branch', 'list_commits'],
      ['search code for a function', 'search_code'],
      ['comment on an issue', 'add_issue_comment'],
      ['read a file from the repository', 'get_file_contents'],
      ['rerun the failed CI workflow', 'rerun_workflow_run'],
      ['make a new notion page', 'notion_create_page'],
      ['query a notion database', 'notion_query_database'],
      ['what is on my calendar this week', 'calendar_list_events'],
      ['notes of the latest release', 'get_latest_release'],
      ['ask someone to review my PR', 'request_reviewers'],
    ];
    let hits = 0;
    const misses: string[] = [];
    for (const [q, want] of queries) {
      const top = rankTools(tools, q, 5).map((t) => t.name);
      if (top.includes(`mcp__gh__${want}`)) hits++;
      else misses.push(`${q} -> ${top.join(', ')}`);
    }
    console.log(`ToolSearch Recall@5: ${hits}/${queries.length}${misses.length ? `; misses: ${misses.join(' | ')}` : ''}`);
    expect(hits).toBeGreaterThanOrEqual(11);
  });

  test('select: loads tools by name; the result names them in meta.promoted', async () => {
    const host = fakeHost({ deferredTools: () => tools });
    const ctx = makeCtx({ cwd: '/', host });
    const out = await ToolSearchTool.run({ query: 'select:create_issue,mcp__gh__get_commit' }, ctx);
    expect(out.meta?.promoted).toEqual(['mcp__gh__create_issue', 'mcp__gh__get_commit']);
    expect(String(out.content)).toContain('<function>{"name":"mcp__gh__create_issue"');
    const none = await ToolSearchTool.run({ query: 'select:nope' }, ctx);
    expect(none.isError).toBe(true);
  });

  test('select: with 12 names loads 10 and names the other 2', async () => {
    const ctx = makeCtx({ cwd: '/', host: fakeHost({ deferredTools: () => tools }) });
    const names = tools.slice(0, 12).map((t) => t.name);
    const out = await ToolSearchTool.run({ query: `select:${names.join(',')}` }, ctx);
    expect(out.meta?.promoted).toEqual(names.slice(0, 10));
    expect(String(out.content)).toContain(`Not loaded, over the 10-tool limit of one search: ${names.slice(10).join(', ')}.`);
  });

  test('on the wire a result whose tools are in the tool list sends names only; without them the schemas go', async () => {
    const ctx = makeCtx({ cwd: '/', host: fakeHost({ deferredTools: () => tools }) });
    const out = await ToolSearchTool.run({ query: 'select:create_issue,get_commit' }, ctx);
    const all: Message[] = [
      { id: 'm1', sessionId: 's', seq: 1, role: 'user', kind: 'normal', content: [{ type: 'text', text: 'go' }], createdAt: 1 },
      { id: 'm2', sessionId: 's', seq: 2, role: 'assistant', kind: 'normal', content: [{ type: 'tool_use', id: 't1', name: 'ToolSearch', input: { query: 'x' } }], createdAt: 2 },
      { id: 'm3', sessionId: 's', seq: 3, role: 'user', kind: 'normal', content: [{ type: 'tool_result', toolUseId: 't1', content: String(out.content), meta: out.meta }], createdAt: 3 },
    ];
    const sent = (names: string[]) => {
      const msgs = buildProviderMessages(all, { modelRef: 'm/x', toolNames: new Set(['ToolSearch', ...names]), cache: false });
      const r = msgs.flatMap((m) => m.content).find((b) => b.type === 'tool_result');
      return r?.type === 'tool_result' ? String(r.content) : '';
    };
    const loaded = sent(['mcp__gh__create_issue', 'mcp__gh__get_commit']);
    expect(loaded).toBe('2 tools loaded. Call them by these names from your next step:\nmcp__gh__create_issue, mcp__gh__get_commit (schemas in your tool list)');
    // a tool not in the request: the full result with every schema goes
    expect(sent(['mcp__gh__create_issue'])).toBe(String(out.content));
  });

  test('an offloaded result whose cut split a schema line sends no schema text, and keeps the output id and hook feedback', async () => {
    const huge: Tool = { ...tools[0], name: 'mcp__big__huge', description: `start ${'x'.repeat(40_000)} end` };
    const ctx = makeCtx({ cwd: '/', host: fakeHost({ deferredTools: () => [huge] }) });
    const out = await ToolSearchTool.run({ query: 'select:mcp__big__huge' }, ctx);
    // what the runner stores: cut in the middle, the offload note, then hook feedback
    const cut = truncateMiddle(String(out.content), 30_000, 'omitted').text;
    const stored = `${cut}\n\n[Output was ${String(out.content).length} chars and was truncated. Full output id: o1. Use ReadToolOutput with this id to read more, grep it or query it.]\n\n<hook_feedback>\nchecked\n</hook_feedback>`;
    const all: Message[] = [
      { id: 'm1', sessionId: 's', seq: 1, role: 'user', kind: 'normal', content: [{ type: 'text', text: 'go' }], createdAt: 1 },
      { id: 'm2', sessionId: 's', seq: 2, role: 'assistant', kind: 'normal', content: [{ type: 'tool_use', id: 't1', name: 'ToolSearch', input: { query: 'x' } }], createdAt: 2 },
      { id: 'm3', sessionId: 's', seq: 3, role: 'user', kind: 'normal', content: [{ type: 'tool_result', toolUseId: 't1', content: stored, meta: { ...out.meta, outputId: 'o1', truncated: true } }], createdAt: 3 },
    ];
    const msgs = buildProviderMessages(all, { modelRef: 'm/x', toolNames: new Set(['ToolSearch', 'mcp__big__huge']), cache: false });
    const r = msgs.flatMap((m) => m.content).find((b) => b.type === 'tool_result');
    const text = r?.type === 'tool_result' ? String(r.content) : '';
    expect(text).not.toContain('xxxx');
    expect(text).toContain('mcp__big__huge (schemas in your tool list)');
    expect(text).toContain('Full output id: o1.');
    expect(text).toContain('<hook_feedback>\nchecked\n</hook_feedback>');
    expect(text.length).toBeLessThan(500);
  });

  test('a search for a Conclave tool the agent lacks says it is not available and lists the tools it has', async () => {
    const ctx = { ...makeCtx({ cwd: '/', host: fakeHost(), depth: 1 }), toolNames: ['Read', 'Bash', 'ToolSearch'] };
    const out = await ToolSearchTool.run({ query: 'select:Delegate,Task' }, ctx);
    const text = String(out.content);
    expect(text).toContain('No deferred tools in this session');
    expect(text).toContain('Task, Delegate are not available to this agent: subagents and workflow agents cannot delegate');
    expect(text).toContain('Your tools: Read, Bash, ToolSearch. Tools not listed are not available in this session; do not search again.');
    expect(out.meta?.toolSearchMiss).toBe(true);
    const has = await ToolSearchTool.run({ query: 'bash' }, ctx);
    expect(String(has.content)).toContain('Bash is already in your tool list: call it directly.');
    expect(String(has.content)).not.toContain('not available to this agent');
  });

  test('a query that matches no deferred tool names a known tool the agent lacks; a hit is unchanged', async () => {
    const ctx = { ...makeCtx({ cwd: '/', host: fakeHost({ deferredTools: () => tools }) }), toolNames: ['Read', 'ToolSearch'] };
    const out = await ToolSearchTool.run({ query: 'delegate' }, ctx);
    expect(out.isError).toBeFalsy();
    expect(String(out.content)).toContain('No deferred tool matches "delegate"');
    expect(String(out.content)).toContain('Delegate is not available to this agent. Do the step another way');
    expect(out.meta?.toolSearchMiss).toBe(true);
    const hit = await ToolSearchTool.run({ query: 'create github issue' }, ctx);
    expect(hit.meta?.toolSearchMiss).toBeUndefined();
    expect(hit.meta?.promoted).toContain('mcp__gh__create_issue');
  });
});

describe('deferred MCP schemas in requests', () => {
  const issue = { owner: 'o', repo: 'r', title: 'Bug' };
  const run = async (deferAbove: number) => {
    const t = await startTestEngine({
      script: [
        [{ tool: 'mcp__gh__create_issue', input: issue }],
        [{ tool: 'ToolSearch', input: { query: 'create github issue' } }],
        [{ tool: 'mcp__gh__create_issue', input: issue }],
        [{ text: 'done' }],
      ],
      approve: 'allow',
      overrides: { mcpServers: { gh: { command: 'bun', args: [SERVER] } }, mcp: { deferAbove } } as never,
    });
    const s = await t.engine.createSession({ title: 't', cwd: t.cwd, agent: 'general-purpose' });
    await t.run(s.id, 'open an issue');
    return { t, s };
  };

  test('only the built-ins and ToolSearch go out until a search loads tools, which are appended; the request is much smaller', async () => {
    const { t, s } = await run(30);
    try {
      const bodies = t.requests.map((r) => JSON.parse(r) as RequestBody);
      const names = (i: number) => (bodies[i].tools ?? []).map((x) => x.name);
      expect(names(0).some((n) => n.startsWith('mcp__'))).toBe(false);
      expect(names(0)).toContain('ToolSearch');
      expect(JSON.stringify(bodies[0].tools)).toContain('MCP tools loaded on demand: 45, from gh (45).');
      // a call before the search is refused with a note
      const results = toolResults(t.engine, s.id);
      expect(results[0].content).toContain('mcp__gh__create_issue is not loaded yet. Call ToolSearch with query "select:mcp__gh__create_issue" first');
      expect(results[1].content).toContain('5 tools loaded');
      expect(results[2].content).toContain('create_issue called with');
      // after the search: the same tools in the same order, then the loaded ones
      const before = names(1);
      const after = names(2);
      expect(after.slice(0, before.length)).toEqual(before);
      expect(after.slice(before.length)).toContain('mcp__gh__create_issue');
      expect(after.length - before.length).toBe(5);

      const { t: t2 } = await run(1_000);
      try {
        const all = JSON.parse(t2.requests[0]) as RequestBody;
        expect((all.tools ?? []).filter((x) => x.name.startsWith('mcp__'))).toHaveLength(45);
        const size = (b: RequestBody) => JSON.stringify(b.tools).length;
        // the MCP part: 45 schemas against the one ToolSearch tool that stands in for them
        const part = (b: RequestBody) => (b.tools ?? []).filter((x) => x.name.startsWith('mcp__') || x.name === 'ToolSearch').reduce((n, x) => n + JSON.stringify(x).length, 0);
        console.log(
          `first request tools: ${size(all)} -> ${size(bodies[0])} chars (~${Math.round((size(all) - size(bodies[0])) / 4)} tokens less); MCP part ${part(all)} -> ${part(bodies[0])} chars (${Math.round((1 - part(bodies[0]) / part(all)) * 100)}% less)`,
        );
        expect(part(bodies[0])).toBeLessThan(part(all) * 0.3);
        expect(t.requests[0].length).toBeLessThan(t2.requests[0].length - 10_000);
      } finally {
        await t2.close();
      }
    } finally {
      await t.close();
    }
  }, 60_000);
});
