/**
 * `conclave review` as a subprocess against a real test hub (server/test/helpers.ts:
 * in-memory database, temp home, test token) and its /api/review/findings routes.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ReviewPage } from '@conclave/core/client/index.ts';
import type { Message, Session } from '@conclave/core/types.ts';
import { OWNER, startHub, type TestHub } from '../../server/test/helpers';

const ENTRY = join(import.meta.dir, '..', 'src', 'index.ts');
let hub: TestHub;
let home: string;

const session = (id: string, o: Partial<Session> = {}): Session => ({
  id,
  title: `Review ${id}`,
  agent: 'security',
  model: 'anthropic/claude-sonnet-5-5',
  mode: 'agent',
  permissionMode: 'default',
  cwd: '/code/app',
  device: 'local',
  status: 'idle',
  tags: [],
  pinned: false,
  archived: false,
  createdAt: 1,
  updatedAt: 1,
  stats: { messages: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
  chat: { security: true } as Session['chat'],
  ...o,
});

let seq = 0;
const finding = (sessionId: string, id: string, at: number, meta: Record<string, unknown>): Message =>
  ({ id, sessionId, seq: ++seq, role: 'assistant', kind: 'notice', content: [{ type: 'text', text: 'finding' }], createdAt: at, meta: { type: 'finding', ...meta } }) as Message;

beforeAll(() => {
  hub = startHub();
  home = mkdtempSync(join(tmpdir(), 'conclave-review-cli-'));
  const { sessions, messages } = hub.engine.repos;
  sessions.insert(session('ses_a', { title: 'First pass' }));
  sessions.insert(session('ses_b', { title: 'Retest' }));
  sessions.insert(session('ses_other', { cwd: '/code/other' }));
  sessions.insert(session('ses_plain', { chat: undefined }));
  sessions.insert(session('ses_incog', { incognito: true }));
  messages.insert(finding('ses_a', 'f_sqli_a', 1000, { title: 'SQL injection', state: 'confirmed', where: 'src/db.ts:12', summary: 'raw query' }));
  messages.insert(finding('ses_a', 'f_xss_a', 1001, { title: 'XSS', state: 'partial', where: 'src/view.tsx' }));
  messages.insert(finding('ses_b', 'f_sqli_b', 2000, { title: 'sql injection', state: 'refuted', where: 'src/db.ts:12' }));
  messages.insert(finding('ses_other', 'f_other', 3000, { title: 'SSRF', state: 'confirmed', where: 'fetch.ts' }));
  messages.insert(finding('ses_plain', 'f_plain', 3001, { title: 'Not security', state: 'confirmed' }));
  messages.insert(finding('ses_incog', 'f_incog', 3002, { title: 'Incognito', state: 'confirmed' }));
  // 100 more in ses_other: the newest page is all of them, so 104 rows span two pages
  for (let i = 0; i < 100; i++) messages.insert(finding('ses_other', `f_bulk_${String(i).padStart(3, '0')}`, 5000 + i, { title: `Bulk ${i}`, state: 'partial', where: `bulk/${i}.ts` }));
});
afterAll(async () => {
  await hub.stop();
  rmSync(home, { recursive: true, force: true });
});

async function cli(args: string[], stdin?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const { CONCLAVE_HUB: _hub, CONCLAVE_TOKEN: _token, ...env } = process.env;
  const proc = Bun.spawn([process.execPath, ENTRY, 'review', ...args, '--hub', hub.url, '--token', OWNER], {
    env: { ...env, CONCLAVE_HOME: home, NO_COLOR: '1' },
    stdin: stdin === undefined ? 'ignore' : new Blob([stdin]),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { code, stdout, stderr };
}
const page = async (q = '') => (await (await hub.api(`/api/review/findings${q}`)).json()) as ReviewPage;

describe('conclave review against the hub routes', () => {
  test('ls reads one page by default and every page with --all; only own Security sessions', async () => {
    const one = JSON.parse((await cli(['ls', '--json'])).stdout);
    expect(one.items).toHaveLength(100);
    expect(one.truncated).toBe(true);
    const all = JSON.parse((await cli(['ls', '--all', '--json'])).stdout);
    expect(all.truncated).toBe(false);
    expect(all.items).toHaveLength(104);
    expect(new Set(all.items.map((r: { id: string }) => r.id)).size).toBe(104);
    expect(all.items.map((r: { id: string }) => r.id)).not.toContain('f_plain');
    expect(all.items.map((r: { id: string }) => r.id)).not.toContain('f_incog');
    const text = await cli(['ls', '--session', 'ses_a', '--state', 'partial']);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain('f_xss_a');
    expect(text.stdout).not.toContain('f_sqli_a');
  }, 30_000);

  test('projects, trace and compare on real rows', async () => {
    const proj = await cli(['projects']);
    expect(proj.stdout).toContain('local  /code/app  2 sessions: 1 confirmed, 1 partial, 1 refuted');
    expect(proj.stdout).toContain('src/db.ts:12  2');
    const tr = await cli(['trace', 'f_sqli_a']);
    expect(tr.stdout).toContain('Session   First pass (ses_a)');
    expect(tr.stdout).toContain('f_sqli_b  refuted  sql injection  (Retest, ses_b)');
    const cmp = await cli(['compare', 'ses_a', 'ses_b']);
    expect(cmp.code).toBe(0);
    expect(cmp.stdout).toContain('confirmed in A, refuted in B  SQL injection');
    expect(cmp.stdout).toContain('Only in A (1): not recorded in B. That is not proof it was fixed.');
    expect((await cli(['compare', 'ses_a', 'ses_other'])).stderr).toContain('Not the same project');
  }, 30_000);

  test('note saves from stdin and a file, reads back, and a stale revision is refused', async () => {
    const saved = await cli(['note', 'f_sqli_a', '--revision', '0', '--note-file', '-'], 'Seen in prod logs.');
    expect(saved.stderr).toBe('');
    expect(saved.stdout).toContain('now revision 1');
    expect(saved.stdout).not.toContain('prod logs');
    const dir = mkdtempSync(join(tmpdir(), 'conclave-review-fix-'));
    try {
      writeFileSync(join(dir, 'fix.md'), 'Use bound parameters.');
      expect((await cli(['note', 'f_sqli_a', '--revision', '1', '--fix-file', join(dir, 'fix.md')])).stdout).toContain('now revision 2');
      // reopened from the hub: both sides kept
      const row = (await page('?sessionId=ses_a')).items.find((r) => r.id === 'f_sqli_a')!;
      expect(row).toMatchObject({ note: 'Seen in prod logs.', fix: 'Use bound parameters.', revision: 2 });
      const stale = await cli(['note', 'f_sqli_a', '--revision', '1', '--fix-file', join(dir, 'fix.md')]);
      expect(stale.code).toBe(1);
      expect(stale.stderr).toContain('changed after revision 1. Nothing was saved');
      writeFileSync(join(dir, 'big.md'), 'x'.repeat(4001));
      expect((await cli(['note', 'f_sqli_a', '--revision', '2', '--note-file', join(dir, 'big.md')])).stderr).toContain('over 4000 characters');
      expect((await page('?sessionId=ses_a')).items.find((r) => r.id === 'f_sqli_a')!.revision).toBe(2);
      expect((await cli(['trace', 'f_sqli_a'])).stdout).toContain('Note      saved; fix saved');
      // someone else's or a non-finding id: not found, never saved
      expect((await cli(['note', 'f_plain', '--revision', '0', '--note-file', join(dir, 'fix.md'), '--fix-file', join(dir, 'fix.md')])).stderr).toContain('404');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
