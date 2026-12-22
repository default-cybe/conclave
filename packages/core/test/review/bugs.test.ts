/**
 * The Bug dashboard's store and agent tools (review/bugs.ts, tools/bugs.ts):
 * add, partial change, all or nothing, duplicates and account scope.
 *
 *   bun test packages/core/test/review/bugs.test.ts
 */
import { beforeEach, describe, expect, test } from 'bun:test';
import { builtinAgents } from '../../src/extensions/builtin-agents';
import { BugStore, ensureBugs } from '../../src/review/bugs';
import { openDb } from '../../src/storage/db';
import { builtinTools, filterTools } from '../../src/tools';
import { BugDeleteTool, BugListTool, BugSaveTool } from '../../src/tools/bugs';
import { fakeHost, makeCtx } from '../tools/helpers';

let mine: BugStore;
let theirs: BugStore;
beforeEach(() => {
  const db = openDb(':memory:');
  mine = new BugStore(db, 'owner');
  theirs = new BugStore(db, 'acct_alice');
});

const ctx = (bugs: BugStore) => makeCtx({ cwd: '/', host: fakeHost({ bugs }) });
const IDOR = { title: 'Invoice IDOR', target: 'Acme Invoices', status: 'to-report' as const };

describe('saving', () => {
  test('adds a bug with defaults, then a partial change keeps every other field', () => {
    const [b] = mine.save([{ ...IDOR, severity: 'high', cvss: 7.7, cwe: 'CWE-639', note: 'two tenants' }], 1000);
    expect(b).toEqual({ id: b.id, ...IDOR, vendor: '', severity: 'high', cvss: 7.7, cvssVector: '', cwe: 'CWE-639', ref: '', url: '', foundAt: '', reportedAt: '', reward: '', note: 'two tenants', createdAt: 1000, updatedAt: 1000 });
    mine.save([{ id: b.id, status: 'reported', reportedAt: '2026-12-22' }], 2000);
    expect(mine.list()).toEqual([{ ...b, status: 'reported', reportedAt: '2026-12-22', updatedAt: 2000 }]);
    mine.save([{ id: b.id, cvss: null, note: '' }]);
    expect(mine.get(b.id)).toMatchObject({ cvss: null, note: '', cwe: 'CWE-639' });
  });

  test('newest updated first', () => {
    const [a] = mine.save([{ ...IDOR, title: 'a' }], 1);
    mine.save([{ ...IDOR, title: 'b' }], 2);
    expect(mine.list().map((b) => b.title)).toEqual(['b', 'a']);
    mine.save([{ id: a.id, severity: 'low' }], 3);
    expect(mine.list().map((b) => b.title)).toEqual(['a', 'b']);
  });

  test('one bad item saves nothing, and the message names it', () => {
    const [old] = mine.save([IDOR]);
    const bad: Array<[Record<string, unknown>, string]> = [
      [{ title: 'No target', status: 'fixed' }, 'needs title, target and status'],
      [{ ...IDOR, title: 'x', status: 'won' }, 'status must be one of'],
      [{ ...IDOR, title: 'x', severity: 'bad' }, 'severity must be one of'],
      [{ ...IDOR, title: 'x', cwe: '639' }, 'CWE-639'],
      [{ ...IDOR, title: 'x', cvss: 10.1 }, 'from 0 to 10'],
      [{ ...IDOR, title: 'x', cvss: '7' }, 'from 0 to 10'],
      [{ ...IDOR, title: 'x', url: 'http://acme.example' }, 'https'],
      [{ ...IDOR, title: 'x', url: 'javascript:alert(1)' }, 'https'],
      [{ ...IDOR, title: 'x', reportedAt: '2026-02-30' }, 'reportedAt must be a date'],
      [{ ...IDOR, title: 'x', foundAt: 'today' }, 'foundAt must be a date'],
      [{ ...IDOR, title: 'x'.repeat(301) }, 'at most 300'],
      [{ ...IDOR, title: 'x', accountId: 'acct_alice' }, 'accountId is not a field'],
      [{ id: old.id, title: ' ' }, 'title must not be empty'],
      [{ id: old.id }, 'no field to change'],
      [{ id: 'bug_none', status: 'fixed' }, 'no bug with id bug_none'],
    ];
    for (const [item, why] of bad) {
      expect(() => mine.save([{ id: old.id, status: 'fixed' }, { ...IDOR, title: 'Good one' }, item])).toThrow(why);
      expect(() => mine.save([{ id: old.id, status: 'fixed' }, item])).toThrow(/^Bug 2.*Nothing was saved\.$/);
    }
    expect(mine.list()).toEqual([old]);
    for (const items of [[], undefined, Array(101).fill(IDOR)]) expect(() => mine.save(items)).toThrow('1 to 100');
  });

  test('a new bug with the title and target of an old one is refused with its id, case and spacing aside', () => {
    const [b] = mine.save([IDOR]);
    expect(() => mine.save([{ ...IDOR, title: '  invoice   idor ', target: 'ACME invoices' }])).toThrow(b.id);
    // twice in one call is the same mistake
    expect(() => mine.save([{ ...IDOR, title: 'New' }, { ...IDOR, title: 'new' }])).toThrow('already there');
    expect(mine.list()).toHaveLength(1);
    mine.save([{ ...IDOR, target: 'Acme Viewer' }]);
    expect(mine.list()).toHaveLength(2);
  });
});

describe('CVSS vector', () => {
  const V31 = 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N'; // 6.5
  const V40 = 'CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N'; // 7.1

  test('gives the score, and a new vector gives a new one', () => {
    const [b] = mine.save([{ ...IDOR, cvssVector: ` ${V31} ` }]);
    expect(mine.get(b.id)).toMatchObject({ cvss: 6.5, cvssVector: V31 });
    mine.save([{ id: b.id, cvssVector: V40, cvss: 7.1 }]);
    expect(mine.get(b.id)).toMatchObject({ cvss: 7.1, cvssVector: V40 });
    mine.save([{ id: b.id, status: 'reported' }]);
    expect(mine.get(b.id)).toMatchObject({ status: 'reported', cvss: 7.1, cvssVector: V40 });
    // without the vector the score is the owner's to set
    mine.save([{ id: b.id, cvssVector: '', cvss: 5 }]);
    expect(mine.get(b.id)).toMatchObject({ cvss: 5, cvssVector: '' });
  });

  test('a bad vector or a score that disagrees saves nothing, also against the stored vector', () => {
    expect(() => mine.save([{ ...IDOR, cvssVector: 'CVSS:3.1/AV:N' }])).toThrow('not a CVSS base vector');
    expect(() => mine.save([{ ...IDOR, cvssVector: V31, cvss: 9.8 }])).toThrow('which scores 6.5');
    expect(mine.list()).toEqual([]);
    const [b] = mine.save([{ ...IDOR, cvssVector: V31 }]);
    for (const cvss of [9.8, null]) expect(() => mine.save([{ id: b.id, cvss }])).toThrow('which scores 6.5');
    expect(mine.list()).toEqual([b]);
  });

  test('BugSave takes it and BugList shows it', async () => {
    expect((await BugSaveTool.run({ bugs: [{ ...IDOR, cvssVector: V31 }] }, ctx(mine))).isError).toBeFalsy();
    expect(JSON.parse((await BugListTool.run({}, ctx(mine))).content as string)).toMatchObject({ cvss: 6.5, cvssVector: V31 });
    expect(await BugSaveTool.run({ bugs: [{ ...IDOR, title: 'x', cvssVector: 'high' }] }, ctx(mine))).toMatchObject({ isError: true });
  });

  test('a table from before the column keeps its rows, and they can still be changed', () => {
    const db = openDb(':memory:');
    db.exec('ALTER TABLE bugs DROP COLUMN cvss_vector');
    db.exec("INSERT INTO bugs (id, account_id, title, target, status, cvss, created_at, updated_at) VALUES ('bug_old', 'owner', 'Old', 'Acme', 'reported', 7.7, 1, 1)");
    ensureBugs(db);
    ensureBugs(db);
    const store = new BugStore(db, 'owner');
    expect(store.list()).toMatchObject([{ id: 'bug_old', cvss: 7.7, cvssVector: '' }]);
    store.save([{ id: 'bug_old', status: 'fixed' }]);
    expect(store.get('bug_old')).toMatchObject({ status: 'fixed', cvss: 7.7, cvssVector: '' });
  });
});

test('another account cannot read, change or delete a bug, and may have its own with the same title', () => {
  const [b] = mine.save([IDOR]);
  expect(theirs.list()).toEqual([]);
  expect(theirs.get(b.id)).toBeUndefined();
  expect(() => theirs.save([{ id: b.id, status: 'closed' }])).toThrow('no bug with id');
  expect(theirs.remove(b.id)).toBeUndefined();
  theirs.save([IDOR]);
  expect(mine.list()).toEqual([b]);
});

describe('tools', () => {
  test('save returns ids and titles, list filters, delete removes one', async () => {
    const saved = await BugSaveTool.run({ bugs: [IDOR, { ...IDOR, title: 'Old banner', status: 'closed', cwe: 'CWE-200' }] }, ctx(mine));
    const [banner, idor] = mine.list();
    expect(saved.content).toBe(`Saved:\n- ${idor.id} Invoice IDOR\n- ${banner.id} Old banner`);
    expect((await BugListTool.run({ status: 'closed' }, ctx(mine))).content).toContain('Old banner');
    const hit = (await BugListTool.run({ query: 'cwe-200 BANNER' }, ctx(mine))).content as string;
    expect(JSON.parse(hit)).toMatchObject({ id: banner.id, title: 'Old banner', status: 'closed', cwe: 'CWE-200' });
    expect((await BugListTool.run({}, ctx(theirs))).content).toBe('No bugs match.');
    expect((await BugDeleteTool.run({ id: banner.id }, ctx(theirs))).isError).toBe(true);
    expect((await BugDeleteTool.run({ id: banner.id }, ctx(mine))).isError).toBeFalsy();
    expect(mine.list().map((b) => b.id)).toEqual([idor.id]);
  });

  test('a refused save is an error the agent can read', async () => {
    const r = await BugSaveTool.run({ bugs: [{ ...IDOR, cwe: 'IDOR' }] }, ctx(mine));
    expect(r).toMatchObject({ isError: true, content: 'Bug 1 (Invoice IDOR): cwe must look like CWE-639. Nothing was saved.' });
  });

  test('only the list is read-only; the security agent has all three loaded; an untrusted agent has none', () => {
    const names = ['BugList', 'BugSave', 'BugDelete'];
    expect(builtinTools().filter((t) => names.includes(t.name)).map((t) => [t.name, t.readOnly])).toEqual([['BugList', true], ['BugSave', false], ['BugDelete', false]]);
    const security = builtinAgents().find((a) => a.name === 'security')!;
    const has = filterTools(builtinTools(), { allow: security.tools, deny: security.disallowedTools }).map((t) => t.name);
    expect(names.filter((n) => has.includes(n) && !security.deferTools?.includes(n))).toEqual(names);
    expect(filterTools(builtinTools(), { untrusted: true }).filter((t) => names.includes(t.name))).toEqual([]);
  });
});
