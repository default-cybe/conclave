/**
 * The Bug dashboard's rows: every bug an account's person found and reported. The agent
 * writes them (tools/bugs.ts), the page only reads (server routes-review.ts).
 *
 * A store is made for one account and every query filters on it, so no caller can reach
 * another account's rows. Rows go with their account (people/tables.ts).
 */
import { BUG_BATCH_MAX, BUG_SEVERITIES, BUG_STATUSES, BUG_TEXT_MAX, isHttpsUrl, type Bug, type BugSeverity, type BugStatus } from '../client/bugs';
import type { Db } from '../storage/db';
import { ensureAccountColumn, ensureColumn } from '../people/tables';
import { cvssBase } from '../security/cvss';
import { newId } from '../util/ids';

/** Made from openDb, so the table exists before any account purge or schema check. */
export function ensureBugs(db: Db): void {
  db.exec(`CREATE TABLE IF NOT EXISTS bugs (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    title TEXT NOT NULL,
    target TEXT NOT NULL,
    vendor TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'unknown',
    cvss REAL,
    cwe TEXT NOT NULL DEFAULT '',
    ref TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    found_at TEXT NOT NULL DEFAULT '',
    reported_at TEXT NOT NULL DEFAULT '',
    reward TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  ensureAccountColumn(db, 'bugs');
  ensureColumn(db, 'bugs', 'cvss_vector', "TEXT NOT NULL DEFAULT ''");
}

/** A bad item: the message names it, and nothing was saved. */
export class BugInputError extends Error {}

type Fields = Omit<Bug, 'id' | 'createdAt' | 'updatedAt'>;
const TEXT = Object.keys(BUG_TEXT_MAX) as Array<keyof typeof BUG_TEXT_MAX>;
const KNOWN = new Set<string>(['id', 'status', 'severity', 'cvss', ...TEXT]);
const EMPTY = { vendor: '', severity: 'unknown', cvss: null, cvssVector: '', cwe: '', ref: '', url: '', foundAt: '', reportedAt: '', reward: '', note: '' } as const;

const COLS = 'id, title, target, vendor, status, severity, cvss, cvss_vector AS cvssVector, cwe, ref, url, found_at AS foundAt, reported_at AS reportedAt, reward, note, created_at AS createdAt, updated_at AS updatedAt';

function isDate(s: string): boolean {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(s) : NaN;
  // 2026-02-30 parses as 2 March in some engines
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s);
}

/** The fields an item carries, checked. Throws the reason. */
function check(item: Record<string, unknown>): Partial<Fields> {
  const bad = (why: string): never => {
    throw new BugInputError(why);
  };
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(item)) if (!KNOWN.has(k)) bad(`${k} is not a field`);
  for (const k of TEXT) {
    const v = item[k];
    if (v === undefined) continue;
    if (typeof v !== 'string') return bad(`${k} must be text`);
    const s = v.trim();
    if (s.length > BUG_TEXT_MAX[k]) bad(`${k} takes at most ${BUG_TEXT_MAX[k]} characters`);
    if ((k === 'title' || k === 'target') && !s) bad(`${k} must not be empty`);
    if (k === 'cwe' && s && !/^CWE-\d+$/.test(s)) bad('cwe must look like CWE-639');
    if (k === 'url' && s && !isHttpsUrl(s)) bad('url must be an https address');
    if ((k === 'foundAt' || k === 'reportedAt') && s && !isDate(s)) bad(`${k} must be a date like 2026-10-24`);
    out[k] = s;
  }
  if (item.status !== undefined) out.status = BUG_STATUSES.includes(item.status as BugStatus) ? item.status : bad(`status must be one of ${BUG_STATUSES.join(', ')}`);
  if (item.severity !== undefined) out.severity = BUG_SEVERITIES.includes(item.severity as BugSeverity) ? item.severity : bad(`severity must be one of ${BUG_SEVERITIES.join(', ')}`);
  if (item.cvss !== undefined) out.cvss = item.cvss === null || (typeof item.cvss === 'number' && item.cvss >= 0 && item.cvss <= 10) ? item.cvss : bad('cvss must be a number from 0 to 10, or null');
  return out as Partial<Fields>;
}

const same = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export class BugStore {
  constructor(
    private db: Db,
    private accountId: string,
  ) {}

  /** Newest updated first. */
  list(): Bug[] {
    return this.db.query(`SELECT ${COLS} FROM bugs WHERE account_id = ? ORDER BY updated_at DESC, rowid DESC`).all(this.accountId) as Bug[];
  }

  get(id: string): Bug | undefined {
    return (this.db.query(`SELECT ${COLS} FROM bugs WHERE account_id = ? AND id = ?`).get(this.accountId, id) as Bug | null) ?? undefined;
  }

  /** Add or change bugs, all or none. An item with an id changes only the fields it carries. */
  save(items: unknown, now = Date.now()): Bug[] {
    if (!Array.isArray(items) || !items.length || items.length > BUG_BATCH_MAX) throw new BugInputError(`bugs must be a list of 1 to ${BUG_BATCH_MAX} items. Nothing was saved.`);
    return this.db.transaction(() =>
      items.map((item, i) => {
        try {
          return this.saveOne(item, now);
        } catch (err) {
          if (!(err instanceof BugInputError)) throw err;
          const name = item?.title ?? item?.id;
          throw new BugInputError(`Bug ${i + 1}${typeof name === 'string' ? ` (${name.slice(0, 80)})` : ''}: ${err.message}. Nothing was saved.`);
        }
      }),
    )();
  }

  private saveOne(item: unknown, now: number): Bug {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new BugInputError('must be an object');
    const raw = item as Record<string, unknown>;
    const fields = check(raw);
    let bug: Bug;
    if (raw.id !== undefined) {
      const old = typeof raw.id === 'string' ? this.get(raw.id) : undefined;
      if (!old) throw new BugInputError(`there is no bug with id ${String(raw.id)}, BugList shows the ids`);
      if (!Object.keys(fields).length) throw new BugInputError('it carries no field to change');
      bug = { ...old, ...fields, updatedAt: now };
    } else {
      const { title, target, status } = fields;
      if (!title || !target || !status) throw new BugInputError('a new bug needs title, target and status');
      const twin = this.list().find((b) => same(b.title) === same(title) && same(b.target) === same(target));
      if (twin) throw new BugInputError(`it is already there as ${twin.id}, pass that id to change it`);
      bug = { ...EMPTY, ...fields, title, target, status, id: newId('bug'), createdAt: now, updatedAt: now };
    }
    if (bug.cvssVector) {
      const base = cvssBase(bug.cvssVector);
      if (!base.ok) throw new BugInputError(`cvssVector is not a CVSS base vector: ${base.why}`);
      if (fields.cvss !== undefined && fields.cvss !== base.score) throw new BugInputError(`cvss ${fields.cvss} does not match ${bug.cvssVector}, which scores ${base.score.toFixed(1)}. Leave cvss out, or change the vector`);
      bug.cvss = base.score;
    }
    this.db
      .query(
        `INSERT INTO bugs (id, account_id, title, target, vendor, status, severity, cvss, cvss_vector, cwe, ref, url, found_at, reported_at, reward, note, created_at, updated_at)
         VALUES ($id, $acct, $title, $target, $vendor, $status, $severity, $cvss, $cvssVector, $cwe, $ref, $url, $foundAt, $reportedAt, $reward, $note, $createdAt, $updatedAt)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, target = excluded.target, vendor = excluded.vendor, status = excluded.status, severity = excluded.severity,
           cvss = excluded.cvss, cvss_vector = excluded.cvss_vector, cwe = excluded.cwe, ref = excluded.ref, url = excluded.url, found_at = excluded.found_at, reported_at = excluded.reported_at,
           reward = excluded.reward, note = excluded.note, updated_at = excluded.updated_at
         WHERE bugs.account_id = $acct`,
      )
      .run({ ...bug, acct: this.accountId } as never);
    return bug;
  }

  /** The bug that was removed, or undefined when this account has none with that id. */
  remove(id: string): Bug | undefined {
    const bug = this.get(id);
    if (bug) this.db.query('DELETE FROM bugs WHERE account_id = ? AND id = ?').run(this.accountId, id);
    return bug;
  }
}
