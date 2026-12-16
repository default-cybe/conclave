/**
 * Per-model tok/s for the Next look (routes-next-speed.ts): ratio of sums over
 * the caller's replies with stream timing; 404 for an owner without ui.next.
 */
import { afterAll, expect, test } from 'bun:test';
import { startHub, type TestHub } from './helpers';

const hubs: TestHub[] = [];
afterAll(async () => {
  for (const h of hubs) await h.stop();
});

function seed(hub: TestHub, account = 'owner') {
  const db = hub.engine.repos.db;
  const now = Date.now();
  const sid = `ses_speed_${account}`;
  db.query(`INSERT INTO sessions (id, title, agent, model, mode, permission_mode, cwd, status, created_at, updated_at, account_id) VALUES (?, 't', 'assistant', 'm', 'agent', 'default', '~', 'idle', ?, ?, ?)`).run(sid, now, now, account);
  const msg = db.query(`INSERT INTO messages (id, session_id, seq, role, kind, content, model, usage, created_at) VALUES (?, ?, ?, ?, 'normal', '[]', ?, ?, ?)`);
  // 100 tokens in 1 s and 100 in 4 s: 40 tok/s as a ratio of sums (an average of rates would say 62.5)
  msg.run(`${sid}_1`, sid, 1, 'assistant', 'anthropic/a', JSON.stringify({ outputTokens: 100, inputTokens: 1, ttftMs: 500, streamMs: 1500 }), now);
  msg.run(`${sid}_2`, sid, 2, 'assistant', 'anthropic/a', JSON.stringify({ outputTokens: 100, inputTokens: 1, ttftMs: 0, streamMs: 4000 }), now);
  // no timing, an old row and a user message: not counted
  msg.run(`${sid}_3`, sid, 3, 'assistant', 'anthropic/a', JSON.stringify({ outputTokens: 999, inputTokens: 1 }), now);
  msg.run(`${sid}_4`, sid, 4, 'assistant', 'anthropic/a', JSON.stringify({ outputTokens: 999, inputTokens: 1, ttftMs: 0, streamMs: 10 }), now - 40 * 86_400_000);
  msg.run(`${sid}_5`, sid, 5, 'user', 'anthropic/a', JSON.stringify({ outputTokens: 999, ttftMs: 0, streamMs: 10 }), now);
}

test('an owner without ui.next gets 404', async () => {
  const hub = startHub();
  hubs.push(hub);
  expect((await hub.api('/api/next/model-speed')).status).toBe(404);
});

test('the owner with ui.next gets ratio-of-sums inputs per model, own sessions only', async () => {
  const hub = startHub({}, { ui: { theme: 'system', next: true } });
  hubs.push(hub);
  seed(hub);
  const res = await hub.api('/api/next/model-speed?days=30');
  expect(res.status).toBe(200);
  const body = (await res.json()) as { days: number; models: Array<{ model: string; tokens: number; genMs: number; calls: number; chats: number }> };
  expect(body.days).toBe(30);
  expect(body.models).toEqual([{ model: 'anthropic/a', tokens: 200, genMs: 5000, calls: 2, chats: 1 }]);
  expect(body.models[0].tokens / (body.models[0].genMs / 1000)).toBe(40);
});
