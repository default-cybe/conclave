/**
 * The review desk's data across projects: every finding notice (lib.notice type "finding",
 * workflows/run.ts) in the caller's own Security sessions, newest first, with the caller's note
 * and fix on it.
 *
 * Only the session's account sees a row: never an incognito session, a friend's share, a
 * shared chat's participant or another account. Notes live in their own table, out of the
 * transcript, so no export, share, search index or model context reads them. A note goes
 * with its message or session (FK cascade) and with its account (people/tables.ts).
 */
import { homedir } from 'node:os';
import type { ReviewPage, ReviewRow, ReviewSurface } from '../client/review';
import { REVIEW_NOTE_MAX, REVIEW_PAGE_SIZE, REVIEW_REASON_MAX } from '../client/review';
import type { SecuritySweep } from '../client/security-projects';
import type { Db } from '../storage/db';
import { ensureAccountColumn, ensureColumn } from '../people/tables';

export { REVIEW_NOTE_MAX, REVIEW_PAGE_SIZE };

/** Made from openDb, so the table exists before any account purge or schema check. */
export function ensureReviewNotes(db: Db): void {
  db.exec(`CREATE TABLE IF NOT EXISTS review_notes (
    message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    fix TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS review_notes_session ON review_notes(session_id)');
  ensureAccountColumn(db, 'review_notes');
  // '' is open
  ensureColumn(db, 'review_notes', 'status', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'review_notes', 'status_reason', "TEXT NOT NULL DEFAULT ''");
}

/** A bad cursor, an over-long note, a bad revision: the route answers 400. */
export class ReviewInputError extends Error {}
/** The revision read is not the stored one: the route answers 409. */
export class ReviewConflictError extends Error {}

// Every rule of what a row is, in one place: list and save both use it. The incognito test is
// storage/repos.ts notIncognito, written out: openDb imports this file, and repos imports openDb's.
const SECURITY_SESSION = `COALESCE(s.incognito, 0) = 0
    AND json_extract(s.chat, '$.security') = 1
    AND json_extract(s.meta, '$.friendShare') IS NULL`;
const NOTICES = `
  FROM messages m
  JOIN sessions s ON s.id = m.session_id
  LEFT JOIN review_notes n ON n.message_id = m.id AND n.account_id = $acct
  WHERE s.account_id = $acct AND ${SECURITY_SESSION}
    AND m.role = 'assistant' AND m.kind = 'notice'`;
/** A session of a security project (security/projects.ts): one of the above that works in a folder and is its owner's alone, so no subagent, plain chat or shared one. */
export const PROJECT_SESSION = `${SECURITY_SESSION} AND s.parent_id IS NULL AND COALESCE(s.kind, 'agent') NOT IN ('chat', 'meeting') AND json_extract(s.meta, '$.seat') IS NULL
    AND NOT EXISTS (SELECT 1 FROM chat_participants cp WHERE cp.session_id = s.id AND cp.state IN ('invited', 'active'))`;
export const SESSION_DEVICE = "COALESCE(NULLIF(s.device, ''), 'local')";
// older sessions on the hub were saved as "~/x"; a paired device's home is not known here, so its "~" stays
const HOME = homedir().replaceAll("'", "''");
const FULL_CWD = `CASE WHEN ${SESSION_DEVICE} = 'local' AND (s.cwd = '~' OR s.cwd LIKE '~/%') THEN '${HOME}' || substr(s.cwd, 2) ELSE s.cwd END`;
/** folderKey in SQL. */
export const SESSION_FOLDER = `COALESCE(NULLIF(rtrim(${FULL_CWD}, '/\\'), ''), '/')`;
/** A folder with its trailing slashes gone, as projects compare it. */
export const folderKey = (cwd: string) => cwd.replace(/[\\/]+$/, '') || '/';
/** Not a fork's copy of a notice that is still there (engine.forkSession). */
export const NOT_A_COPY = "NOT EXISTS (SELECT 1 FROM messages o WHERE o.id = json_extract(m.meta, '$.copyOf'))";
const IN_PROJECT = `AND ${PROJECT_SESSION} AND ${SESSION_DEVICE} = $device AND ${SESSION_FOLDER} = $folder AND ${NOT_A_COPY}`;
/** Newest surface and sweep notices one project's reads look at. */
const PROJECT_NOTICES = 500;
const VISIBLE = `${NOTICES} AND json_extract(m.meta, '$.type') = 'finding'`;
/** Hunts whose mapped entry points the first page carries. */
const SURFACES = 20;

const COLS = 'm.id, m.session_id, m.created_at, m.meta, s.title, s.device, s.cwd, n.note, n.fix, n.revision, n.status, n.status_reason';

type Row = { id: string; session_id: string; created_at: number; meta: string | null; title: string; device: string | null; cwd: string; note: string | null; fix: string | null; revision: number | null; status: string | null; status_reason: string | null };

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

function toRow(r: Row): ReviewRow {
  let meta: Record<string, unknown> = {};
  try {
    meta = JSON.parse(r.meta ?? '{}') ?? {};
  } catch {
    /* the SQL already read it as JSON */
  }
  // as the finding card reads it: an unknown state is partial
  const state = meta.state === 'confirmed' || meta.state === 'refuted' ? meta.state : 'partial';
  return {
    id: r.id,
    sessionId: r.session_id,
    sessionTitle: r.title,
    device: r.device ?? 'local',
    cwd: r.cwd,
    createdAt: r.created_at,
    title: str(meta.title),
    state,
    location: str(meta.where),
    summary: str(meta.summary),
    note: r.note ?? '',
    fix: r.fix ?? '',
    revision: r.revision ?? 0,
    ...closed(r.status, r.status_reason),
    ...recorded(meta),
  };
}

/** An open finding has neither field. */
const closed = (status: string | null, reason: string | null): Pick<ReviewRow, 'status' | 'statusReason'> =>
  status === 'fixed' || status === 'dismissed' ? { status, ...(reason ? { statusReason: reason } : {}) } : {};

/** What a hunt records beside the finding, each field only when it is well formed. */
function recorded(meta: Record<string, unknown>): Partial<ReviewRow> {
  const needs = Array.isArray(meta.needs) ? meta.needs.filter((x): x is string => typeof x === 'string').slice(0, 10) : [];
  return {
    ...(str(meta.entry) ? { entry: str(meta.entry).slice(0, 500) } : {}),
    ...(/^CWE-\d{1,5}$/.test(str(meta.cwe)) ? { cwe: str(meta.cwe) } : {}),
    ...(str(meta.huntClass) ? { huntClass: str(meta.huntClass).slice(0, 60) } : {}),
    ...(meta.severity === 'high' || meta.severity === 'medium' || meta.severity === 'low' ? { severity: meta.severity } : {}),
    ...(str(meta.yields) ? { yields: str(meta.yields).slice(0, 60) } : {}),
    ...(needs.length ? { needs } : {}),
  };
}

/** The cursor is the last row's (createdAt, id), opaque to clients. */
const encodeCursor = (r: ReviewRow) => Buffer.from(`${r.createdAt}:${r.id}`).toString('base64url');

function decodeCursor(c: string): { at: number; id: string } {
  const m = c.length <= 200 ? /^(\d{1,16}):([A-Za-z0-9_-]{1,100})$/.exec(Buffer.from(c, 'base64url').toString()) : null;
  if (!m) throw new ReviewInputError('cursor is not valid');
  return { at: Number(m[1]), id: m[2] };
}

// UTF-16 units, as web (JS length), Android (Kotlin length) and iOS (utf16.count) count and cap a field
const chars = (s: string) => s.length;

export class ReviewNotes {
  constructor(readonly db: Db) {}

  /** One page, newest first; ties on time go by id, so pages never repeat or skip a row. */
  list(accountId: string, opts: { cursor?: string; sessionId?: string } = {}): ReviewPage {
    const cur = opts.cursor ? decodeCursor(opts.cursor) : undefined;
    const params: Record<string, string | number | null> = { acct: accountId, sid: opts.sessionId ?? null, at: cur?.at ?? null, cid: cur?.id ?? null, lim: REVIEW_PAGE_SIZE + 1 };
    const rows = this.db
      .query(
        `SELECT ${COLS} ${VISIBLE}
          AND (s.id = $sid OR ($sid IS NULL AND ${NOT_A_COPY}))
          AND ($at IS NULL OR m.created_at < $at OR (m.created_at = $at AND m.id < $cid))
        ORDER BY m.created_at DESC, m.id DESC LIMIT $lim`,
      )
      .all(params as never) as Row[];
    const items = rows.slice(0, REVIEW_PAGE_SIZE).map(toRow);
    const surface = cur ? [] : this.surface(`AND (s.id = $sid OR ($sid IS NULL AND ${NOT_A_COPY}))`, { acct: accountId, sid: opts.sessionId ?? null }, SURFACES);
    return { items, ...(rows.length > REVIEW_PAGE_SIZE ? { next: encodeCursor(items[items.length - 1]) } : {}), ...(surface.length ? { surface } : {}) };
  }

  /** One project's findings, entry points and sweeps over all its sessions, newest first. No limit reads every finding. */
  project(accountId: string, at: { device: string; cwd: string }, limit = -1): { findings: ReviewRow[]; surface: ReviewSurface[]; sweeps: SecuritySweep[] } {
    const params = { acct: accountId, device: at.device, folder: folderKey(at.cwd) };
    const findings = this.db.query(`SELECT ${COLS} ${VISIBLE} ${IN_PROJECT} ORDER BY m.created_at DESC, m.id DESC LIMIT $lim`).all({ ...params, lim: limit } as never) as Row[];
    const swept = this.db
      .query(`SELECT ${COLS} ${NOTICES} AND json_extract(m.meta, '$.type') = 'sweep' ${IN_PROJECT} ORDER BY m.created_at DESC, m.id DESC LIMIT ${PROJECT_NOTICES}`)
      .all(params as never) as Row[];
    // the newest sweep of a class stands for it
    const sweeps = new Map<string, SecuritySweep>();
    for (const r of swept) {
      const rows = (JSON.parse(r.meta!) as { rows?: unknown }).rows;
      for (const w of Array.isArray(rows) ? rows : []) {
        const huntClass = str(w?.huntClass).slice(0, 60);
        if (huntClass && !sweeps.has(huntClass)) sweeps.set(huntClass, { huntClass, sites: count(w.sites), checked: count(w.checked), leads: count(w.leads), sessionId: r.session_id, at: r.created_at });
      }
    }
    return { findings: findings.map(toRow), surface: this.surface(IN_PROJECT, params, PROJECT_NOTICES), sweeps: [...sweeps.values()] };
  }

  /** The entry points the caller's newest hunts mapped (lib.notice type "surface"). */
  private surface(where: string, params: Record<string, string | null>, limit: number): ReviewSurface[] {
    const rows = this.db
      .query(`SELECT ${COLS} ${NOTICES} AND json_extract(m.meta, '$.type') = 'surface' ${where} ORDER BY m.created_at DESC, m.id DESC LIMIT ${limit}`)
      .all(params as never) as Row[];
    return rows.map((r) => {
      const list = (JSON.parse(r.meta!) as { entries?: unknown }).entries;
      const entries = (Array.isArray(list) ? list : []).map((e) => ({ entry: str(e?.entry), where: str(e?.where) })).filter((e) => e.entry);
      return { sessionId: r.session_id, device: r.device ?? 'local', cwd: r.cwd, createdAt: r.created_at, entries };
    });
  }

  /** One row the caller may see, or undefined (unknown, someone else's, or not a finding). */
  get(accountId: string, messageId: string): ReviewRow | undefined {
    const r = this.db.query(`SELECT ${COLS} ${VISIBLE} AND m.id = $mid`).get({ acct: accountId, mid: messageId } as never) as Row | null;
    return r ? toRow(r) : undefined;
  }

  /**
   * Save the note, the fix and the status when `revision` is the stored one; the row comes back one revision on.
   * No status leaves it as it is, for apps that do not know it. Undefined for a row the caller may not see.
   * Throws ReviewInputError or ReviewConflictError.
   */
  save(accountId: string, messageId: string, body: { note: unknown; fix: unknown; revision: unknown; status?: unknown; statusReason?: unknown }, now = Date.now()): ReviewRow | undefined {
    const { note, fix, revision, status, statusReason = '' } = body;
    if (typeof note !== 'string' || typeof fix !== 'string') throw new ReviewInputError('note and fix must be strings');
    if (status !== undefined && status !== 'open' && status !== 'fixed' && status !== 'dismissed') throw new ReviewInputError('status must be open, fixed or dismissed');
    if (typeof statusReason !== 'string' || chars(statusReason) > REVIEW_REASON_MAX) throw new ReviewInputError(`statusReason is text of at most ${REVIEW_REASON_MAX} characters`);
    if (status === 'dismissed' && !statusReason.trim()) throw new ReviewInputError('Say why the finding is dismissed, so no chat reports it again.');
    if (chars(note) > REVIEW_NOTE_MAX || chars(fix) > REVIEW_NOTE_MAX) throw new ReviewInputError(`note and fix take at most ${REVIEW_NOTE_MAX} characters each`);
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) throw new ReviewInputError('revision must be a whole number, 0 or more');
    return this.db.transaction(() => {
      const row = this.get(accountId, messageId);
      if (!row) return undefined;
      if (row.revision !== revision) throw new ReviewConflictError('This note changed since you read it. Load it again.');
      const { status: wasStatus, statusReason: wasReason, ...rest } = row;
      const next = status === undefined ? { status: wasStatus, statusReason: wasReason } : status === 'open' ? {} : { status, statusReason: statusReason.trim() };
      // compare-and-set in SQL too, so two writers can never both win
      const changed = this.db
        .query(
          `INSERT INTO review_notes (message_id, session_id, account_id, note, fix, status, status_reason, revision, updated_at) VALUES ($mid, $sid, $acct, $note, $fix, $status, $reason, 1, $now)
           ON CONFLICT(message_id) DO UPDATE SET note = excluded.note, fix = excluded.fix, status = excluded.status, status_reason = excluded.status_reason, revision = review_notes.revision + 1, updated_at = excluded.updated_at
           WHERE review_notes.account_id = $acct AND review_notes.revision = $rev`,
        )
        .run({ mid: messageId, sid: row.sessionId, acct: accountId, note, fix, status: next.status ?? '', reason: next.statusReason ?? '', now, rev: revision } as never).changes;
      if (!changed) throw new ReviewConflictError('This note changed since you read it. Load it again.');
      return { ...rest, note, fix, revision: revision + 1, ...closed(next.status ?? null, next.statusReason ?? null) };
    })();
  }
}
