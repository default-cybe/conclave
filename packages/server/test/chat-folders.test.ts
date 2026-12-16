/**
 * Chat folders (routes-folders.ts): owner only with ui.next on, 404 for
 * everyone else; create, rename, file a chat, move it, reorder, delete keeps chats.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import type { Session } from '@conclave/core/types.ts';
import { startHub, type TestHub } from './helpers';

const now = Date.now();
const chat = (id: string): Session => ({
  id,
  title: id,
  agent: 'chat',
  model: 'anthropic/claude-sonnet-5-5',
  mode: 'agent',
  permissionMode: 'default',
  cwd: '~',
  device: 'local',
  status: 'idle',
  tags: [],
  pinned: false,
  archived: false,
  createdAt: now,
  updatedAt: now,
  stats: { messages: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
});

const hubs: TestHub[] = [];
afterAll(async () => {
  for (const h of hubs) await h.stop();
});

describe('chat folders', () => {
  test('a hub without ui.next answers 404 and /api/me has no next', async () => {
    const hub = startHub();
    hubs.push(hub);
    expect((await hub.api('/api/chat-folders')).status).toBe(404);
    expect((await (await hub.api('/api/me')).json()).next).toBeUndefined();
  });

  test('the owner with ui.next makes, fills, moves, orders and deletes folders', async () => {
    const hub = startHub({}, { ui: { theme: 'system', next: true } });
    hubs.push(hub);
    hub.engine.repos.sessions.insert(chat('ses_a'));
    hub.engine.repos.sessions.insert(chat('ses_b'));
    expect((await (await hub.api('/api/me')).json()).next).toBe(true);
    expect((await hub.api('/api/chat-folders', { method: 'POST', json: { name: ' ' } })).status).toBe(400);
    const a = await (await hub.api('/api/chat-folders', { method: 'POST', json: { name: 'Uni', color: 'teal' } })).json();
    const b = await (await hub.api('/api/chat-folders', { method: 'POST', json: { name: 'Homelab', icon: 'home' } })).json();
    expect(a.color).toBe('teal');
    expect((await hub.api(`/api/chat-folders/${a.id}`, { method: 'PATCH', json: { color: 'neon' } })).status).toBe(400);
    expect((await (await hub.api(`/api/chat-folders/${a.id}`, { method: 'PATCH', json: { name: 'CMU' } })).json()).name).toBe('CMU');
    await hub.api('/api/chat-folders/items/ses_a', { method: 'PUT', json: { folderId: a.id } });
    let list = await (await hub.api('/api/chat-folders/items/ses_a', { method: 'PUT', json: { folderId: b.id } })).json();
    // one folder per chat: the move takes it out of the first
    expect(list.find((f: { id: string }) => f.id === a.id).sessions).toEqual([]);
    expect(list.find((f: { id: string }) => f.id === b.id).sessions).toEqual(['ses_a']);
    expect((await hub.api('/api/chat-folders/items/nope', { method: 'PUT', json: { folderId: b.id } })).status).toBe(404);
    list = await (await hub.api('/api/chat-folders/order', { method: 'PUT', json: { ids: [b.id] } })).json();
    expect(list.map((f: { id: string }) => f.id)).toEqual([b.id, a.id]);
    expect((await hub.api(`/api/chat-folders/${b.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(hub.engine.repos.sessions.get('ses_a')).toBeDefined();
    expect((await (await hub.api('/api/chat-folders')).json()).map((f: { id: string }) => f.id)).toEqual([a.id]);
  });

  test('every write emits chatfolders.updated for the owner account only', async () => {
    const hub = startHub({}, { ui: { theme: 'system', next: true } });
    hubs.push(hub);
    hub.engine.repos.sessions.insert(chat('ses_e'));
    const seen: Array<{ type: string; accountId?: string; folders?: Array<{ id: string; sessions: string[] }> }> = [];
    const off = hub.engine.bus.on((e) => {
      const ev = ('event' in e ? e.event : e) as (typeof seen)[number];
      if (ev.type === 'chatfolders.updated') seen.push(ev);
    });
    const f = await (await hub.api('/api/chat-folders', { method: 'POST', json: { name: 'Uni' } })).json();
    await hub.api(`/api/chat-folders/${f.id}`, { method: 'PATCH', json: { name: 'CMU' } });
    await hub.api('/api/chat-folders/items/ses_e', { method: 'PUT', json: { folderId: f.id } });
    await hub.api('/api/chat-folders/order', { method: 'PUT', json: { ids: [f.id] } });
    await hub.api(`/api/chat-folders/${f.id}`, { method: 'DELETE' });
    off();
    expect(seen.length).toBe(5);
    expect(seen.every((e) => typeof e.accountId === 'string' && e.accountId.length > 0)).toBe(true);
    expect(seen[2].folders?.[0].sessions).toEqual(['ses_e']);
    expect(seen[4].folders).toEqual([]);
    // a GET writes nothing and says nothing
    await hub.api('/api/chat-folders');
    expect(seen.length).toBe(5);
  });

  test("another account's chat, a missing folder and a bad body are refused", async () => {
    const hub = startHub({}, { ui: { theme: 'system', next: true } });
    hubs.push(hub);
    hub.engine.repos.sessions.insert({ ...chat('ses_theirs'), accountId: 'acc_someone' });
    hub.engine.repos.sessions.insert(chat('ses_mine'));
    const f = await (await hub.api('/api/chat-folders', { method: 'POST', json: { name: 'Mine' } })).json();
    expect((await hub.api('/api/chat-folders/items/ses_theirs', { method: 'PUT', json: { folderId: f.id } })).status).toBe(404);
    expect((await hub.api('/api/chat-folders/items/ses_mine', { method: 'PUT', json: { folderId: 'cf_nope' } })).status).toBe(404);
    expect((await hub.api('/api/chat-folders/items/ses_mine', { method: 'PUT', json: {} })).status).toBe(400);
    expect((await hub.api('/api/chat-folders/cf_nope', { method: 'PATCH', json: { name: 'x' } })).status).toBe(404);
    expect((await hub.api('/api/chat-folders/cf_nope', { method: 'DELETE' })).status).toBe(404);
    expect((await hub.api('/api/chat-folders', { method: 'POST', json: { name: 'x'.repeat(61) } })).status).toBe(400);
    expect((await hub.api('/api/chat-folders/order', { method: 'PUT', json: { ids: [1] } })).status).toBe(400);
  });

  test('every route answers 404 to an owner without ui.next', async () => {
    const hub = startHub();
    hubs.push(hub);
    const calls: Array<[string, string, unknown?]> = [
      ['GET', '/api/chat-folders'],
      ['POST', '/api/chat-folders', { name: 'x' }],
      ['PUT', '/api/chat-folders/order', { ids: [] }],
      ['PATCH', '/api/chat-folders/cf_x', { name: 'x' }],
      ['DELETE', '/api/chat-folders/cf_x'],
      ['PUT', '/api/chat-folders/items/ses_x', { folderId: null }],
    ];
    for (const [method, path, json] of calls) expect((await hub.api(path, { method, ...(json ? { json } : {}) })).status).toBe(404);
  });
});
