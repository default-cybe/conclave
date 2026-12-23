/**
 * What a security project's chats tested: which entry point, for which weakness, as which role,
 * and what came out, clean results included, so no chat repeats one and the gaps show. Also each
 * retest of a finding or a bug. Rows go with their project's account (people/tables.ts).
 */
import { RETEST_RESULTS, TEST_RESULTS, TEST_TEXT_MAX, type SecurityRetest, type SecurityTest } from '../client/security-projects';
import type { Db } from '../storage/db';
import { ensureAccountColumn } from '../people/tables';
import { newId } from '../util/ids';

/** Made from openDb, after the projects' table. */
export function ensureSecurityTests(db: Db): void {
  db.exec(`CREATE TABLE IF NOT EXISTS security_tests (
    account_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES security_projects(id) ON DELETE CASCADE,
    entry TEXT NOT NULL,
    weakness TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    result TEXT NOT NULL,
    evidence TEXT NOT NULL,
    session_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (project_id, entry, weakness, role)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS security_retests (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES security_projects(id) ON DELETE CASCADE,
    subject TEXT NOT NULL,
    result TEXT NOT NULL,
    evidence TEXT NOT NULL,
    session_id TEXT NOT NULL,
    at INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS security_retests_project ON security_retests(project_id, at)');
  ensureAccountColumn(db, 'security_tests');
  ensureAccountColumn(db, 'security_retests');
}

/** A bad item: the message says what is wrong with it. */
export class TestInputError extends Error {}

function text(o: Record<string, unknown>, k: keyof typeof TEST_TEXT_MAX, needed = true): string {
  const v = o[k];
  if (v === undefined && !needed) return '';
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if ((!s && needed) || s.length > TEST_TEXT_MAX[k]) throw new TestInputError(`${k} is text of 1 to ${TEST_TEXT_MAX[k]} characters`);
  return s;
}

function oneOf<T extends string>(v: unknown, list: readonly T[]): T {
  if (!list.includes(v as T)) throw new TestInputError(`result must be one of ${list.join(', ')}`);
  return v as T;
}

/** Newest rows a read of the project carries. */
const TESTS_MAX = 2000;
const RETESTS_MAX = 500;

export class SecurityTests {
  constructor(
    private db: Db,
    private accountId: string,
    private projectId: string,
  ) {}

  /** Newest first. */
  tests(): SecurityTest[] {
    return this.db
      .query('SELECT entry, weakness, role, result, evidence, session_id AS sessionId, at FROM security_tests WHERE account_id = ? AND project_id = ? ORDER BY at DESC, rowid DESC LIMIT ?')
      .all(this.accountId, this.projectId, TESTS_MAX) as SecurityTest[];
  }

  /** One result, in place of an older one for the same entry point, weakness and role. */
  add(v: unknown, sessionId: string, now = Date.now()): SecurityTest {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const t: SecurityTest = { entry: text(o, 'entry'), weakness: text(o, 'weakness'), role: text(o, 'role', false), result: oneOf(o.result, TEST_RESULTS), evidence: text(o, 'evidence'), sessionId, at: now };
    this.db
      .query(
        `INSERT INTO security_tests (account_id, project_id, entry, weakness, role, result, evidence, session_id, at) VALUES ($acct, $project, $entry, $weakness, $role, $result, $evidence, $sessionId, $at)
         ON CONFLICT(project_id, entry, weakness, role) DO UPDATE SET result = excluded.result, evidence = excluded.evidence, session_id = excluded.session_id, at = excluded.at WHERE security_tests.account_id = $acct`,
      )
      .run({ ...t, acct: this.accountId, project: this.projectId } as never);
    return t;
  }

  /** Newest first. */
  retests(): SecurityRetest[] {
    return this.db
      .query('SELECT id, subject, result, evidence, session_id AS sessionId, at FROM security_retests WHERE account_id = ? AND project_id = ? ORDER BY at DESC, rowid DESC LIMIT ?')
      .all(this.accountId, this.projectId, RETESTS_MAX) as SecurityRetest[];
  }

  /** `subject` is a finding or bug the caller has checked to be the project's. */
  addRetest(v: Record<string, unknown> & { subject: string }, sessionId: string, now = Date.now()): SecurityRetest {
    const r: SecurityRetest = { id: newId('srt'), subject: v.subject, result: oneOf(v.result, RETEST_RESULTS), evidence: text(v, 'evidence'), sessionId, at: now };
    this.db
      .query('INSERT INTO security_retests (id, account_id, project_id, subject, result, evidence, session_id, at) VALUES ($id, $acct, $project, $subject, $result, $evidence, $sessionId, $at)')
      .run({ ...r, acct: this.accountId, project: this.projectId } as never);
    return r;
  }
}
