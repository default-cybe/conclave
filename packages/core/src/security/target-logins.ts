/**
 * A security project's role logins: the test accounts its chats act as. The owner saves one
 * under a label with the hosts it is for and what signs it in (request headers, a username and
 * password). A chat names the label, the hub sets the values, and no read gives them back.
 *
 * The values are sealed like the browser's saved logins (browser/logins.ts), with the key file
 * that no backup holds: a restored hub asks for them again.
 */
import { LOGINS_KEY_FILE, open, seal, sealKey } from '../browser/logins';
import { LOGIN_MAX, type SecurityLogin } from '../client/security-projects';
import type { Db } from '../storage/db';
import { ensureAccountColumn } from '../people/tables';
import { newId } from '../util/ids';
import { SecurityProjectError } from './projects';
import { HEADER_NAME, WIRE_HEADER, hostMatches, normHost } from './scope';

/** Made from openDb, after the projects' table. */
export function ensureSecurityLogins(db: Db): void {
  db.exec(`CREATE TABLE IF NOT EXISTS security_logins (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES security_projects(id) ON DELETE CASCADE,
    label TEXT NOT NULL COLLATE NOCASE,
    hosts TEXT NOT NULL,
    username TEXT NOT NULL DEFAULT '',
    header_names TEXT NOT NULL DEFAULT '[]',
    has_password INTEGER NOT NULL DEFAULT 0,
    sealed TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (project_id, label)
  )`);
  ensureAccountColumn(db, 'security_logins');
}

interface Values {
  headers: Record<string, string>;
  password?: string;
}

/** What a request as this role carries. Never shown, stored or logged. */
export interface TargetRole extends Values {
  label: string;
  username: string;
}

const bad = (why: string) => new SecurityProjectError(400, why);

function checkHeaders(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad('headers must be names with their values');
  const all = Object.entries(v);
  if (all.length > LOGIN_MAX.headers) throw bad(`headers takes at most ${LOGIN_MAX.headers}`);
  for (const [k, x] of all) {
    if (!HEADER_NAME.test(k) || WIRE_HEADER.test(k)) throw bad(`the header ${k.slice(0, 60)} cannot be set`);
    // the value is a secret, so the message never repeats it
    if (typeof x !== 'string' || !/^[\x20-\x7e]+$/.test(x) || x.length > LOGIN_MAX.value) throw bad(`the value of ${k} must be one line of plain text, at most ${LOGIN_MAX.value} characters`);
  }
  return Object.fromEntries(all) as Record<string, string>;
}

type Row = { id: string; label: string; hosts: string; username: string; header_names: string; has_password: number; sealed: string; updated_at: number };

const shown = (r: Row): SecurityLogin => ({ id: r.id, label: r.label, hosts: JSON.parse(r.hosts), username: r.username, headers: JSON.parse(r.header_names), password: !!r.has_password, updatedAt: r.updated_at });

export class TargetLogins {
  private keyFile: string;
  constructor(
    private db: Db,
    private accountId: string,
    private projectId: string,
    home: string,
  ) {
    this.keyFile = `${home}/${LOGINS_KEY_FILE}`;
  }

  private rows(): Row[] {
    return this.db.query('SELECT * FROM security_logins WHERE account_id = ? AND project_id = ? ORDER BY label').all(this.accountId, this.projectId) as Row[];
  }

  list(): SecurityLogin[] {
    return this.rows().map(shown);
  }

  private values(r: Row): Values {
    const key = sealKey(this.keyFile, false);
    const plain = key && open(key, `security.login.${r.id}`, r.sealed);
    if (plain === undefined) throw new SecurityProjectError(409, `The login ${r.label} was saved with another key (a restored backup). Save its password and headers again.`);
    return JSON.parse(plain) as Values;
  }

  /** Add one, or change the one with this id: a field left out stays, a null password goes. `hosts` is checked by the caller. */
  save(input: Record<string, unknown> & { hosts?: string[] }, id?: string, now = Date.now()): SecurityLogin {
    const rows = this.rows();
    const old = rows.find((r) => r.id === id);
    if (id && !old) throw new SecurityProjectError(404, 'No such login');
    if (!old && rows.length >= LOGIN_MAX.logins) throw bad(`A project keeps at most ${LOGIN_MAX.logins} logins`);
    const label = input.label === undefined ? old?.label : typeof input.label === 'string' ? input.label.trim() : '';
    if (!label || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(label)) throw bad('label is one word like tenant-b, at most 40 characters');
    if (rows.some((r) => r.id !== id && r.label.toLowerCase() === label.toLowerCase())) throw new SecurityProjectError(409, `There is a login ${label} already`);
    const hosts = input.hosts ?? (old ? (JSON.parse(old.hosts) as string[]) : []);
    if (!hosts.length) throw bad('hosts needs at least one host: the login is sent nowhere else');
    const username = input.username === undefined ? (old?.username ?? '') : input.username;
    if (typeof username !== 'string' || username.length > LOGIN_MAX.username) throw bad(`username is text of at most ${LOGIN_MAX.username} characters`);
    const { password } = input;
    if (password !== undefined && password !== null && (typeof password !== 'string' || !password || password.length > LOGIN_MAX.value)) throw bad(`password is text of 1 to ${LOGIN_MAX.value} characters`);
    // new values for both parts need nothing of the old ones, so a login from a restored backup can be saved again
    const kept = old && (input.headers === undefined || password === undefined) ? this.values(old) : { headers: {} };
    const next: Values = { headers: input.headers === undefined ? kept.headers : checkHeaders(input.headers), password: password === undefined ? kept.password : ((password as string | null) ?? undefined) };
    if (!Object.keys(next.headers).length && !next.password) throw bad('Give headers, a password or both');
    const row: Row = {
      id: old?.id ?? newId('slg'),
      label,
      hosts: JSON.stringify(hosts),
      username: username.trim(),
      header_names: JSON.stringify(Object.keys(next.headers)),
      has_password: Number(!!next.password),
      sealed: '',
      updated_at: now,
    };
    row.sealed = seal(sealKey(this.keyFile, true)!, `security.login.${row.id}`, JSON.stringify(next));
    this.db
      .query(
        `INSERT INTO security_logins (id, account_id, project_id, label, hosts, username, header_names, has_password, sealed, updated_at) VALUES ($id, $acct, $project, $label, $hosts, $username, $header_names, $has_password, $sealed, $updated_at)
         ON CONFLICT(id) DO UPDATE SET label = excluded.label, hosts = excluded.hosts, username = excluded.username, header_names = excluded.header_names, has_password = excluded.has_password, sealed = excluded.sealed, updated_at = excluded.updated_at
         WHERE security_logins.account_id = $acct`,
      )
      .run({ ...row, acct: this.accountId, project: this.projectId } as never);
    return shown(row);
  }

  remove(id: string): boolean {
    return !!this.db.query('DELETE FROM security_logins WHERE account_id = ? AND project_id = ? AND id = ?').run(this.accountId, this.projectId, id).changes;
  }

  /** The login with this label, for a request the hub sends to this host itself. A login is never sent to a host it is not for. */
  role(label: string, host: string): TargetRole | { error: string } {
    const rows = this.rows();
    const r = rows.find((x) => x.label.toLowerCase() === label.trim().toLowerCase());
    if (!r) return { error: `there is no login ${label}; ${rows.length ? `this project has ${rows.map((x) => x.label).join(', ')}` : 'the owner saves one on the project page'}` };
    if (!(JSON.parse(r.hosts) as string[]).some((h) => hostMatches(h, normHost(host)))) return { error: `the login ${r.label} is not for ${host}` };
    try {
      return { label: r.label, username: r.username, ...this.values(r) };
    } catch (err) {
      if (err instanceof SecurityProjectError) return { error: err.message };
      throw err;
    }
  }
}
