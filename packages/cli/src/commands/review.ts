/**
 * `conclave review`: your security review findings as the hub recorded them.
 * Read only, except `note`, which saves a note and fix you give it. Nothing
 * here scans, probes or re-checks anything; it reports what is stored.
 */
import { statSync, readFileSync } from 'node:fs';
import { ApiError, type ConclaveClient, type ReviewRow } from '@conclave/core/client/index.ts';
import { REVIEW_NOTE_MAX } from '@conclave/core/client/review.ts';
import { out as p, truncate } from '../ansi';
import { bool, num, str, type ParsedArgs } from '../args';
import { relativeTime } from '../render/format';
import { CliError, getClient, json, print, table } from './shared';

/** The two client calls this command uses. */
export type ReviewApi = Pick<ConclaveClient, 'reviewFindings' | 'saveReviewNote'>;

export const REVIEW_USAGE = [
  'conclave review [ls] [--state S] [--session ID] [--device D] [--cwd P] [--all]',
  'conclave review projects                   findings grouped by project (device + folder) and location',
  'conclave review trace <id>                 what the hub recorded with one finding',
  'conclave review compare <session> <session> two sessions of one project, by title and location',
  'conclave review note <id> --revision N [--note-file F|-] [--fix-file F|-]',
].join('\n       ');

const STATES = ['confirmed', 'partial', 'refuted'] as const;
/** 100 rows a page: at most 5,000 rows are read. */
const PAGE_CAP = 50;
/** Bytes read from a file or stdin at most: REVIEW_NOTE_MAX characters of up to 4 bytes. */
const READ_LIMIT = REVIEW_NOTE_MAX * 4;

/** One line of hub text for the terminal: no control or escape characters. */
export const clean = (s: string | undefined) => (s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim();
const projectOf = (r: ReviewRow) => `${r.device}\u0000${r.cwd}`;
const where = (r: ReviewRow) => `${clean(r.device)} ${clean(r.cwd)}`;

/** Rows newest first. `all` follows the cursor; truncated says rows were left unread. */
export async function fetchRows(api: ReviewApi, opts: { sessionId?: string; all?: boolean } = {}): Promise<{ items: ReviewRow[]; truncated: boolean }> {
  const items: ReviewRow[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let i = 0; i < PAGE_CAP; i++) {
    const r = await api.reviewFindings({ ...(cursor ? { cursor } : {}), ...(opts.sessionId ? { sessionId: opts.sessionId } : {}) });
    items.push(...r.items);
    if (!r.next) return { items, truncated: false };
    if (!opts.all || seen.has(r.next)) return { items, truncated: true };
    seen.add(r.next);
    cursor = r.next;
  }
  return { items, truncated: true };
}

export interface ProjectGroup {
  device: string;
  cwd: string;
  sessions: number;
  counts: Record<ReviewRow['state'], number>;
  /** Locations as recorded, with the states seen there. Rows without one are counted, not listed. */
  assets: Array<{ location: string; findings: number; states: ReviewRow['state'][] }>;
  noLocation: number;
}

export function groupProjects(rows: ReviewRow[]): ProjectGroup[] {
  const by = new Map<string, ReviewRow[]>();
  for (const r of rows) by.set(projectOf(r), [...(by.get(projectOf(r)) ?? []), r]);
  return [...by.values()].map((rs) => {
    const assets = new Map<string, ReviewRow[]>();
    for (const r of rs) if (r.location.trim()) assets.set(r.location.trim(), [...(assets.get(r.location.trim()) ?? []), r]);
    return {
      device: rs[0].device,
      cwd: rs[0].cwd,
      sessions: new Set(rs.map((r) => r.sessionId)).size,
      counts: { confirmed: 0, partial: 0, refuted: 0, ...Object.fromEntries(STATES.map((s) => [s, rs.filter((r) => r.state === s).length])) },
      assets: [...assets].map(([location, a]) => ({ location, findings: a.length, states: [...new Set(a.map((r) => r.state))] })),
      noLocation: rs.filter((r) => !r.location.trim()).length,
    };
  });
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export interface Comparison {
  both: Array<{ a: ReviewRow; b: ReviewRow }>;
  onlyA: ReviewRow[];
  onlyB: ReviewRow[];
  /** Untitled rows, or a title and location found more than once in a session: not matched. */
  ambiguous: ReviewRow[];
}

/** Match two sessions' rows by title and location. A row missing from one side is only that: not recorded there. */
export function compareRows(a: ReviewRow[], b: ReviewRow[]): Comparison {
  const keyed = (rows: ReviewRow[]) => {
    const m = new Map<string, ReviewRow[]>();
    for (const r of rows) {
      const k = norm(r.title) ? `${norm(r.title)}\u0000${norm(r.location)}` : '';
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  };
  const ka = keyed(a);
  const kb = keyed(b);
  const bad = (k: string) => !k || (ka.get(k)?.length ?? 0) > 1 || (kb.get(k)?.length ?? 0) > 1;
  const c: Comparison = { both: [], onlyA: [], onlyB: [], ambiguous: [] };
  for (const [k, rs] of ka) {
    if (bad(k)) c.ambiguous.push(...rs);
    else if (kb.has(k)) c.both.push({ a: rs[0], b: kb.get(k)![0] });
    else c.onlyA.push(rs[0]);
  }
  for (const [k, rs] of kb) {
    if (bad(k)) c.ambiguous.push(...rs);
    else if (!ka.has(k)) c.onlyB.push(rs[0]);
  }
  return c;
}

/** The text of a file the caller named, or stdin for "-". Nothing else is read. At most REVIEW_NOTE_MAX characters, as the hub takes. */
export async function readInput(path: string, stdin: AsyncIterable<Buffer | string> & { isTTY?: boolean } = process.stdin): Promise<string> {
  const text = await readRaw(path, stdin);
  if (text.length > REVIEW_NOTE_MAX) throw new CliError(`${path === '-' ? 'stdin' : path} is over ${REVIEW_NOTE_MAX} characters, the most a note or fix takes.`);
  return text;
}

async function readRaw(path: string, stdin: AsyncIterable<Buffer | string> & { isTTY?: boolean }): Promise<string> {
  if (path === '-') {
    if (stdin.isTTY) throw new CliError('Pipe the text in, e.g. conclave review note <id> --revision N --note-file - < note.md');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of stdin) {
      const buf = typeof c === 'string' ? Buffer.from(c) : c;
      size += buf.length;
      if (size > READ_LIMIT) throw new CliError(`stdin is over ${REVIEW_NOTE_MAX} characters, the most a note or fix takes.`);
      chunks.push(buf);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  let st;
  try {
    st = statSync(path);
  } catch {
    throw new CliError(`Cannot read ${path}.`);
  }
  if (!st.isFile()) throw new CliError(`${path} is not a file.`);
  if (st.size > READ_LIMIT) throw new CliError(`${path} is over ${REVIEW_NOTE_MAX} characters, the most a note or fix takes.`);
  return readFileSync(path, 'utf8');
}

function rowLine(r: ReviewRow): string[] {
  return [r.id, r.state, truncate(clean(r.title) || 'Untitled finding', 40), truncate(clean(r.location), 30), truncate(clean(r.sessionTitle), 24), String(r.revision), relativeTime(r.createdAt)];
}
const HEADER = ['ID', 'STATE', 'TITLE', 'LOCATION', 'SESSION', 'REV', 'RECORDED'];

async function findRow(api: ReviewApi, id: string): Promise<ReviewRow> {
  const { items, truncated } = await fetchRows(api, { all: true });
  const r = items.find((x) => x.id === id);
  if (!r) throw new CliError(truncated ? `No finding ${id} in the newest ${items.length} read.` : `No finding ${id}. \`conclave review\` lists them.`);
  return r;
}

export async function reviewCommand(args: ParsedArgs): Promise<number> {
  const { client } = await getClient(args);
  return runReview(args, client);
}

export async function runReview(args: ParsedArgs, api: ReviewApi): Promise<number> {
  const sub = args._[1] ?? 'ls';
  switch (sub) {
    case 'ls':
    case 'list': {
      const state = str(args, 'state');
      if (state && !(STATES as readonly string[]).includes(state)) throw new CliError(`--state is one of ${STATES.join(', ')}.`);
      const { items, truncated } = await fetchRows(api, { sessionId: str(args, 'session'), all: bool(args, 'all') });
      const rows = items.filter((r) => (!state || r.state === state) && (!str(args, 'device') || r.device === str(args, 'device')) && (!str(args, 'cwd') || r.cwd === str(args, 'cwd')));
      if (bool(args, 'json')) return json({ items: rows, truncated }), 0;
      if (rows.length) print(table(rows.map(rowLine), { header: HEADER }));
      else print(p.dim('No review findings match.'));
      if (truncated) print(p.dim(bool(args, 'all') ? `Only the newest ${items.length} were read.` : 'More on the hub: --all reads every page.'));
      return 0;
    }
    case 'projects': {
      const { items, truncated } = await fetchRows(api, { all: true });
      const groups = groupProjects(items);
      if (bool(args, 'json')) return json({ projects: groups, truncated }), 0;
      if (!groups.length) print(p.dim('No review findings yet.'));
      for (const g of groups) {
        print(`${p.bold(`${clean(g.device)}  ${clean(g.cwd)}`)}  ${g.sessions} session${g.sessions === 1 ? '' : 's'}: ${STATES.map((s) => `${g.counts[s]} ${s}`).join(', ')}`);
        for (const a of g.assets) print(`  ${truncate(clean(a.location), 60)}  ${a.findings}  ${p.dim(a.states.join(', '))}`);
        if (g.noLocation) print(p.dim(`  ${g.noLocation} without a location`));
      }
      if (truncated) print(p.dim(`Only the newest ${items.length} were read; counts may be low.`));
      return 0;
    }
    case 'trace': {
      const id = args._[2];
      if (!id) throw new CliError('Usage: conclave review trace <id>');
      const { items, truncated } = await fetchRows(api, { all: true });
      const r = items.find((x) => x.id === id);
      if (!r) throw new CliError(truncated ? `No finding ${id} in the newest ${items.length} read.` : `No finding ${id}. \`conclave review\` lists them.`);
      const others = items.filter((x) => x.id !== r.id && projectOf(x) === projectOf(r));
      const same = (pick: (x: ReviewRow) => boolean) => others.filter(pick).map((x) => `  ${x.id}  ${x.state}  ${clean(x.title)}  (${clean(x.sessionTitle)}, ${x.sessionId})`);
      if (bool(args, 'json')) return json({ finding: r, sameLocation: others.filter((x) => r.location.trim() && norm(x.location) === norm(r.location)), sameTitle: others.filter((x) => norm(x.title) === norm(r.title)), truncated }), 0;
      const lines = [
        `Finding   ${clean(r.title) || 'Untitled finding'}`,
        `State     ${r.state}, revision ${r.revision}, recorded ${new Date(r.createdAt).toISOString()}`,
        `Session   ${clean(r.sessionTitle)} (${r.sessionId})`,
        `Project   ${where(r)}`,
        `Location  ${clean(r.location) || '(none recorded)'}`,
        `Summary   ${clean(r.summary) || '(none)'}`,
        `Note      ${r.note.trim() ? 'saved' : 'none'}; fix ${r.fix.trim() ? 'saved' : 'none'}`,
      ];
      const loc = r.location.trim() ? same((x) => norm(x.location) === norm(r.location)) : [];
      const tit = same((x) => norm(x.title) === norm(r.title));
      lines.push('', `Same location in this project: ${loc.length || 'none'}`, ...loc, `Same title in this project: ${tit.length || 'none'}`, ...tit);
      lines.push('', 'As recorded by the hub. Nothing was checked again.');
      if (truncated) lines.push(`Only the newest ${items.length} findings were read.`);
      for (const l of lines) print(l);
      return 0;
    }
    case 'compare': {
      const [sa, sb] = [args._[2], args._[3]];
      if (!sa || !sb || sa === sb) throw new CliError('Usage: conclave review compare <session> <other session>');
      const [ra, rb] = await Promise.all([fetchRows(api, { sessionId: sa, all: true }), fetchRows(api, { sessionId: sb, all: true })]);
      if (ra.truncated || rb.truncated) throw new CliError('Too many findings to read them all; no partial comparison.');
      for (const [s, r] of [[sa, ra], [sb, rb]] as const) if (!r.items.length) throw new CliError(`No findings recorded in session ${s}; nothing to compare.`);
      if (projectOf(ra.items[0]) !== projectOf(rb.items[0]) || [...ra.items, ...rb.items].some((x) => projectOf(x) !== projectOf(ra.items[0])))
        throw new CliError(`Not the same project: ${where(ra.items[0])} and ${where(rb.items[0])}.`);
      const c = compareRows(ra.items, rb.items);
      if (bool(args, 'json')) return json({ project: { device: ra.items[0].device, cwd: ra.items[0].cwd }, a: sa, b: sb, ...c }), 0;
      const [na, nb] = [clean(ra.items[0].sessionTitle) || sa, clean(rb.items[0].sessionTitle) || sb];
      const t = (r: ReviewRow) => `${clean(r.title)}${r.location.trim() ? `  ${p.dim(clean(r.location))}` : ''}`;
      print(`${p.bold(where(ra.items[0]))}: A = ${na}, B = ${nb}`);
      print(`\nIn both (${c.both.length})`);
      for (const { a, b } of c.both) print(`  ${a.state === b.state ? a.state : `${a.state} in A, ${b.state} in B`}  ${t(a)}`);
      print(`\nOnly in A (${c.onlyA.length}): not recorded in B. That is not proof it was fixed.`);
      for (const r of c.onlyA) print(`  ${r.state}  ${t(r)}`);
      print(`\nOnly in B (${c.onlyB.length})`);
      for (const r of c.onlyB) print(`  ${r.state}  ${t(r)}`);
      if (c.ambiguous.length) {
        print(`\nNot compared (${c.ambiguous.length}): untitled, or the same title and location more than once in a session`);
        for (const r of c.ambiguous) print(`  ${r.sessionId === sa ? 'A' : 'B'}  ${r.state}  ${t(r) || 'Untitled finding'}`);
      }
      return 0;
    }
    case 'note': {
      const id = args._[2];
      const revision = num(args, 'revision');
      const [nf, ff] = [str(args, 'note-file'), str(args, 'fix-file')];
      if (!id || revision === undefined || !Number.isSafeInteger(revision) || revision < 0 || (!nf && !ff)) throw new CliError(`Usage: ${REVIEW_USAGE.split('\n').pop()!.trim()}`);
      if (nf === '-' && ff === '-') throw new CliError('Only one of --note-file and --fix-file can be stdin.');
      // the side not given keeps its saved text
      const cur = nf && ff ? undefined : await findRow(api, id);
      const body = { note: nf ? await readInput(nf) : cur!.note, fix: ff ? await readInput(ff) : cur!.fix, revision };
      let saved: ReviewRow;
      try {
        saved = await api.saveReviewNote(id, body);
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) throw new CliError(`Finding ${id} changed after revision ${revision}. Nothing was saved. See its revision with conclave review trace ${id}.`);
        throw e;
      }
      if (bool(args, 'json')) return json(saved), 0;
      print(`${p.green('✓')} Saved the ${[nf && 'note', ff && 'fix'].filter(Boolean).join(' and ')} for ${clean(saved.title) || id}, now revision ${saved.revision}.`);
      return 0;
    }
    default:
      throw new CliError(`Unknown review command "${sub}". Try:\n       ${REVIEW_USAGE}`);
  }
}
