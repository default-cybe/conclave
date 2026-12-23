/**
 * `conclave review` against a stand-in for the two client calls
 * (reviewFindings, saveReviewNote): paging, grouping, trace, compare and note.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError, type ReviewRow } from '@conclave/core/client/index.ts';
import { REVIEW_NOTE_MAX } from '@conclave/core/client/review.ts';
import { parseArgs } from '../src/args';
import { compareRows, fetchRows, groupProjects, readInput, runReview, type ReviewApi } from '../src/commands/review';

let n = 0;
const row = (o: Partial<ReviewRow>): ReviewRow => ({
  id: `f${++n}`,
  sessionId: 's1',
  sessionTitle: 'First pass',
  device: 'laptop',
  cwd: '/code/app',
  createdAt: 1_700_000_000_000,
  title: 'SQL injection',
  state: 'confirmed',
  location: 'src/db.ts:12',
  summary: '',
  note: '',
  fix: '',
  revision: 1,
  ...o,
});

/** Pages of `size` rows, newest first, with sessionId filtering like the hub. */
function fake(rows: ReviewRow[], size = 100) {
  const calls: Array<{ cursor?: string; sessionId?: string }> = [];
  const saved: Array<{ id: string; body: { note: string; fix: string; revision: number } }> = [];
  const api: ReviewApi = {
    async reviewFindings(opts = {}) {
      calls.push(opts);
      const all = rows.filter((r) => !opts.sessionId || r.sessionId === opts.sessionId);
      const start = Number(opts.cursor ?? 0);
      const end = start + size;
      return { items: all.slice(start, end), ...(end < all.length ? { next: String(end) } : {}) };
    },
    async saveReviewNote(id, body) {
      const r = rows.find((x) => x.id === id)!;
      if (body.revision !== r.revision) throw new ApiError(409, 'stale');
      saved.push({ id, body });
      Object.assign(r, body, { revision: r.revision + 1 });
      return r;
    },
    // s0 is a session and a project with nothing found yet
    async getSession(id) {
      if (id !== 's0') throw new ApiError(404, 'not found');
      return { id, device: 'laptop', cwd: '/code/clean' } as never;
    },
    async securityProjects() {
      return { items: [{ device: 'laptop', cwd: '/code/clean' }] } as never;
    },
  };
  return { api, calls, saved };
}

let stdout = '';
const write = process.stdout.write.bind(process.stdout);
beforeEach(() => {
  stdout = '';
  process.stdout.write = ((s: string) => ((stdout += s), true)) as typeof process.stdout.write;
});
afterEach(() => {
  process.stdout.write = write;
});
const run = (api: ReviewApi, argv: string[]) => runReview(parseArgs(['review', ...argv]), api);

describe('fetchRows', () => {
  test('one page unless all; all follows the cursor; a repeated cursor stops', async () => {
    const rows = Array.from({ length: 5 }, () => row({}));
    const f = fake(rows, 2);
    expect(await fetchRows(f.api)).toMatchObject({ truncated: true, items: rows.slice(0, 2) });
    expect((await fetchRows(f.api, { all: true })).items).toHaveLength(5);
    const loop: ReviewApi = { ...f.api, reviewFindings: async () => ({ items: [row({})], next: 'same' }) };
    expect(await fetchRows(loop, { all: true })).toMatchObject({ truncated: true });
  });
});

describe('groupProjects', () => {
  test('device + folder is the project; locations are the assets', () => {
    const g = groupProjects([row({}), row({ sessionId: 's2', state: 'partial' }), row({ location: '' }), row({ device: 'server' }), row({ cwd: '/code/other' })]);
    expect(g).toHaveLength(3);
    expect(g[0]).toMatchObject({ device: 'laptop', cwd: '/code/app', sessions: 2, counts: { confirmed: 2, partial: 1, refuted: 0 }, noLocation: 1 });
    expect(g[0].assets).toEqual([{ location: 'src/db.ts:12', findings: 2, states: ['confirmed', 'partial'] }]);
  });
});

describe('compareRows', () => {
  test('matches title and location; repeats and untitled are not matched; missing is only missing', () => {
    const a = [row({}), row({ title: 'XSS', location: 'a.tsx' }), row({ title: 'Dup', location: 'x' }), row({ title: 'Dup', location: 'x' }), row({ title: ' ' })];
    const b = [row({ sessionId: 's2', title: 'sql  INJECTION', state: 'refuted' }), row({ sessionId: 's2', title: 'Dup', location: 'x' }), row({ sessionId: 's2', title: 'SSRF', location: 'b.ts' })];
    const c = compareRows(a, b);
    expect(c.both.map((x) => [x.a.state, x.b.state])).toEqual([['confirmed', 'refuted']]);
    expect(c.onlyA.map((x) => x.title)).toEqual(['XSS']);
    expect(c.onlyB.map((x) => x.title)).toEqual(['SSRF']);
    expect(c.ambiguous.map((x) => x.title).sort()).toEqual([' ', 'Dup', 'Dup', 'Dup']);
  });
});

describe('conclave review', () => {
  test('ls filters, JSON says when pages were left', async () => {
    const f = fake([row({ title: 'A' }), row({ title: 'B', state: 'refuted' }), row({ title: 'C', device: 'server' })], 2);
    await run(f.api, ['--state', 'refuted']);
    expect(stdout).toContain('B');
    expect(stdout).not.toContain('SQL');
    expect(stdout).toContain('--all reads every page');
    stdout = '';
    await run(f.api, ['ls', '--device', 'server', '--all', '--json']);
    expect(JSON.parse(stdout)).toMatchObject({ truncated: false, items: [{ title: 'C' }] });
    await expect(run(f.api, ['--state', 'fixed'])).rejects.toThrow('--state is one of');
  });

  test('--fail-on: exit 2 on a confirmed finding at or above it, over every page', async () => {
    const f = fake([row({ state: 'partial', severity: 'high' }), row({ state: 'refuted', severity: 'high' }), row({ severity: 'medium' })], 1);
    expect(await run(f.api, ['--fail-on', 'high'])).toBe(0);
    expect(stdout).toContain('That is not proof there is none.');
    expect(await run(f.api, ['--fail-on', 'medium'])).toBe(2);
    expect(await run(f.api, ['--fail-on', 'low', '--json'])).toBe(2);
    // a confirmed finding nobody rated must not slip through the gate
    expect(await run(fake([row({})]).api, ['--fail-on', 'high'])).toBe(2);
    for (const bad of [['--fail-on'], ['--fail-on', 'severe']]) await expect(run(f.api, bad)).rejects.toThrow('--fail-on is one of');
    // more rows than can be read: no verdict on a part
    await expect(run(fake(Array.from({ length: 60 }, () => row({ state: 'partial' })), 1).api, ['--fail-on', 'high'])).rejects.toThrow('Too many findings');
  });

  test('a fixed or dismissed finding fails no gate and is not exported', async () => {
    const f = fake([row({ severity: 'high', status: 'fixed' }), row({ severity: 'high', status: 'dismissed', statusReason: 'by design' })]);
    expect(await run(f.api, ['--fail-on', 'low'])).toBe(0);
    expect(stdout).toContain('dismissed');
    stdout = '';
    await run(f.api, ['--sarif']);
    expect(JSON.parse(stdout).runs[0].results).toEqual([]);
  });

  test('--fail-on: a filter that names nothing is an error, a clean target passes', async () => {
    const f = fake([row({ severity: 'high' })]);
    for (const bad of [['--session', 's9'], ['--device', 'latpop'], ['--cwd', '/code/ap'], ['--session', 's0', '--device', 'latpop'], ['--session', 's1', '--cwd', '/code/ap']]) {
      await expect(run(f.api, ['--fail-on', 'high', ...bad]), bad.join(' ')).rejects.toThrow('nothing to check');
    }
    await expect(run(f.api, ['--fail-on', 'high', '--state', 'partial'])).rejects.toThrow('Leave --state out');
    expect(await run(f.api, ['--fail-on', 'high', '--cwd', '/code/app/'])).toBe(2);
    for (const clean of [['--session', 's0'], ['--cwd', '/code/clean/'], ['--session', 's0', '--cwd', '/code/clean']]) expect(await run(f.api, ['--fail-on', 'high', ...clean]), clean.join(' ')).toBe(0);
  });

  test('--sarif: a host with a port is no file, and a broken character does not stop the export', async () => {
    await run(fake([row({ location: 'api.test:443' }), row({ location: 'src/\ud800.ts:3' }), row({ location: 'Dockerfile:7' })]).api, ['--sarif']);
    const [host, broken, docker] = JSON.parse(stdout).runs[0].results;
    expect(host.locations).toBeUndefined();
    expect(host.message.text).toContain('Where: api.test:443.');
    expect(broken.locations[0].physicalLocation.artifactLocation.uri).toBe('src/%EF%BF%BD.ts');
    expect(docker.locations[0].physicalLocation.region.startLine).toBe(7);
  });

  test('--sarif: files get a location, routes stay in the text, refuted ones are left out', async () => {
    const f = fake([
      row({ cwe: 'CWE-89', severity: 'high', summary: 'raw query', entry: 'GET /orders' }),
      row({ title: 'Open list', state: 'partial', location: 'https://app.example:443', severity: 'low' }),
      row({ title: 'Not real', state: 'refuted' }),
    ]);
    expect(await run(f.api, ['--sarif', '--fail-on', 'high'])).toBe(2);
    const [r] = JSON.parse(stdout).runs;
    expect(r.tool.driver.rules).toEqual([{ id: 'CWE-89' }, { id: 'finding' }]);
    expect(r.results).toHaveLength(2);
    expect(r.results[0]).toMatchObject({ ruleId: 'CWE-89', level: 'error', message: { text: 'SQL injection. raw query Reached by: GET /orders.' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'src/db.ts' }, region: { startLine: 12 } } }] });
    expect(r.results[1]).toMatchObject({ level: 'note', message: { text: 'Not proven yet: Open list. Where: https://app.example:443.' } });
    expect(r.results[1].locations).toBeUndefined();
  });

  test('hub text is printed without escape codes', async () => {
    await run(fake([row({ title: 'bad\x1b]52;c;ZXZpbA==\x07title' })]).api, []);
    expect(stdout).not.toContain('\x1b]52');
    expect(stdout).toContain('bad ]52;c;ZXZpbA== title');
  });

  test('projects and trace in plain text', async () => {
    const t = row({ title: 'Open redirect', location: 'auth.ts' });
    const f = fake([t, row({ sessionId: 's2', sessionTitle: 'Second', title: 'Weak hash', location: 'auth.ts' }), row({ title: 'Open redirect', location: 'other.ts' }), row({ device: 'server', location: 'auth.ts' })]);
    await run(f.api, ['projects']);
    expect(stdout).toContain('laptop  /code/app  2 sessions: 3 confirmed, 0 partial, 0 refuted');
    expect(stdout).toContain('auth.ts  2');
    stdout = '';
    await run(f.api, ['trace', t.id]);
    expect(stdout).toContain('Project   laptop /code/app');
    expect(stdout).toContain('Same location in this project: 1');
    expect(stdout).toContain('Weak hash  (Second, s2)');
    expect(stdout).toContain('Same title in this project: 1');
    expect(stdout).toContain('Nothing was checked again');
    await expect(run(f.api, ['trace', 'nope'])).rejects.toThrow('No finding nope');
  });

  test('compare: same project only, no partial reads, missing is not fixed', async () => {
    const rows = [row({}), row({ title: 'XSS' }), row({ sessionId: 's2', sessionTitle: 'Retest', state: 'refuted' }), row({ sessionId: 's3', cwd: '/elsewhere' })];
    await run(fake(rows).api, ['compare', 's1', 's2']);
    expect(stdout).toContain('confirmed in A, refuted in B  SQL injection');
    expect(stdout).toContain('Only in A (1): not recorded in B. That is not proof it was fixed.');
    await expect(run(fake(rows).api, ['compare', 's1', 's3'])).rejects.toThrow('Not the same project');
    await expect(run(fake(rows).api, ['compare', 's1', 's9'])).rejects.toThrow('No findings recorded in session s9');
    const many = Array.from({ length: 5001 }, () => row({}));
    await expect(run(fake([...many, row({ sessionId: 's2' })]).api, ['compare', 's1', 's2'])).rejects.toThrow('no partial comparison');
  });

  test('note: files the caller names, revision checked, the other side kept', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'conclave-review-'));
    try {
      writeFileSync(join(dir, 'note.md'), 'Seen in prod logs.');
      const r = row({ fix: 'old fix', revision: 3 });
      const f = fake([r]);
      await run(f.api, ['note', r.id, '--revision', '3', '--note-file', join(dir, 'note.md')]);
      expect(f.saved[0].body).toEqual({ note: 'Seen in prod logs.', fix: 'old fix', revision: 3 });
      expect(stdout).toContain('Saved the note for SQL injection, now revision 4.');
      expect(stdout).not.toContain('prod logs');
      await expect(run(f.api, ['note', r.id, '--revision', '3', '--fix-file', join(dir, 'note.md')])).rejects.toThrow('changed after revision 3. Nothing was saved');
      await expect(run(f.api, ['note', r.id, '--note-file', join(dir, 'note.md')])).rejects.toThrow('Usage');
      await expect(run(f.api, ['note', r.id, '--revision', '4'])).rejects.toThrow('Usage');
      await expect(run(f.api, ['note', r.id, '--revision', '4', '--note-file', '-', '--fix-file', '-'])).rejects.toThrow('Only one');
      await expect(run(f.api, ['note', r.id, '--revision', '4', '--note-file', dir])).rejects.toThrow('is not a file');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('readInput: stdin with "-", refused from a terminal and over the hub limit', async () => {
    const pipe = (chunks: string[], isTTY = false) => Object.assign((async function* () { yield* chunks; })(), { isTTY });
    expect(await readInput('-', pipe(['a', 'b']))).toBe('ab');
    await expect(readInput('-', pipe([], true))).rejects.toThrow('Pipe the text in');
    expect(await readInput('-', pipe(['é'.repeat(REVIEW_NOTE_MAX)]))).toHaveLength(REVIEW_NOTE_MAX);
    await expect(readInput('-', pipe(['x'.repeat(REVIEW_NOTE_MAX + 1)]))).rejects.toThrow(`over ${REVIEW_NOTE_MAX} characters`);
    // UTF-16 units, as the hub and the apps count: an emoji is two
    await expect(readInput('-', pipe(['🙂'.repeat(REVIEW_NOTE_MAX / 2 + 1)]))).rejects.toThrow(`over ${REVIEW_NOTE_MAX} characters`);
    await expect(readInput('-', pipe(['x'.repeat(REVIEW_NOTE_MAX * 4 + 1)]))).rejects.toThrow(`over ${REVIEW_NOTE_MAX} characters`);
    expect(parseArgs(['review', 'note', 'f1', '--note-file', '-']).flags['note-file']).toBe('-');
  });
});
