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
});
