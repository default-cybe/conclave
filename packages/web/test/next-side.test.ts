/**
 * The Next side panel's folder helpers (features/next/side/folders.ts) and
 * Assistant history: one folder per chat, moves, reorder, the right slot by
 * priority, drag data, and the list leaving filed chats out.
 */
import { describe, expect, test } from 'bun:test';
import type { Session } from '@conclave/core/types';
import type { ChatFolder } from '@conclave/core/client/folders';
import { filedIds, folderOf, folderRows, movedTo, reordered, sessionOfDrag } from '../src/features/next/side/folders';
import { assistantHistory } from '../src/features/next/side/AssistantHistory';

const NOW = new Date(2026, 9, 22, 15, 0).getTime();
const MIN = 60_000;

function s(id: string, p: Partial<Session> = {}): Session {
  return {
    id,
    title: id,
    agent: 'chat',
    kind: 'chat',
    model: 'anthropic/claude-sonnet-5-5',
    mode: 'agent',
    permissionMode: 'default',
    cwd: '~',
    device: 'local',
    status: 'idle',
    tags: [],
    pinned: false,
    archived: false,
    createdAt: NOW - 60 * MIN,
    updatedAt: NOW - 30 * MIN,
    stats: { messages: 2, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
    ...p,
  } as Session;
}

const folder = (id: string, sessions: string[]): ChatFolder => ({ id, name: id, position: 0, createdAt: 0, updatedAt: 0, sessions });

describe('folders', () => {
  const list = [folder('uni', ['a', 'b']), folder('lab', ['c'])];

  test('a chat moves to one folder only, newest first there', () => {
    const next = movedTo(list, 'c', 'uni');
    expect(next[0].sessions).toEqual(['c', 'a', 'b']);
    expect(next[1].sessions).toEqual([]);
    expect(folderOf(next, 'c')?.id).toBe('uni');
    expect(filedIds(movedTo(next, 'a', null))).toEqual(new Set(['c', 'b']));
  });

  test('reordered places an id and clamps', () => {
    expect(reordered(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(reordered(['a', 'b', 'c'], 'a', 99)).toEqual(['b', 'c', 'a']);
    expect(reordered(['a', 'b', 'c'], 'b', -3)).toEqual(['b', 'a', 'c']);
  });

  test('rows: newest first, archived and missing left out, right slot by priority, filter by title', () => {
    const sessions = {
      a: s('a', { title: 'Socket timeouts', updatedAt: NOW - 2 * MIN }),
      b: s('b', { title: 'MLFQ', status: 'running', agent: 'tutor', kind: undefined, updatedAt: NOW - 10 * MIN }),
      c: s('c', { status: 'error', updatedAt: NOW - 5 * MIN }),
      d: s('d', { archived: true }),
      w: s('w', { updatedAt: NOW - 50 * MIN }),
    };
    const rows = folderRows(folder('f', ['a', 'b', 'c', 'd', 'gone', 'w']), sessions, new Set(['w']), NOW);
    expect(rows.map((r) => r.id)).toEqual(['a', 'c', 'b', 'w']);
    expect(rows.map((r) => r.slot.text)).toEqual(['2m', 'Failed', 'Running', 'Needs you']);
    expect(rows[2].href).toBe('/s/b');
    expect(rows[0].href).toBe('/chat/a');
    expect(folderRows(folder('f', ['a', 'b']), sessions, new Set(), NOW, 'mlf').map((r) => r.id)).toEqual(['b']);
  });

  test('a drag names its chat by our own type or by the row link', () => {
    const dt = (m: Record<string, string>) => ({ getData: (t: string) => m[t] ?? '' });
    expect(sessionOfDrag(dt({ 'application/x-conclave-chat': 'c_1' }))).toBe('c_1');
    expect(sessionOfDrag(dt({ 'text/uri-list': 'http://hub/chat/c_2' }))).toBe('c_2');
    expect(sessionOfDrag(dt({ 'text/plain': 'http://hub/s/s_3?x=1' }))).toBe('s_3');
    expect(sessionOfDrag(dt({ 'text/plain': 'hello' }))).toBe('');
  });
});

describe('Assistant is one chat', () => {
  test('history is every Assistant conversation but the home thread, newest first', () => {
    const list = [
      s('home', { agent: 'assistant', kind: undefined, meta: { home: true }, updatedAt: NOW }),
      s('old', { agent: 'assistant', kind: undefined, updatedAt: NOW - 3 * MIN }),
      s('older', { agent: 'assistant', kind: undefined, updatedAt: NOW - 9 * MIN }),
      s('sub', { agent: 'assistant', kind: undefined, parentId: 'home' }),
      s('chat'),
    ];
    expect(assistantHistory(list).map((x) => x.id)).toEqual(['old', 'older']);
  });
});
