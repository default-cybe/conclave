import { afterAll, describe, expect, test } from 'bun:test';
import { OpenAIProvider } from '../../src/providers/openai';
import { readSignature, tagSignature } from '../../src/providers/signatures';
import { wireToolName } from '../../src/providers/tool-names';
import type { ChatRequest, StreamEvent } from '../../src/providers/types';
import type { ProviderConfig } from '../../src/config/schema';
import { collect, doneOf, expectReject, jsonResponse, mockServer, routedFetch, sseResponse, type SseItem } from './mock';

const chunk = (delta: Record<string, unknown>, extra: Record<string, unknown> = {}): SseItem => ({
  data: { id: 'chatcmpl-1', model: 'deepseek-v4-pro', choices: [{ index: 0, delta, finish_reason: null }], ...extra },
});
const finish = (reason: string): SseItem => ({ data: { id: 'chatcmpl-1', choices: [{ index: 0, delta: {}, finish_reason: reason }] } });
const usage = (u: Record<string, unknown>): SseItem => ({ data: { id: 'chatcmpl-1', choices: [], usage: u } });

const longName = 'mcp__filesystem_server_with_a_long_name__read_multiple_files_with_metadata_and_more';

const scenarios: Record<string, SseItem[]> = {
  text: [
    chunk({ role: 'assistant', reasoning_content: 'Think ' }),
    chunk({ reasoning_content: 'hard.' }),
    chunk({ content: 'Hi' }),
    chunk({ content: ' there' }),
    finish('stop'),
    usage({
      prompt_tokens: 100,
      completion_tokens: 20,
      prompt_tokens_details: { cached_tokens: 40 },
      completion_tokens_details: { reasoning_tokens: 5 },
    }),
    'data: [DONE]\n\n',
  ],
  parallel: [
    chunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'Read', arguments: '' } }] }),
    chunk({ tool_calls: [{ index: 1, id: 'call_b', type: 'function', function: { name: 'LONG', arguments: '{"x"' } }] }),
    chunk({ tool_calls: [{ index: 0, function: { arguments: '{"path":"a' } }] }),
    chunk({ tool_calls: [{ index: 1, function: { arguments: ':2}' } }] }),
    chunk({ tool_calls: [{ index: 0, function: { arguments: '.ts"}' } }] }),
    finish('tool_calls'),
    'data: [DONE]\n\n',
  ],
  // Some servers reuse index 0 for every call and send whole arguments.
  reuse: [
    chunk({ tool_calls: [{ index: 0, id: 'call_1', function: { name: 'Read', arguments: '{"path":"a"}' } }] }),
    chunk({ tool_calls: [{ index: 0, id: 'call_2', function: { name: 'Read', arguments: '{"path":"b"}' } }] }),
    finish('stop'),
    'data: [DONE]\n\n',
  ],
  midstream: [chunk({ content: 'partial' }), { data: { error: { message: 'Provider returned error', code: 502 } } }],
  // a call opened, then a clean EOF with no finish_reason
  toolstart: [chunk({ tool_calls: [{ index: 0, id: 'call_x', type: 'function', function: { name: 'Read', arguments: '' } }] })],
  noargs: [chunk({ tool_calls: [{ index: 0, id: 'call_y', type: 'function', function: { name: 'Read', arguments: '' } }] }), finish('tool_calls'), 'data: [DONE]\n\n'],
  // text, then a clean EOF with no finish_reason
  textcut: [chunk({ content: 'half an ans' })],
  // a server that ends with [DONE] but never sends a finish_reason
  textdone: [chunk({ content: 'whole answer' }), 'data: [DONE]\n\n'],
};

const server = mockServer((req, body) => {
  const url = new URL(req.url);
  if (url.pathname.endsWith('/models')) {
    return jsonResponse({
      data: [
        { id: 'gpt-5.5' },
        { id: 'text-embedding-3-small' },
        { id: 'whisper-1' },
        { id: 'gpt-5.4-mini' },
        { id: 'gpt-realtime' },
      ],
    });
  }
  if (url.pathname.endsWith('/embeddings')) {
    return jsonResponse({ data: body.input.map((_: string, i: number) => ({ index: i, embedding: [i, i + 0.5] })).reverse() });
  }
  if (url.pathname.endsWith('/responses')) {
    return sseResponse([
      { data: { type: 'response.created', response: { id: 'resp_1', model: body.model } } },
      { data: { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'msg_1' } } },
      { data: { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 0, delta: 'via responses' } },
      { data: { type: 'response.completed', response: { usage: { input_tokens: 3, output_tokens: 2 } } } },
    ]);
  }
  const scenario = (body.messages.at(-1)?.content as string) ?? 'text';
  if (scenario === 'quota') {
    return jsonResponse({ error: { message: 'You exceeded your current quota', type: 'insufficient_quota', code: 'insufficient_quota' } }, 429);
  }
  return sseResponse(scenarios[scenario] ?? scenarios.text, {
    chunk: 9,
    headers: { 'x-ratelimit-limit-requests': '100', 'x-ratelimit-remaining-requests': '99', 'x-ratelimit-reset-requests': '600ms' },
  });
});
afterAll(() => server.stop());

function compat(extra: Partial<ProviderConfig> = {}) {
  return new OpenAIProvider({ id: 'deepseek', config: { type: 'openai', baseUrl: `${server.url}/v1`, ...extra }, apiKey: 'sk-ds' });
}
function official() {
  return new OpenAIProvider({ id: 'openai', config: { type: 'openai', baseUrl: 'https://api.openai.com/v1' }, apiKey: 'sk-oa', fetch: routedFetch(server.url) });
}
const ask = (text: string, over: Partial<ChatRequest> = {}): ChatRequest => ({
  model: 'deepseek-v4-pro',
  system: [{ text: 'sys one' }, { text: 'sys two' }],
  messages: [{ role: 'user', content: [{ type: 'text', text }] }],
  ...over,
});

describe('OpenAIProvider streaming', () => {
  test('text, reasoning_content and usage with cached and reasoning tokens', async () => {
    const events = await collect(compat().stream(ask('text')));
    expect(events[0]).toEqual({ type: 'start', id: 'chatcmpl-1', model: 'deepseek-v4-pro' });
    expect(events[1]).toMatchObject({ type: 'rate_limit' });
    expect(events.filter((e) => e.type === 'thinking_delta').map((e: any) => e.text)).toEqual(['Think ', 'hard.']);
    const done = doneOf(events);
    expect(done.content[0]).toMatchObject({ type: 'thinking', thinking: 'Think hard.' });
    expect(readSignature((done.content[0] as any).signature)).toEqual({ kind: 'openai-chat', model: 'deepseek-v4-pro', payload: '' });
    expect(done.content[1]).toEqual({ type: 'text', text: 'Hi there' });
    expect(done.stopReason).toBe('end_turn');
    expect(done.usage).toEqual({ inputTokens: 60, outputTokens: 20, cacheReadTokens: 40, reasoningTokens: 5 });

    const req = server.requests.at(-1)!;
    expect(req.path).toBe('/v1/chat/completions');
    expect(req.headers.authorization).toBe('Bearer sk-ds');
    expect(req.body.stream_options).toEqual({ include_usage: true });
    expect(req.body.messages[0]).toEqual({ role: 'system', content: 'sys one\n\nsys two' });
    expect(req.body.messages[1]).toEqual({ role: 'user', content: 'text' });
  });

  test('parallel tool calls accumulate by index; id only in the first chunk; long names map back', async () => {
    const tools = [
      { name: 'Read', description: 'read', inputSchema: { type: 'object' } },
      { name: longName, description: 'long', inputSchema: { type: 'object' } },
    ];
    // The mock sends "LONG" as the wire name; swap in the real shortened name.
    const wire = wireToolName(longName);
    scenarios.parallel[1] = chunk({ tool_calls: [{ index: 1, id: 'call_b', type: 'function', function: { name: wire, arguments: '{"x"' } }] });
    const events = await collect(compat().stream(ask('parallel', { tools })));
    const req = server.requests.at(-1)!;
    expect(req.body.tools[1].function.name).toBe(wire);
    expect(wire.length).toBeLessThanOrEqual(64);

    const starts = events.filter((e) => e.type === 'tool_use_start') as Array<Extract<StreamEvent, { type: 'tool_use_start' }>>;
    expect(starts.map((s) => [s.id, s.name])).toEqual([
      ['call_a', 'Read'],
      ['call_b', longName],
    ]);
    const done = doneOf(events);
    expect(done.stopReason).toBe('tool_use');
    expect(done.content).toEqual([
      { type: 'tool_use', id: 'call_a', name: 'Read', input: { path: 'a.ts' } },
      { type: 'tool_use', id: 'call_b', name: longName, input: { x: 2 } },
    ]);
  });

  test('index reuse with different ids gives separate calls', async () => {
    const done = doneOf(await collect(compat().stream(ask('reuse', { tools: [{ name: 'Read', description: 'r', inputSchema: { type: 'object' } }] }))));
    expect(done.content).toEqual([
      { type: 'tool_use', id: 'call_1', name: 'Read', input: { path: 'a' } },
      { type: 'tool_use', id: 'call_2', name: 'Read', input: { path: 'b' } },
    ]);
    expect(done.stopReason).toBe('tool_use');
  });

  test('error chunk mid-stream', async () => {
    const err = await expectReject(collect(compat().stream(ask('midstream'))));
    expect(err.kind).toBe('server');
  });

  test('a tool call cut by a clean EOF before finish_reason is a network error, never a tool_use', async () => {
    const tools = [{ name: 'Read', description: 'read', inputSchema: { type: 'object' as const } }];
    const err = await expectReject(collect(compat().stream(ask('toolstart', { tools }))));
    expect(err.kind).toBe('network');
  });

  test('text cut by a clean EOF before finish_reason is a network error, never an end_turn', async () => {
    const err = await expectReject(collect(compat().stream(ask('textcut'))));
    expect(err.kind).toBe('network');
    // [DONE] still ends a text reply on servers that send no finish_reason
    expect(doneOf(await collect(compat().stream(ask('textdone'))))).toMatchObject({ stopReason: 'end_turn', content: [{ type: 'text', text: 'whole answer' }] });
  });

  test('a complete call with empty arguments still runs', async () => {
    const tools = [{ name: 'Read', description: 'read', inputSchema: { type: 'object' as const } }];
    const done = doneOf(await collect(compat().stream(ask('noargs', { tools }))));
    expect(done.stopReason).toBe('tool_use');
    expect(done.content).toEqual([{ type: 'tool_use', id: 'call_y', name: 'Read', input: {} }]);
  });

  test('HTTP 429 insufficient_quota', async () => {
    const err = await expectReject(collect(compat().stream(ask('quota'))));
    expect(err.kind).toBe('quota');
  });
});

describe('Gemini 3 behind Chat Completions', () => {
  test('the thought signature on a call comes back with it; a call from another model gets the skip value', async () => {
    scenarios.geminiCall = [
      chunk({ tool_calls: [{ index: 0, id: 'call_g', type: 'function', function: { name: 'Read', arguments: '{"file_path":"a"}' }, extra_content: { google: { thought_signature: 'SIG-G' } } }] }),
      finish('tool_calls'),
      'data: [DONE]\n\n',
    ];
    const tools = [{ name: 'Read', description: 'read', inputSchema: { type: 'object' } }];
    const done = doneOf(await collect(compat().stream(ask('geminiCall', { model: 'gemini-3-flash-preview', tools }))));
    const call = done.content[0] as any;
    expect(readSignature(call.signature)).toEqual({ kind: 'openai-chat', model: 'gemini-3-flash-preview', payload: 'SIG-G' });

    const turn = (model: string, from: any) =>
      compat().buildBody({
        model,
        system: [],
        tools,
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'go' }] },
          { role: 'assistant', content: [from, { ...from, id: 'call_h' }] },
          { role: 'user', content: [{ type: 'tool_result', toolUseId: from.id, content: 'a' }, { type: 'tool_result', toolUseId: 'call_h', content: 'a' }] },
        ],
      }) as any;
    const own = turn('gemini-3-flash-preview', call).messages[1].tool_calls;
    expect(own[0].extra_content).toEqual({ google: { thought_signature: 'SIG-G' } });
    // a call another model made: the first call of the turn gets Google's documented skip value
    const moved = turn('gemini-3-flash-preview', { type: 'tool_use', id: 'call_c', name: 'Read', input: {} }).messages[1].tool_calls;
    expect(moved[0].extra_content).toEqual({ google: { thought_signature: 'skip_thought_signature_validator' } });
    expect(moved[1].extra_content).toBeUndefined();
    // other models never get the field
    expect(turn('deepseek-v4-pro', call).messages[1].tool_calls[0].extra_content).toBeUndefined();
  });
});

describe('OpenAIProvider request mapping', () => {
  test('tool results become tool messages; images follow in a user message', () => {
    // set to see images: the catalog has DeepSeek V4 Pro as text only
    const body = compat({ modelOverrides: { 'deepseek-v4-pro': { vision: true } } }).buildBody({
      model: 'deepseek-v4-pro',
      system: [],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'look' }] },
        {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'mine', signature: tagSignature('openai-chat', 'deepseek-v4-pro') },
            { type: 'thinking', thinking: 'other model', signature: tagSignature('openai-chat', 'kimi-k3') },
            { type: 'text', text: 'Taking a screenshot.' },
            { type: 'tool_use', id: 'call_1', name: longName, input: { a: 1 } },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              toolUseId: 'call_1',
              content: [
                { type: 'text', text: 'shot taken' },
                { type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' },
              ],
            },
            { type: 'text', text: 'what do you see?' },
          ],
        },
        { role: 'user', content: [{ type: 'tool_result', toolUseId: 'call_x', content: 'boom', isError: true }] },
      ],
    }) as any;
    const m = body.messages;
    expect(m[1]).toEqual({
      role: 'assistant',
      content: 'Taking a screenshot.',
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: wireToolName(longName), arguments: '{"a":1}' } }],
      reasoning_content: 'mine',
    });
    expect(m[2]).toEqual({ role: 'tool', tool_call_id: 'call_1', content: 'shot taken' });
    expect(m[3]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'Images returned by tool call call_1:' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
        { type: 'text', text: 'what do you see?' },
      ],
    });
    expect(m[4]).toEqual({ role: 'tool', tool_call_id: 'call_x', content: 'Error: boom' });
  });

  test('image sizes: over 8000 px a side is a note for any model; over 20 images, over 3000 px only for Claude', () => {
    const be32 = (n: number) => [n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
    const png = (w: number, h: number) =>
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...be32(w), ...be32(h), 8, 6, 0, 0, 0]).toString('base64');
    const small = { type: 'image' as const, mediaType: 'image/png', data: png(800, 600) };
    const cliproxy = new OpenAIProvider({
      id: 'cliproxy',
      config: { type: 'openai', baseUrl: 'http://127.0.0.1:8317/v1', modelOverrides: { 'claude-opus-5-5': { vision: true }, 'gpt-6.1-sol': { vision: true } } },
    });
    // the big one is a tool result's image (a Read of a full-page screenshot), the rest are attachments
    const tool = (model: string, w: number, h: number, smalls: number) => {
      const { messages } = cliproxy.buildBody({
        model,
        system: [],
        messages: [
          { role: 'user', content: Array.from({ length: smalls }, () => small) },
          { role: 'assistant', content: [{ type: 'tool_use', id: 'call_1', name: 'Read', input: { file_path: 'shot.png' } }] },
          { role: 'user', content: [{ type: 'tool_result', toolUseId: 'call_1', content: [{ type: 'image', mediaType: 'image/png', data: png(w, h) }] }] },
        ],
      }) as any;
      return messages.slice(messages.findIndex((m: any) => m.role === 'tool'));
    };
    const kept = (w: number, h: number) => [
      { role: 'tool', tool_call_id: 'call_1', content: '(image output follows)' },
      { role: 'user', content: [{ type: 'text', text: 'Images returned by tool call call_1:' }, { type: 'image_url', image_url: { url: `data:image/png;base64,${png(w, h)}` } }] },
    ];
    const note = (why: string) => [{ role: 'tool', tool_call_id: 'call_1', content: `[image (image/png) left out: ${why}; ask for a smaller copy]` }];
    for (const model of ['claude-opus-5-5', 'gpt-6.1-sol']) {
      expect(tool(model, 1280, 8100, 0)).toEqual(note('too large (1280x8100), over 8000 px a side'));
      expect(tool(model, 1280, 8000, 0)).toEqual(kept(1280, 8000));
    }
    expect(tool('claude-opus-5-5', 3100, 100, 20)).toEqual(note('too large (3100x100) for a request with more than 20 images'));
    expect(tool('claude-opus-5-5', 3100, 100, 19)).toEqual(kept(3100, 100));
    expect(tool('gpt-6.1-sol', 3100, 100, 20)).toEqual(kept(3100, 100));
    // a 13 MB screenshot (3840x2160, under 8000 px) is a note for any model: cliproxy's "image exceeds 10 MB maximum"
    const huge = png(3840, 2160) + 'A'.repeat(13_048_560);
    for (const model of ['claude-opus-5-5', 'gpt-6.1-sol']) {
      const { messages } = cliproxy.buildBody({ model, system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'see' }, { type: 'image', mediaType: 'image/png', data: huge }] }] }) as any;
      expect(JSON.stringify(messages)).toContain('left out: too large (12.4 MB), over 5.0 MB an image');
      expect(JSON.stringify(messages)).not.toContain('AAAA');
    }
  });

  test('official OpenAI: max_completion_tokens, prompt_cache_key, reasoning_effort, no temperature for reasoning models', () => {
    const body = official().buildBody({ ...ask('x'), model: 'gpt-5.5', maxTokens: 500, cacheKey: 'sess-1', temperature: 0.3, thinking: { effort: 'high' } }) as any;
    expect(body.max_completion_tokens).toBe(500);
    expect(body.max_tokens).toBeUndefined();
    expect(body.prompt_cache_key).toBe('sess-1');
    expect(body.reasoning_effort).toBe('high');
    expect(body.temperature).toBeUndefined();
  });

  test('compatible servers: max_tokens, no prompt_cache_key, vendor reasoning switch', () => {
    const body = compat().buildBody({ ...ask('x'), maxTokens: 500, cacheKey: 'sess-1', temperature: 0.3, thinking: { effort: 'low' } }) as any;
    expect(body.max_tokens).toBe(500);
    expect(body.max_completion_tokens).toBeUndefined();
    expect(body.prompt_cache_key).toBeUndefined();
    // config.promptCacheKey is for the Responses route only: Chat Completions through CLIProxyAPI reaches Gemini, GLM, Kiro and Copilot too
    expect((compat({ promptCacheKey: true }).buildBody({ ...ask('x'), cacheKey: 'sess-1' }) as any).prompt_cache_key).toBeUndefined();
    expect(body.temperature).toBe(0.3);
    expect(body.reasoning_effort).toBe('low');
    const router = new OpenAIProvider({ id: 'openrouter', config: { type: 'openai', baseUrl: 'https://openrouter.ai/api/v1' } });
    expect((router.buildBody({ ...ask('x'), model: 'anthropic/claude-sonnet-5.5', thinking: { budgetTokens: 3000 } }) as any).reasoning).toEqual({ max_tokens: 3000 });
    // a budget that would eat the reply leaves max(16K, 25%) of max_tokens for it
    expect((router.buildBody({ ...ask('x'), model: 'anthropic/claude-sonnet-5.5', maxTokens: 32_000, thinking: { budgetTokens: 30_000 } }) as any).reasoning).toEqual({ max_tokens: 16_000 });
  });

  test('Z.ai coding endpoint: thinking off is said, on keeps reasoning across tool loops, long tool lists go whole', () => {
    const zai = new OpenAIProvider({ id: 'zai', config: { type: 'openai', baseUrl: 'https://api.z.ai/api/coding/paas/v4' }, apiKey: 'k' });
    const glm = (over: Partial<ChatRequest>) => zai.buildBody({ ...ask('x'), model: 'glm-5.3', ...over }) as any;
    expect(glm({ thinking: { off: true } }).thinking).toEqual({ type: 'disabled' });
    expect(glm({ thinking: { effort: 'high' } }).thinking).toEqual({ type: 'enabled', clear_thinking: false });
    const tools = Array.from({ length: 51 }, (_, i) => ({ name: `T${i}`, description: 'd', inputSchema: { type: 'object' } }));
    const body = glm({ tools });
    expect(body.tools).toHaveLength(51);
    expect(body.tools.every((t: any) => t.type === 'function' && t.function.name)).toBe(true);
    expect(JSON.stringify(body)).not.toContain('cache_control');
    const ds = new OpenAIProvider({ id: 'deepseek', config: { type: 'openai', baseUrl: 'https://api.deepseek.com/v1' }, apiKey: 'k' });
    expect((ds.buildBody({ ...ask('x'), thinking: { effort: 'high' } }) as any).thinking).toEqual({ type: 'enabled' });
  });

  test('Z.ai: unset thinking (titles, memory, small model calls) is sent as disabled', () => {
    for (const baseUrl of ['https://api.z.ai/api/coding/paas/v4', 'https://open.bigmodel.cn/api/paas/v4']) {
      const zai = new OpenAIProvider({ id: 'zai', config: { type: 'openai', baseUrl }, apiKey: 'k' });
      expect((zai.buildBody({ ...ask('x'), model: 'glm-5.3' }) as any).thinking).toEqual({ type: 'disabled' });
    }
    // elsewhere unset stays unset
    expect((compat().buildBody({ ...ask('x'), model: 'glm-5.3' }) as any).thinking).toBeUndefined();
  });

  test('Z.ai Coding Plan: a newer GLM the plan lists joins the set list; a failed read changes nothing', async () => {
    const list = async (answer: () => Response | Promise<Response>) => {
      const fetch = (async () => answer()) as never;
      const zai = new OpenAIProvider({ id: 'zai', config: { type: 'openai', baseUrl: 'https://api.z.ai/api/coding/paas/v4', subscription: 'zai-coding', models: ['glm-5.4', 'glm-5.3'] }, apiKey: 'k', fetch });
      return (await zai.listModels()).map((m) => m.id);
    };
    expect(await list(() => Response.json({ data: [{ id: 'glm-5.5' }, { id: 'glm-5.4' }, { id: 'cogview-4' }] }))).toEqual(['glm-5.4', 'glm-5.3', 'glm-5.5']);
    expect(await list(() => new Response('no', { status: 401 }))).toEqual(['glm-5.4', 'glm-5.3']);
    // an endpoint that hangs gives the set list too, long before the registry's own 15 s
    expect(await list(() => new Promise(() => {}))).toEqual(['glm-5.4', 'glm-5.3']);
  }, 5_000);

  test('Z.ai structured output: json_object, schema in the system prompt', () => {
    const zai = new OpenAIProvider({ id: 'zai', config: { type: 'openai', baseUrl: 'https://api.z.ai/api/coding/paas/v4' }, apiKey: 'k' });
    const schema = { type: 'object', properties: { title: { type: 'string' } } };
    const body = zai.buildBody({ ...ask('x'), model: 'glm-5.3', responseSchema: schema }) as any;
    expect(body.response_format).toEqual({ type: 'json_object' });
    const system = body.messages.filter((m: any) => m.role === 'system').map((m: any) => JSON.stringify(m.content)).join('\n');
    expect(system).toContain('Reply with only JSON that matches this schema');
    expect(system).toContain('\\"title\\"');
  });

  test('tool_choice and response_format', () => {
    const body = compat().buildBody({
      ...ask('x'),
      tools: [{ name: 'A', description: 'a', inputSchema: { type: 'object' } }],
      toolChoice: 'any',
      responseSchema: { type: 'object' },
    }) as any;
    expect(body.tool_choice).toBe('required');
    expect(body.response_format.type).toBe('json_schema');
  });
});

describe('OpenAIProvider routing, models and embeddings', () => {
  test('Responses-only models on api.openai.com go to /responses', async () => {
    const done = doneOf(await collect(official().stream({ ...ask('x'), model: 'gpt-5.3-codex' })));
    expect(server.requests.at(-1)!.path).toBe('/v1/responses');
    expect(done.content).toEqual([{ type: 'text', text: 'via responses' }]);
  });

  test('listModels filters non-chat models on OpenAI', async () => {
    const models = await official().listModels();
    expect(models.map((m) => m.id)).toEqual(['gpt-5.5', 'gpt-5.4-mini']);
    expect(models[0]).toMatchObject({ ref: 'openai/gpt-5.5', inputPrice: 5 });
  });

  test('embed keeps input order', async () => {
    expect(await compat().embed(['a', 'b', 'c'], 'text-embedding-3-small')).toEqual([
      [0, 0.5],
      [1, 1.5],
      [2, 2.5],
    ]);
  });
});
