/**
 * The sidebar's sessions (lib/sidebar.ts, docs/design/SPEC.md 5.3): the mode's
 * conversations, Code by project, device or time, chats and the
 * assistant's by time; a row's device only when the list is not by device;
 * a project's + starting where its newest session is.
 */
import { describe, expect, test } from 'bun:test';
import type { Session } from '@conclave/core/types';
import type { ProjectDto } from '@conclave/core/client';
import type { GroupContext } from '../src/lib/grouping';
import { delegatedRows, modeSessions, sideGroups, sideListWord, timeBucket, NEW_WORDS, SIDE_SORT_WORDS, SIDE_SHOW_WORDS, type SideGroupBy } from '../src/lib/sidebar';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
// a fixed afternoon, so Today and Yesterday do not move with the clock
const NOW = new Date(2026, 9, 22, 15, 0).getTime();

function s(id: string, p: Partial<Session>): Session {
  return {
    id,
    title: id,
    agent: 'coder',
    model: 'anthropic/claude-sonnet-5-5',
    mode: 'agent',
    permissionMode: 'default',
    cwd: '~',
    device: 'local',
    status: 'idle',
    tags: [],
    pinned: false,
    archived: false,
    createdAt: NOW - 2 * HOUR,
    updatedAt: NOW - 30 * MIN,
    stats: { messages: 2, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
    ...p,
  };
}

const loc = (projectId: string, device: string, path: string) => ({ projectId, device, path, via: 'origin' as const, pinned: false });
const project = (id: string, name: string, locations: ProjectDto['locations']): ProjectDto => ({ id, name, identity: { gitRoots: [], remotes: [], shallow: false }, createdAt: 0, updatedAt: 0, locations });

const ctx: GroupContext = {
  projects: {
    prj_conclave: project('prj_conclave', 'conclave', [loc('prj_conclave', 'macbook', '/Users/kai/Developer/conclave'), loc('prj_conclave', 'arch', '/home/kai/code/conclave')]),
  },
  devices: {
    local: { id: 'local', name: 'madx', info: { home: '/root' } as never },
    macbook: { id: 'macbook', name: 'MacBook', info: { home: '/Users/kai' } as never },
    arch: { id: 'arch', name: 'arch-desktop', info: { home: '/home/kai' } as never },
  },
};

const sessions = [
  s('auth', { title: 'Move auth to jose', projectId: 'prj_conclave', device: 'arch', cwd: '/home/kai/code/conclave', updatedAt: NOW - 5 * MIN, status: 'running' }),
  s('list', { title: 'Group the list', projectId: 'prj_conclave', device: 'macbook', cwd: '/Users/kai/Developer/conclave', updatedAt: NOW - 3 * HOUR }),
  s('heap', { title: 'pwn 300', device: 'arch', cwd: '~/ctf/heapnote', updatedAt: NOW - 20 * MIN, status: 'waiting_approval' }),
  s('caddy', { title: 'Caddy or Traefik', device: 'local', cwd: '~', updatedAt: NOW - DAY - HOUR }),
  s('repo', { title: 'Fix the README', device: 'local', cwd: '/root/.conclave/worktrees/fix-readme', meta: { repo: { repo: 'kai/notes', branch: 'conclave/fix-readme', base: 'main' } }, updatedAt: NOW - 3 * DAY }),
  s('old', { title: 'Old session', device: 'macbook', cwd: '~/code/old', updatedAt: NOW - 20 * DAY }),
  // not places the owner went: a subagent, a workflow's agent, a routine run, archived
  s('child', { parentId: 'auth', updatedAt: NOW - MIN }),
  s('wf', { tags: ['workflow'], updatedAt: NOW - MIN }),
  s('routine', { routineId: 'r1', updatedAt: NOW - MIN }),
  s('cli', { agent: 'chat', title: 'Reply with exactly: ok', tags: ['cli-run'], updatedAt: NOW - MIN }),
  s('gone', { archived: true, updatedAt: NOW - MIN }),
  // the other modes
  s('chat1', { kind: 'chat', agent: 'chat', title: 'Caddy certs', updatedAt: NOW - 10 * MIN }),
  s('chat2', { kind: 'chat', agent: 'chat', title: 'Gift ideas', pinned: true, updatedAt: NOW - 40 * DAY }),
  s('asst', { agent: 'assistant', title: 'Plan my week', updatedAt: NOW - 2 * DAY }),
];

const titles = (g: { rows: Array<{ title: string }> }) => g.rows.map((r) => r.title);

describe('the mode', () => {
  test("each switch lists its own conversations, newest first, and only the owner's", () => {
    expect(modeSessions(sessions, 'code').map((x) => x.id)).toEqual(['auth', 'heap', 'list', 'caddy', 'repo', 'old']);
    expect(modeSessions(sessions, 'chat').map((x) => x.id)).toEqual(['chat1', 'chat2']);
    expect(modeSessions(sessions, 'assistant').map((x) => x.id)).toEqual(['asst']);
    expect(sideListWord('code')).toBe('Sessions');
    expect(NEW_WORDS.chat).toBe('New chat');
  });
});

describe('grouped by project', () => {
  const groups = sideGroups({ sessions, mode: 'code', by: 'project', ctx, now: NOW, waiting: new Set(['heap']) });

  test('one group per project across devices, newest group first; no folder goes last', () => {
    expect(groups.map((g) => g.label)).toEqual(['conclave', 'heapnote', 'kai/notes', 'old', 'No folder']);
    expect(titles(groups[0])).toEqual(['Move auth to jose', 'Group the list']);
  });

  test('a row is its title and a quiet state, no device', () => {
    expect(groups[0].rows[0]).toEqual({ id: 'auth', title: 'Move auth to jose', href: '/s/auth', state: 'running' });
    expect(groups[0].rows[1]).toEqual({ id: 'list', title: 'Group the list', href: '/s/list' });
    expect(groups[1].rows[0].state).toBe('waiting');
  });

  test("the + starts in the newest session's folder on its device, or its repository", () => {
    expect(groups[0].target).toEqual({ device: 'arch', cwd: '/home/kai/code/conclave' });
    expect(groups[0].projectId).toBe('prj_conclave');
    expect(groups[2].target).toEqual({ device: 'local', repo: 'kai/notes' });
    // no folder has no place to start in
    expect(groups[4].target).toBeUndefined();
  });
});

describe('grouped by device', () => {
  test('one group per device, and the rows leave the device out', () => {
    const groups = sideGroups({ sessions, mode: 'code', by: 'device', ctx, now: NOW });
    expect(groups.map((g) => g.label)).toEqual(['arch-desktop', 'MacBook', 'madx']);
    expect(titles(groups[0])).toEqual(['Move auth to jose', 'pwn 300']);
    expect(groups.flatMap((g) => g.rows).every((r) => r.device === undefined)).toBe(true);
    expect(groups.every((g) => g.target === undefined)).toBe(true);
  });
});

describe('grouped by time', () => {
  test('Today, Yesterday, This week, Older, with no device on Code rows', () => {
    const groups = sideGroups({ sessions, mode: 'code', by: 'time', ctx, now: NOW });
    expect(groups.map((g) => g.label)).toEqual(['Today', 'Yesterday', 'This week', 'Older']);
    expect(titles(groups[0])).toEqual(['Move auth to jose', 'pwn 300', 'Group the list']);
    expect(titles(groups[1])).toEqual(['Caddy or Traefik']);
    expect(titles(groups[2])).toEqual(['Fix the README']);
    expect(titles(groups[3])).toEqual(['Old session']);
    expect(groups[0].rows[0].device).toBeUndefined();
  });

  test('chats go by the chosen grouping too, pinned first, with no device', () => {
    const byTime = sideGroups({ sessions, mode: 'chat', by: 'time', ctx, now: NOW });
    expect(byTime.map((g) => g.label)).toEqual(['Pinned', 'Today']);
    expect(byTime[1].rows[0]).toEqual({ id: 'chat1', title: 'Caddy certs', href: '/chat/chat1' });
    // by project, chats with no project are under Chats
    expect(sideGroups({ sessions, mode: 'chat', by: 'project', ctx, now: NOW }).map((g) => g.label)).toEqual(['Pinned', 'Chats']);
  });

  test('a chat that finished after it was last opened is unread; seen since, it is not', () => {
    const list = [s('c_new', { kind: 'chat', meta: { doneAt: NOW - MIN, seenAt: NOW - HOUR } }), s('c_seen', { kind: 'chat', updatedAt: NOW - 40 * MIN, meta: { doneAt: NOW - HOUR, seenAt: NOW - MIN } })];
    const rows = sideGroups({ sessions: list, mode: 'chat', by: 'time', ctx, now: NOW })[0].rows;
    expect(rows.map((r) => [r.id, !!r.unread])).toEqual([
      ['c_new', true],
      ['c_seen', false],
    ]);
  });

  test('the assistant is one thread on top; older assistant conversations are under History', () => {
    const withHome = [...sessions, s('home', { agent: 'assistant', title: 'Assistant', pinned: true, meta: { home: true }, updatedAt: NOW - 3 * DAY })];
    const asst = sideGroups({ sessions: withHome, mode: 'assistant', by: 'device', ctx, now: NOW });
    expect(asst.map((g) => [g.key, titles(g)])).toEqual([
      ['home', ['Assistant']],
      ['history', ['Plan my week']],
    ]);
    expect(asst[1].label).toBe('History');
    // no home thread yet: the old ones still list, under History
    expect(sideGroups({ sessions, mode: 'assistant', by: 'time', ctx, now: NOW }).map((g) => g.label)).toEqual(['History']);
    expect(NEW_WORDS.assistant).not.toBe('New assistant chat');
  });

  test('the buckets follow the calendar', () => {
    const at = (d: number, h: number) => new Date(2026, 9, 22 - d, h, 0).getTime();
    expect(timeBucket(at(0, 0), NOW).key).toBe('today');
    expect(timeBucket(at(1, 23), NOW).key).toBe('yesterday');
    expect(timeBucket(at(1, 0), NOW).key).toBe('yesterday');
    expect(timeBucket(at(2, 23), NOW).key).toBe('week');
    expect(timeBucket(at(6, 0), NOW).key).toBe('week');
    expect(timeBucket(at(7, 23), NOW).key).toBe('older');
  });

  test('by device, Pinned first, then each device; the device, then the sort, as the owner asked', () => {
    const pinned = s('pin', { device: 'macbook', cwd: '~/code/pin', pinned: true, updatedAt: NOW - 30 * DAY });
    const groups = sideGroups({ sessions: [...sessions, pinned], mode: 'code', by: 'device', ctx, now: NOW });
    expect(groups.map((g) => g.label)).toEqual(['Pinned', 'arch-desktop', 'MacBook', 'madx']);
    expect(titles(groups[2])).toEqual(['Group the list', 'Old session']);
  });

  test('it lists at most the limit', () => {
    const many = Array.from({ length: 120 }, (_, i) => s(`m${i}`, { updatedAt: NOW - i * MIN }));
    const rows = sideGroups({ sessions: many, mode: 'code', by: 'time', ctx, now: NOW }).flatMap((g) => g.rows);
    expect(rows.length).toBe(80);
  });
});

// iPad ConclaveKit DrawerTests: sortOrdersEachGroupByActivityCreatedOrNameWithPinnedFirst,
// chatsGoUnderTheirProjectAndTheRestUnderChats, showKeepsUnreadActiveOrPinned, pinnedComeFirstWhateverTheGrouping
describe('Sort and group (as on the iPad)', () => {
  const at = (d: number, h: number) => new Date(2026, 9, d, h, 0).getTime();
  const T = new Date(2026, 9, 22, 18, 0).getTime();
  const chat = (id: string, updatedAt: number, p: Partial<Session> = {}) => s(id, { kind: 'chat', agent: 'chat', updatedAt, ...p });
  const ids = (g: Array<{ rows: Array<{ id: string }> }>) => g.flatMap((x) => x.rows.map((r) => r.id));

  test('sort orders each group by last activity, date created or name, pinned first', () => {
    const list = [
      chat('a', at(22, 9), { title: 'beta', createdAt: at(1, 9) }),
      chat('b', at(22, 8), { title: 'Alpha', createdAt: at(22, 7) }),
      // from before createdAt: counts its last activity
      chat('c', at(22, 7), { title: 'gamma', createdAt: 0 }),
      chat('p', at(10, 1), { title: 'zulu', pinned: true }),
    ];
    const of = (sort: 'activity' | 'created' | 'name') => ids(sideGroups({ sessions: list, mode: 'chat', by: 'project', sort, ctx, now: T }));
    expect(of('activity')).toEqual(['p', 'a', 'b', 'c']);
    expect(of('created')).toEqual(['p', 'b', 'c', 'a']);
    expect(of('name')).toEqual(['p', 'b', 'a', 'c']);
    // by time on created, a lands in Older; Today stays above Older whatever the sort
    const byTime = sideGroups({ sessions: list, mode: 'chat', by: 'time', sort: 'created', ctx, now: T });
    expect(byTime.map((g) => g.label)).toEqual(['Pinned', 'Today', 'Older']);
    expect(byTime[2].rows.map((r) => r.id)).toEqual(['a']);
    expect(sideGroups({ sessions: list, mode: 'chat', by: 'time', sort: 'name', ctx, now: T }).map((g) => g.label)).toEqual(['Pinned', 'Today']);
    expect(SIDE_SORT_WORDS).toEqual({ activity: 'Last activity', created: 'Date created', name: 'Name' });
  });

  test('by name the groups go A to Z, Chats last', () => {
    const g = sideGroups({ sessions, mode: 'code', by: 'project', sort: 'name', ctx, now: NOW });
    expect(g.map((x) => x.label)).toEqual(['conclave', 'heapnote', 'kai/notes', 'old', 'No folder']);
    expect(titles(g[0])).toEqual(['Group the list', 'Move auth to jose']);
    // the + still starts where the newest session is
    expect(g[0].target).toEqual({ device: 'arch', cwd: '/home/kai/code/conclave' });
  });

  test('chats go under their project and the rest under Chats', () => {
    const g = sideGroups({ sessions: [chat('in', at(22, 9), { projectId: 'prj_conclave' }), chat('loose', at(22, 10))], mode: 'chat', by: 'project', ctx, now: T });
    expect(g.map((x) => x.label)).toEqual(['conclave', 'Chats']);
    expect(g[0].rows.map((r) => r.id)).toEqual(['in']);
  });

  test('pinned come first whatever the grouping', () => {
    const list = [s('pinned', { cwd: '/srv/conclave', pinned: true, updatedAt: at(10, 9) }), s('today', { cwd: '/srv/conclave', updatedAt: at(22, 9) })];
    for (const by of ['project', 'device', 'time'] as SideGroupBy[]) {
      const g = sideGroups({ sessions: list, mode: 'code', by, ctx, now: T });
      expect(g[0].label).toBe('Pinned');
      expect(g[0].rows.map((r) => r.id)).toEqual(['pinned']);
      expect(ids(g.slice(1))).toEqual(['today']);
    }
  });

  test('Show keeps unread, running or waiting, or pinned', () => {
    const list = [
      chat('u', at(22, 9), { meta: { doneAt: 2, seenAt: 1 } }),
      chat('r', at(22, 8), { status: 'running' }),
      chat('w', at(22, 7)),
      chat('p', at(22, 6), { pinned: true }),
      chat('plain', at(22, 5)),
    ];
    const of = (show: 'all' | 'unread' | 'active' | 'pinned') => new Set(ids(sideGroups({ sessions: list, mode: 'chat', by: 'time', show, waiting: new Set(['w']), ctx, now: T })));
    expect(of('all').size).toBe(5);
    expect([...of('unread')]).toEqual(['u']);
    expect(of('active')).toEqual(new Set(['r', 'w']));
    expect([...of('pinned')]).toEqual(['p']);
    expect(SIDE_SHOW_WORDS).toEqual({ all: 'All', unread: 'Unread', active: 'Running or waiting', pinned: 'Pinned only' });
    // Delegated work follows Show too
    const job = s('job', { parentId: 'u', tags: ['delegated'], meta: { delegate: { to: 'code' } } });
    expect(delegatedRows({ sessions: [job], ctx, show: 'unread' })).toEqual([]);
    expect(delegatedRows({ sessions: [job], ctx }).map((r) => r.id)).toEqual(['job']);
  });
});
