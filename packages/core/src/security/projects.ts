/**
 * Security projects: one row per target, a hunt folder on a device. The row holds only its
 * name and brief; its sessions, findings and entry points are the account's own Security
 * sessions in that folder (review/notes.ts PROJECT_SESSION) and what they posted.
 *
 * A store is made for one account and every query filters on it, as BugStore does. Rows go
 * with their account (people/tables.ts). What needs a device or an engine is in
 * security/project-desk.ts: openDb imports this file.
 */
import { PROJECT_TEXT_MAX, type SecurityProject, type SecurityProjectList, type SecurityProjectSession } from '../client/security-projects';
import type { Db } from '../storage/db';
import { ensureAccountColumn, ensureColumn } from '../people/tables';
import { NOT_A_COPY, PROJECT_SESSION, SESSION_DEVICE, SESSION_FOLDER, folderKey } from '../review/notes';
import { newId } from '../util/ids';

/** Made from openDb. The first time, every folder with Security sessions gets its project in the same transaction. */
export function ensureSecurityProjects(db: Db): void {
  if (!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'security_projects'").get()) {
    db.transaction(() => {
      db.exec(`CREATE TABLE IF NOT EXISTS security_projects (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        name TEXT NOT NULL,
        device TEXT NOT NULL,
        cwd TEXT NOT NULL,
        brief TEXT NOT NULL DEFAULT '',
        archived INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`);
      // the name ensureAccountColumn gives its index, so it adds no second one
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS security_projects_account ON security_projects(account_id, device, cwd)');
      backfillSecurityProjects(db);
    })();
  }
  ensureAccountColumn(db, 'security_projects');
  // the mail account of its test inbox, '' for none (project-desk.ts inbox)
  ensureColumn(db, 'security_projects', 'inbox', "TEXT NOT NULL DEFAULT ''");
}

/** A project for each folder that has Security sessions and none yet, in the account those sessions belong to. */
export function backfillSecurityProjects(db: Db): void {
  const rows = db
    .query(`SELECT s.account_id AS account, ${SESSION_DEVICE} AS device, ${SESSION_FOLDER} AS cwd, MIN(s.created_at) AS at FROM sessions s WHERE s.account_id IS NOT NULL AND ${PROJECT_SESSION} GROUP BY 1, 2, 3`)
    .all() as Array<{ account: string; device: string; cwd: string; at: number }>;
  for (const r of rows) insert(db, r.account, { name: folderName(r.cwd), device: r.device, cwd: r.cwd, brief: '' }, r.at);
}

/** What the caller sent, or what is there already, stops it: the message says why, status is the HTTP one. */
export class SecurityProjectError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}
const bad = (why: string) => new SecurityProjectError(400, why);

const folderName = (cwd: string) => (cwd.split(/[\\/]/).filter(Boolean).pop() ?? 'hunt').slice(0, PROJECT_TEXT_MAX.name);

export function checkName(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw bad('name is required');
  if (s.length > PROJECT_TEXT_MAX.name) throw bad(`name takes at most ${PROJECT_TEXT_MAX.name} characters`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(s)) throw bad('name must be one line');
  return s;
}

export function checkBrief(v: unknown): string {
  if (typeof v !== 'string') throw bad('brief must be text');
  const s = v.trim();
  if (s.length > PROJECT_TEXT_MAX.brief) throw bad(`brief takes at most ${PROJECT_TEXT_MAX.brief} characters`);
  return s;
}

type New = Pick<SecurityProject, 'name' | 'device' | 'cwd' | 'brief'>;

/** Does nothing when the folder has a project already. */
function insert(db: Db, account: string, p: New, now: number): void {
  db.query('INSERT INTO security_projects (id, account_id, name, device, cwd, brief, created_at, updated_at) VALUES ($id, $account, $name, $device, $cwd, $brief, $now, $now) ON CONFLICT (account_id, device, cwd) DO NOTHING').run({
    id: newId('spr'),
    account,
    name: p.name,
    device: p.device,
    cwd: folderKey(p.cwd),
    brief: p.brief,
    now,
  } as never);
}

const COLS = 'id, name, device, cwd, brief, inbox, archived, created_at AS createdAt, updated_at AS updatedAt';
const NOTICE = `m.role = 'assistant' AND m.kind = 'notice' AND ${NOT_A_COPY}`;
const toProject = (r: unknown): SecurityProject | undefined => (r ? { ...(r as SecurityProject), archived: !!(r as { archived: unknown }).archived } : undefined);

export class SecurityProjects {
  constructor(
    private db: Db,
    readonly accountId: string,
  ) {}

  get(id: string): SecurityProject | undefined {
    return toProject(this.db.query(`SELECT ${COLS} FROM security_projects WHERE account_id = ? AND id = ?`).get(this.accountId, id));
  }

  at(device: string, cwd: string): SecurityProject | undefined {
    return toProject(this.db.query(`SELECT ${COLS} FROM security_projects WHERE account_id = ? AND device = ? AND cwd = ?`).get(this.accountId, device, folderKey(cwd)));
  }

  /** The project a session belongs to, made when its folder has none. Undefined for a session that belongs to none. */
  ofSession(sessionId: string): SecurityProject | undefined {
    const s = this.db.query(`SELECT ${SESSION_DEVICE} AS device, ${SESSION_FOLDER} AS cwd FROM sessions s WHERE s.id = ? AND s.account_id = ? AND ${PROJECT_SESSION}`).get(sessionId, this.accountId) as { device: string; cwd: string } | null;
    if (!s) return undefined;
    const old = this.at(s.device, s.cwd);
    if (old) return old;
    insert(this.db, this.accountId, { ...s, name: folderName(s.cwd), brief: '' }, Date.now());
    return this.at(s.device, s.cwd);
  }

  /** Throws 409 when the folder has one already. */
  create(p: New, now = Date.now()): SecurityProject {
    this.refuseTwin(p.device, p.cwd);
    insert(this.db, this.accountId, p, now);
    return this.at(p.device, p.cwd)!;
  }

  refuseTwin(device: string, cwd: string): void {
    const twin = this.at(device, cwd);
    if (twin) throw new SecurityProjectError(409, `This folder already has the project ${twin.name} (${twin.id})${twin.archived ? ', archived' : ''}.`);
  }

  update(id: string, patch: Record<string, unknown>, now = Date.now()): SecurityProject {
    const old = this.get(id);
    if (!old) throw new SecurityProjectError(404, 'No such project');
    const unknown = Object.keys(patch).find((k) => k !== 'name' && k !== 'brief' && k !== 'archived' && k !== 'inbox' && k !== 'updatedAt');
    if (unknown) throw bad(`${unknown} cannot be changed`);
    if (patch.updatedAt !== undefined && patch.updatedAt !== old.updatedAt) throw new SecurityProjectError(409, 'The project changed since you opened it. Save again to replace it.');
    if (patch.archived !== undefined && typeof patch.archived !== 'boolean') throw bad('archived must be true or false');
    if (patch.inbox !== undefined && (typeof patch.inbox !== 'string' || patch.inbox.length > 100)) throw bad('inbox must be the id of a mail account, or empty for none');
    const next: SecurityProject = {
      ...old,
      ...(patch.name !== undefined ? { name: checkName(patch.name) } : {}),
      ...(patch.brief !== undefined ? { brief: checkBrief(patch.brief) } : {}),
      ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
      ...(patch.inbox !== undefined ? { inbox: patch.inbox as string } : {}),
      // always later than the last one, so two changes in one millisecond are still told apart
      updatedAt: Math.max(now, old.updatedAt + 1),
    };
    this.db.query('UPDATE security_projects SET name = ?, brief = ?, archived = ?, inbox = ?, updated_at = ? WHERE account_id = ? AND id = ?').run(next.name, next.brief, Number(next.archived), next.inbox ?? '', next.updatedAt, this.accountId, id);
    return next;
  }

  /** The project's sessions, newest worked in first. */
  sessions(p: SecurityProject): SecurityProjectSession[] {
    return this.db
      .query(
        `SELECT s.id, s.title, s.status, s.model, s.created_at AS createdAt, s.updated_at AS updatedAt,
           (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id AND ${NOTICE} AND json_extract(m.meta, '$.type') = 'finding') AS findings
         FROM sessions s WHERE s.account_id = ? AND ${PROJECT_SESSION} AND ${SESSION_DEVICE} = ? AND ${SESSION_FOLDER} = ? ORDER BY s.updated_at DESC, s.id DESC`,
      )
      .all(this.accountId, p.device, p.cwd) as SecurityProjectSession[];
  }

  /** Every project with its counts, last worked in first. */
  list(): SecurityProjectList['items'] {
    const projects = (this.db.query(`SELECT ${COLS} FROM security_projects WHERE account_id = ?`).all(this.accountId) as unknown[]).map((r) => toProject(r)!);
    const by = <T>(select: string, from: string): Map<string, T> =>
      new Map(
        (this.db.query(`SELECT ${SESSION_DEVICE} AS device, ${SESSION_FOLDER} AS cwd, ${select} FROM sessions s ${from} WHERE s.account_id = ? AND ${PROJECT_SESSION} GROUP BY 1, 2`).all(this.accountId) as Array<{ device: string; cwd: string } & T>).map((r) => [
          `${r.device}\n${r.cwd}`,
          r,
        ]),
      );
    const state = "json_extract(m.meta, '$.state')";
    const work = by<{ sessions: number; running: number; lastAt: number }>("COUNT(*) AS sessions, SUM(s.status = 'running') AS running, MAX(s.updated_at) AS lastAt", '');
    // a state the finding card does not know is partial, as review/notes.ts reads it
    const found = by<{ confirmed: number; partial: number }>(
      `SUM(${state} IS 'confirmed') AS confirmed, SUM(${state} IS NOT 'confirmed' AND ${state} IS NOT 'refuted') AS partial`,
      `JOIN messages m ON m.session_id = s.id AND ${NOTICE} AND json_extract(m.meta, '$.type') = 'finding'`,
    );
    const mapped = by<{ entries: number }>(
      "COUNT(DISTINCT CASE WHEN e.type = 'object' THEN json_extract(e.value, '$.entry') || char(10) || COALESCE(json_extract(e.value, '$.where'), '') END) AS entries",
      `JOIN messages m ON m.session_id = s.id AND ${NOTICE} AND json_extract(m.meta, '$.type') = 'surface' JOIN json_each(m.meta, '$.entries') e`,
    );
    return projects
      .map((p) => {
        const k = `${p.device}\n${p.cwd}`;
        const w = work.get(k);
        const f = found.get(k);
        return { ...p, sessions: w?.sessions ?? 0, running: w?.running ?? 0, confirmed: f?.confirmed ?? 0, partial: f?.partial ?? 0, entries: mapped.get(k)?.entries ?? 0, lastAt: w?.lastAt ?? p.createdAt };
      })
      .sort((a, b) => b.lastAt - a.lastAt || (a.id < b.id ? 1 : -1));
  }
}
