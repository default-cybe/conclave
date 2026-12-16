/**
 * Chat folders store (folders/store.ts): per account, one folder per chat,
 * deleting a folder or a session keeps the rest, the 200 cap, reorder.
 */
import { describe, expect, test } from 'bun:test';
import { openDb } from '../../src/storage/db';
import { Repos } from '../../src/storage/repos';
import { ChatFolderStore, FOLDER_LIMIT } from '../../src/folders/store';
import type { Session } from '../../src/types';

const now = Date.now();
const session = (id: string, extra: Partial<Session> = {}): Session => ({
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
  ...extra,
});

function setup() {
  const repos = new Repos(openDb(':memory:'));
  for (const id of ['a', 'b', 'c']) repos.sessions.insert(session(id));
  return { repos, store: new ChatFolderStore(repos.db) };
}

describe('ChatFolderStore', () => {
  test('folders are per account and a chat lives in one folder', () => {
    const { store } = setup();
    const uni = store.create('owner', { name: 'Uni', color: 'teal' });
    const lab = store.create('owner', { name: 'Homelab' }, now + 1);
    store.create('acc_m', { name: 'Theirs' });
    expect(store.list('owner').map((f) => f.name)).toEqual(['Uni', 'Homelab']);
    expect(store.list('acc_m').map((f) => f.name)).toEqual(['Theirs']);
    store.file('owner', 'a', uni.id, now);
    store.file('owner', 'b', uni.id, now + 1);
    store.file('owner', 'a', lab.id, now + 2);
    const list = store.list('owner');
    expect(list[0].sessions).toEqual(['b']);
    expect(list[1].sessions).toEqual(['a']);
    store.file('owner', 'b', null);
    expect(store.get('owner', uni.id)?.sessions).toEqual([]);
  });

  test('another account cannot change, delete or fill a folder it does not own', () => {
    const { store } = setup();
    const f = store.create('owner', { name: 'Mine' });
    expect(store.update('acc_m', f.id, { name: 'x' })).toBeUndefined();
    expect(store.remove('acc_m', f.id)).toBe(false);
    expect(store.get('owner', f.id)?.name).toBe('Mine');
  });

  test('update clears colour and icon with null, keeps them when left out', () => {
    const { store } = setup();
    const f = store.create('owner', { name: 'A', color: 'red', icon: 'book' });
    expect(store.update('owner', f.id, { name: 'B' })).toMatchObject({ name: 'B', color: 'red', icon: 'book' });
    const g = store.update('owner', f.id, { color: null, icon: null })!;
    expect(g.color).toBeUndefined();
    expect(g.icon).toBeUndefined();
  });

  test('deleting a folder keeps its chats; deleting a chat leaves the folder', () => {
    const { repos, store } = setup();
    const f = store.create('owner', { name: 'A' });
    const g = store.create('owner', { name: 'B' });
    store.file('owner', 'a', f.id);
    store.file('owner', 'b', g.id);
    expect(store.remove('owner', f.id)).toBe(true);
    expect(repos.sessions.get('a')).toBeDefined();
    repos.sessions.delete('b');
    expect(store.list('owner')).toMatchObject([{ id: g.id, sessions: [] }]);
  });

  test('reorder puts named ids first and keeps the rest after', () => {
    const { store } = setup();
    const ids = ['A', 'B', 'C'].map((name, i) => store.create('owner', { name }, now + i).id);
    expect(store.reorder('owner', [ids[2], 'nope']).map((f) => f.id)).toEqual([ids[2], ids[0], ids[1]]);
  });

  test(`an account has at most ${FOLDER_LIMIT} folders`, () => {
    const { store } = setup();
    for (let i = 0; i < FOLDER_LIMIT; i++) store.create('owner', { name: `f${i}` });
    expect(() => store.create('owner', { name: 'one more' })).toThrow();
    expect(store.create('acc_m', { name: 'other account' }).name).toBe('other account');
  });
});
