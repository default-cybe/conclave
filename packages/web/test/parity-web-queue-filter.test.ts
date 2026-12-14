/**
 * Web parity with the iPad (#465, #488): Filter this list narrows the
 * sidebar in place (iPad Drawer.groups and Drawer.delegated), and Edit on a
 * queued message takes it off and puts its words in the box after what is
 * there (iPad ChatModel.unqueue).
 *
 *   cd packages/web && bun test test/parity-web-queue-filter.test.ts
 */
import { beforeEach, expect, test } from 'bun:test';
import type { QueuedMessage, Session } from '@conclave/core/types';
import { ApiError } from '@conclave/core/client';
import { api, connectClient } from '../src/lib/api';
import { delegatedRows, sideGroups } from '../src/lib/sidebar';
import { applyEvent, removeQueued, stopLive, useHub } from '../src/store/store';
import { appendDraft } from '../src/features/chat/util';

const NOW = new Date(2026, 11, 14, 15, 0).getTime();

function s(id: string, p: Partial<Session> = {}): Session {
  return { id, title: id, agent: 'code', kind: 'session', model: 'm', mode: 'agent', permissionMode: 'default', cwd: '/home/kai/work/conclave', device: 'local', status: 'idle', tags: [], pinned: false, archived: false, createdAt: NOW - 1000, updatedAt: NOW - 1000, stats: { messages: 2, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 }, ...p };
}

const ctx = { projects: {}, devices: { mac: { id: 'mac', name: 'MacBook' } } } as unknown as Parameters<typeof sideGroups>[0]['ctx'];
const ids = (query: string, sessions: Session[], by: 'time' | 'device' = 'time') => sideGroups({ sessions, mode: 'code', by, ctx, now: NOW, query }).flatMap((g) => g.rows.map((r) => r.id));

test('the filter keeps titles that have it, any case; for a session its agent or folder too', () => {
  const list = [s('Fix auth'), s('Write docs', { cwd: '/srv/website', agent: 'writer' })];
  expect(ids('AUTH', list)).toEqual(['Fix auth']);
  expect(ids('website', list)).toEqual(['Write docs']);
  expect(ids('writer', list)).toEqual(['Write docs']);
  expect(ids('  ', list).sort()).toEqual(['Fix auth', 'Write docs']);
  expect(ids('nothing', list)).toEqual([]);
});

test("a chat matches by its title only; a device's name finds its sessions, Today does not", () => {
  const chats = [s('Plan trip', { kind: 'chat', agent: 'chat', cwd: '~' })];
  expect(sideGroups({ sessions: chats, mode: 'chat', by: 'time', ctx, now: NOW, query: 'chat' })).toEqual([]);
  const list = [s('a', { device: 'mac' }), s('b')];
  expect(ids('macbook', list, 'device')).toEqual(['a']);
  expect(ids('today', list)).toEqual([]);
});

test('the filter looks past the row limit', () => {
  const many = Array.from({ length: 90 }, (_, i) => s(`row ${i}`, { updatedAt: NOW - i * 1000 }));
  expect(ids('row 89', many)).toEqual(['row 89']);
});

test('Delegated work keeps rows whose title, who and where, or origin has it', () => {
  const parent = s('Capstone', { kind: 'chat', agent: 'chat' });
  const job = s('Run tests', { parentId: parent.id, meta: { delegate: { to: 'code' } } });
  const rows = (query: string) => delegatedRows({ sessions: [parent, job], ctx, query }).map((r) => r.id);
  expect(rows('')).toEqual(['Run tests']);
  expect(rows('run')).toEqual(['Run tests']);
  expect(rows('capstone')).toEqual(['Run tests']);
  expect(rows('zzz')).toEqual([]);
});

test('Edit puts the words alone in an empty box, else on a new line after them', () => {
  expect(appendDraft('', 'next')).toBe('next');
  expect(appendDraft('mine', 'next')).toBe('mine\nnext');
});

let seq = 0;
const q = (id: string): QueuedMessage => ({ id, text: id, at: 1, whenBusy: 'queue' });
beforeEach(() => stopLive());

test('removeQueued says what happened, so Edit fills the box only when it came off', async () => {
  await connectClient({ baseUrl: 'http://hub.test', token: 't' });
  applyEvent({ type: 'session.queue', sessionId: 's1', queue: [q('a'), q('b'), q('c')], seq: ++seq, ts: 1 } as Parameters<typeof applyEvent>[0]);
  let fail: Error | undefined;
  Object.assign(api(), { unqueue: async () => (fail ? Promise.reject(fail) : { ok: true }) });
  expect(await removeQueued('s1', 'a')).toBe('removed');
  fail = new ApiError(409, 'That message has started.');
  expect(await removeQueued('s1', 'b')).toBe('started');
  fail = new ApiError(500, 'Could not reach the hub.');
  expect(await removeQueued('s1', 'c')).toBe('failed');
  expect(useHub.getState().queues.s1.map((x) => x.id)).toEqual(['c']);
});
