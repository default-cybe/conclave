import { describe, expect, test } from 'bun:test';
import {
  classifyHttpError,
  classifyStreamError,
  isThinkingBoundError,
  isUnreadableImageError,
  isUnreadablePdfError,
  modelRefusal,
  nextMidnightIn,
  parseRateLimitHeaders,
  parseResetValue,
  parseRetryAfter,
  parseTextResetTime,
} from '../../src/providers/errors';
import { httpRequest, openStream, postJson } from '../../src/providers/http';

const NOW = Date.parse('2026-10-16T08:00:00Z');
const body = (o: unknown) => JSON.stringify(o);

describe('thinking bound to another prefix', () => {
  test('a 400 the request caused: bad_request, marked thinking_bound, never a refusal', () => {
    const e = classifyHttpError('cliproxy', 400, {}, body({ type: 'error', error: { type: 'invalid_request_error', message: 'messages.3.content.0: The block is bound to a different conversation' } }), NOW);
    expect(e.kind).toBe('bad_request');
    expect(isThinkingBoundError(e)).toBe(true);
    expect(modelRefusal(e)).toBeUndefined();
    expect(isThinkingBoundError(classifyHttpError('cliproxy', 400, {}, body({ error: { message: 'max_tokens too large' } }), NOW))).toBe(false);
  });
});

describe('modelRefusal', () => {
  const err = (status: number, o: unknown) => classifyHttpError('cliproxy', status, {}, body(o), NOW);
  test('a plan refusing one model', () => {
    expect(modelRefusal(err(404, { type: 'error', error: { type: 'not_found_error', message: 'model: claude-mythos-5-1' } }))).toBe('Your plan refused it (HTTP 404)');
    expect(modelRefusal(err(403, { type: 'error', error: { type: 'permission_error', message: 'Your organization does not have access to this model' } }))).toBe('Your plan refused it (HTTP 403)');
    expect(modelRefusal(err(400, { error: { message: 'claude-mythos-5-1 is not available on your plan' } }))).toBe('Your plan refused it (HTTP 400)');
  });
  test('not a refusal: a missing catalog entry, a sign-in, a limit', () => {
    expect(modelRefusal(err(400, { error: { message: 'unknown provider for model claude-mythos-5-1', type: 'invalid_request_error', code: 'model_not_found' } }))).toBeUndefined();
    expect(modelRefusal(err(403, { error: { type: 'permission_error', message: 'OAuth token has been revoked' } }))).toBeUndefined();
    expect(modelRefusal(err(429, { error: { type: 'rate_limit_error', message: 'model not available right now' } }))).toBeUndefined();
  });
});

describe('retry hints', () => {
  test('retry-after seconds, HTTP date and retry-after-ms', () => {
    expect(parseRetryAfter({ 'retry-after': '20' }, NOW)).toBe(20_000);
    expect(parseRetryAfter({ 'Retry-After': new Date(NOW + 5000).toUTCString() }, NOW)).toBe(5000);
    expect(parseRetryAfter({ 'retry-after-ms': '1500', 'retry-after': '9' }, NOW)).toBe(1500);
  });

  test('reset values: RFC3339, epoch seconds, Go durations', () => {
    expect(parseResetValue('2026-10-16T08:01:00Z', NOW)).toBe(NOW + 60_000);
    expect(parseResetValue('1792137600', NOW)).toBe(1_792_137_600_000);
    expect(parseResetValue('6m0s', NOW)).toBe(NOW + 360_000);
    expect(parseResetValue('20ms', NOW)).toBe(NOW + 20);
    expect(parseResetValue('1h2m3.5s', NOW)).toBe(NOW + 3_723_500);
  });

  test('text reset times assume Beijing time without an offset', () => {
    expect(parseTextResetTime('Your limit will reset at 2026-10-16 18:32:10', NOW)).toBe(Date.parse('2026-10-16T18:32:10+08:00'));
    expect(parseTextResetTime('Resets at 2026-10-16 13:42:07 (+02:00)', NOW)).toBe(Date.parse('2026-10-16T13:42:07+02:00'));
    expect(parseTextResetTime('reset at 2026-10-16T09:00:00Z', NOW)).toBe(Date.parse('2026-10-16T09:00:00Z'));
  });

  test('next midnight in Pacific time', () => {
    const t = nextMidnightIn('America/Los_Angeles', NOW);
    // 08:00Z is 01:00 PDT, so midnight is 23 hours later.
    expect(t).toBe(NOW + 23 * 3_600_000);
  });
});

describe('classifyHttpError', () => {
  test('429 with retry-after is a short, retryable rate limit', () => {
    const e = classifyHttpError('anthropic', 429, { 'retry-after': '20' }, body({ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }), NOW);
    expect(e.kind).toBe('rate_limit');
    expect(e.retryAfterMs).toBe(20_000);
    expect(e.resetAt).toBeUndefined();
    expect(e.retryable).toBe(true);
    expect(e.status).toBe(429);
  });

  test('Anthropic exhausted window reset header', () => {
    const e = classifyHttpError(
      'anthropic',
      429,
      {
        'anthropic-ratelimit-tokens-limit': '1000',
        'anthropic-ratelimit-tokens-remaining': '0',
        'anthropic-ratelimit-tokens-reset': '2026-10-16T08:00:30Z',
        'anthropic-ratelimit-requests-remaining': '10',
        'anthropic-ratelimit-requests-reset': '2026-10-16T08:05:00Z',
      },
      body({ error: { type: 'rate_limit_error', message: 'rate limited' } }),
      NOW,
    );
    expect(e.kind).toBe('rate_limit');
    expect(e.retryAfterMs).toBe(30_000);
  });

  test('OpenAI x-ratelimit-reset duration over 90s sets resetAt', () => {
    const e = classifyHttpError(
      'openai',
      429,
      { 'x-ratelimit-remaining-tokens': '0', 'x-ratelimit-limit-tokens': '30000', 'x-ratelimit-reset-tokens': '6m0s' },
      body({ error: { message: 'Rate limit reached for gpt-5.5 on tokens per min', type: 'tokens', code: 'rate_limit_exceeded' } }),
      NOW,
    );
    expect(e.kind).toBe('rate_limit');
    expect(e.retryAfterMs).toBe(360_000);
    expect(e.resetAt).toBe(NOW + 360_000);
    expect(e.retryable).toBe(false);
  });

  test('OpenAI "try again in" message', () => {
    const e = classifyHttpError('openai', 429, {}, body({ error: { message: 'Please try again in 1.5s.', code: 'rate_limit_exceeded' } }), NOW);
    expect(e.retryAfterMs).toBe(1500);
  });

  test('OpenAI insufficient_quota is quota', () => {
    const e = classifyHttpError('openai', 429, {}, body({ error: { message: 'You exceeded your current quota', type: 'insufficient_quota', code: 'insufficient_quota' } }), NOW);
    expect(e.kind).toBe('quota');
  });

  test('Gemini RetryInfo and per-day quota', () => {
    const short = classifyHttpError(
      'google',
      429,
      {},
      body({
        error: {
          code: 429,
          status: 'RESOURCE_EXHAUSTED',
          message: 'You exceeded your current quota, please check your plan and billing details.',
          details: [
            { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel' }] },
            { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '37s' },
          ],
        },
      }),
      NOW,
    );
    expect(short.kind).toBe('rate_limit');
    expect(short.retryAfterMs).toBe(37_000);

    const daily = classifyHttpError(
      'google',
      429,
      {},
      body([
        {
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'Quota exceeded',
            details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }],
          },
        },
      ]),
      NOW,
    );
    expect(daily.kind).toBe('quota');
    expect(daily.resetAt).toBe(NOW + 23 * 3_600_000);
  });

  test('Z.ai 1308 plan window with reset time', () => {
    const e = classifyHttpError(
      'zai',
      429,
      {},
      body({ type: 'error', error: { code: '1308', message: 'Usage limit reached for 5 hour. Your limit will reset at 2026-10-16 18:32:10' } }),
      NOW,
    );
    expect(e.kind).toBe('quota');
    expect(e.resetAt).toBe(Date.parse('2026-10-16T18:32:10+08:00'));
    expect(e.retryAfterMs).toBe(e.resetAt! - NOW);
  });

  test('Z.ai weekly limit with next_flush_time field', () => {
    const flush = Date.parse('2026-10-20T00:00:00Z');
    const e = classifyHttpError('zai', 429, {}, body({ error: { code: 1310, message: 'Weekly/Monthly Limit Exhausted.', next_flush_time: flush } }), NOW);
    expect(e.kind).toBe('quota');
    expect(e.resetAt).toBe(flush);
  });

  test('Z.ai concurrency and overload codes', () => {
    expect(classifyHttpError('zai', 429, {}, body({ error: { code: '1302', message: 'High concurrency' } }), NOW).kind).toBe('rate_limit');
    expect(classifyHttpError('zai', 429, {}, body({ error: { code: '1305', message: 'Service overloaded' } }), NOW).kind).toBe('overloaded');
    expect(classifyHttpError('zai', 400, {}, body({ error: { code: '1261', message: 'Prompt exceeds max length' } }), NOW).kind).toBe('context_length');
  });

  test('Claude subscription window rejected via unified headers', () => {
    const reset = Math.floor((NOW + 2 * 3_600_000) / 1000);
    const e = classifyHttpError(
      'anthropic',
      429,
      { 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-representative-claim': 'five_hour', 'anthropic-ratelimit-unified-reset': String(reset) },
      body({ error: { type: 'rate_limit_error', message: 'limit' } }),
      NOW,
    );
    expect(e.kind).toBe('quota');
    expect(e.code).toBe('plan_window');
    expect(e.resetAt).toBe(reset * 1000);
  });

  test('overloaded, server, auth', () => {
    expect(classifyHttpError('a', 529, {}, body({ error: { type: 'overloaded_error', message: 'Overloaded' } })).kind).toBe('overloaded');
    expect(classifyHttpError('a', 503, {}, 'Service Unavailable').kind).toBe('overloaded');
    // a 529 that says come back in 12 hours is a usage limit with its reset
    const long = classifyHttpError('a', 529, { 'retry-after': '43199' }, body({ error: { type: 'overloaded_error', message: 'Overloaded' } }), NOW);
    expect([long.kind, long.resetAt]).toEqual(['rate_limit', NOW + 43_199_000]);
    expect(classifyHttpError('a', 500, {}, 'boom').kind).toBe('server');
    expect(classifyHttpError('a', 502, {}, '<html>bad gateway</html>').kind).toBe('server');
    expect(classifyHttpError('a', 401, {}, body({ error: { type: 'authentication_error', message: 'invalid x-api-key' } })).kind).toBe('auth');
    expect(classifyHttpError('a', 403, {}, body({ error: { type: 'permission_error', message: 'no' } })).kind).toBe('auth');
  });

  test('context length detection on 400', () => {
    expect(classifyHttpError('anthropic', 400, {}, body({ error: { type: 'invalid_request_error', message: 'prompt is too long: 250000 tokens > 200000 maximum' } })).kind).toBe(
      'context_length',
    );
    expect(classifyHttpError('openai', 400, {}, body({ error: { message: 'too long', code: 'context_length_exceeded' } })).kind).toBe('context_length');
    expect(
      classifyHttpError('google', 400, {}, body({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).' } }))
        .kind,
    ).toBe('context_length');
    expect(classifyHttpError('anthropic', 400, {}, body({ error: { type: 'invalid_request_error', message: 'messages: field required' } })).kind).toBe('bad_request');
  });

  test('Anthropic low credit balance is quota', () => {
    const e = classifyHttpError('anthropic', 400, {}, body({ error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }));
    expect(e.kind).toBe('quota');
  });
});

describe('httpRequest timeout', () => {
  test('an error or JSON body that never ends is cut off by the timeout, not read for ever', async () => {
    const server = Bun.serve({
      port: 0,
      fetch: (req) => {
        const body = new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{"error":')) });
        return new Response(body, { status: new URL(req.url).pathname === '/err' ? 500 : 200, headers: { 'content-type': 'application/json' } });
      },
    });
    try {
      const opts = { provider: 'p', timeoutMs: 300 };
      const t0 = Date.now();
      await expect(httpRequest(`${server.url}err`, {}, opts)).rejects.toThrow('no response after');
      await expect(postJson(`${server.url}ok`, {}, {}, opts)).rejects.toThrow('no response after');
      expect(Date.now() - t0).toBeLessThan(5_000);
    } finally {
      server.stop(true);
    }
  });
});

describe('openStream', () => {
  test('a body the caller already serialized is sent as it is, not encoded twice', async () => {
    let sent: unknown;
    const fetch = async (_: string | URL | Request, init?: RequestInit) => {
      sent = init?.body;
      return new Response('', { headers: { 'content-type': 'text/event-stream' } });
    };
    await openStream('http://x/v1', {}, '{"a":1}', { provider: 'p', fetch });
    expect(sent).toBe('{"a":1}');
    await openStream('http://x/v1', {}, { a: 1 }, { provider: 'p', fetch });
    expect(sent).toBe('{"a":1}');
  });
});

describe('classifyStreamError', () => {
  test('maps mid-stream error types', () => {
    expect(classifyStreamError('anthropic', { type: 'overloaded_error', message: 'Overloaded' }).kind).toBe('overloaded');
    expect(classifyStreamError('openai', { code: 'rate_limit_exceeded', message: 'slow' }).kind).toBe('rate_limit');
    expect(classifyStreamError('openai', { code: 'server_error', message: 'oops' }).kind).toBe('server');
  });

  test('a permanent code under the generic Responses envelope is a 400, never retried', () => {
    const e = classifyStreamError('openai', { type: 'error', code: 'unsupported_parameter', message: 'Unsupported parameter: x' });
    expect(e.status).toBe(400);
    expect(e.kind).toBe('bad_request');
    expect(e.retryable).toBe(false);
    for (const code of ['missing_required_parameter', 'invalid_type', 'unknown_parameter']) {
      const v = classifyStreamError('openai', { type: 'error', code, message: 'bad request' });
      expect([code, v.status, v.retryable]).toEqual([code, 400, false]);
    }
    expect(classifyStreamError('openai', { type: 'error', code: 'context_length_exceeded', message: 'too long' }).kind).toBe('context_length');
    // a code nobody documents still falls back to a retryable 500
    expect(classifyStreamError('openai', { type: 'error', code: 'mystery', message: 'huh' }).retryable).toBe(true);
  });

  test('plan and quota limits mid-stream are limits, not server errors', () => {
    // Codex (ChatGPT plans)
    const codex = classifyStreamError('cliproxy', { type: 'usage_limit_reached', message: 'The usage limit has been reached', resets_in_seconds: 3600 });
    expect(codex.kind).toBe('quota');
    expect(codex.status).toBe(429);
    expect(classifyStreamError('cliproxy', { type: 'usage_not_included', message: 'Upgrade to use this model' }).kind).toBe('quota');
    // Gemini
    expect(classifyStreamError('google', { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Resource has been exhausted' }).kind).toBe('rate_limit');
    // Z.ai business codes
    expect(classifyStreamError('zai', { code: '1302', message: 'High concurrency' }).kind).toBe('rate_limit');
    expect(classifyStreamError('zai', { code: 1308, message: 'Usage limit reached for 5 hour' }).kind).toBe('quota');
    expect(classifyStreamError('zai', { code: '1310', message: 'Weekly limit exhausted' }).kind).toBe('quota');
  });

  test('Codex limit types on a non-429 status and Gemini RESOURCE_EXHAUSTED off 429 are limits', () => {
    expect(classifyHttpError('cliproxy', 400, {}, body({ error: { type: 'usage_not_included', message: 'not in plan' } }), NOW).kind).toBe('quota');
    expect(classifyHttpError('cliproxy', 429, {}, body({ error: { type: 'usage_limit_reached', message: 'The usage limit has been reached' } }), NOW).kind).toBe('quota');
    expect(classifyHttpError('google', 400, {}, body({ error: { code: 400, status: 'RESOURCE_EXHAUSTED', message: 'quota' } }), NOW).kind).toBe('rate_limit');
  });
});

describe('parseRateLimitHeaders', () => {
  test('Anthropic API and subscription windows', () => {
    const w = parseRateLimitHeaders(
      'anthropic',
      new Headers({
        'anthropic-ratelimit-requests-limit': '50',
        'anthropic-ratelimit-requests-remaining': '40',
        'anthropic-ratelimit-requests-reset': '2026-10-16T08:01:00Z',
        'anthropic-ratelimit-unified-5h-utilization': '0.42',
        'anthropic-ratelimit-unified-5h-reset': String(Math.floor(NOW / 1000) + 3600),
        'anthropic-ratelimit-unified-7d-utilization': '0.1',
      }),
      NOW,
    );
    const req = w.find((x) => x.name === 'requests')!;
    expect(req).toMatchObject({ limit: 50, remaining: 40, resetsAt: NOW + 60_000 });
    expect(req.usedPercent).toBeCloseTo(20);
    expect(w.find((x) => x.name === '5h')).toMatchObject({ usedPercent: 42, resetsAt: NOW + 3_600_000 });
    expect(w.find((x) => x.name === '7d')?.usedPercent).toBeCloseTo(10);
  });

  test('OpenAI windows', () => {
    const w = parseRateLimitHeaders(
      'openai',
      {
        'x-ratelimit-limit-requests': '500',
        'x-ratelimit-remaining-requests': '499',
        'x-ratelimit-reset-requests': '120ms',
        'x-ratelimit-limit-tokens': '30000',
        'x-ratelimit-remaining-tokens': '15000',
        'x-ratelimit-reset-tokens': '1m30s',
      },
      NOW,
    );
    expect(w.find((x) => x.name === 'requests')).toMatchObject({ limit: 500, remaining: 499, resetsAt: NOW + 120 });
    expect(w.find((x) => x.name === 'tokens')).toMatchObject({ usedPercent: 50, resetsAt: NOW + 90_000 });
  });

  test('no headers, no windows', () => {
    expect(parseRateLimitHeaders('x', new Headers({ 'content-type': 'text/event-stream' }))).toEqual([]);
  });
});

describe('a PDF the API could not open', () => {
  const anthropic = (message: string) => JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message } });
  test('Anthropic, CLIProxyAPI wrapping it, and OpenAI: a bad request marked pdf_unreadable, so no other account or model', () => {
    const direct = classifyHttpError('cliproxy', 400, undefined, anthropic('messages.12.content.7.pdf.source.base64.data: The PDF specified was not valid.'));
    expect(direct.kind).toBe('bad_request');
    expect(direct.code).toBe('pdf_unreadable');
    expect(isUnreadablePdfError(direct)).toBe(true);
    expect(isUnreadableImageError(direct)).toBe(false);
    // CLIProxyAPI's Vertex route puts the upstream body inside the message
    const wrapped = classifyHttpError('cliproxy', 400, undefined, anthropic(anthropic('messages.2.content.7.pdf.source.base64.data: The PDF specified was not valid.')));
    expect(isUnreadablePdfError(wrapped)).toBe(true);
    const openai = classifyHttpError('openai', 400, undefined, JSON.stringify({ error: { message: "Invalid file data: 'messages[1].content[0].file.file_data'.", type: 'invalid_request_error' } }));
    expect(isUnreadablePdfError(openai)).toBe(true);
    expect(isUnreadablePdfError(classifyHttpError('cliproxy', 400, undefined, anthropic('Could not process image')))).toBe(false);
    expect(isUnreadablePdfError(classifyHttpError('cliproxy', 400, undefined, anthropic('max_tokens too large')))).toBe(false);
  });
});
