/**
 * The evidence map's data, pure (tested in test/review-graph.test.tsx): the
 * documented review rows as project, recorded location, finding and shared
 * remediation nodes, laid out in four columns with no overlaps.
 *
 * Only what the rows record is linked: a finding to the project and the
 * location it was recorded with, and to its remediation text when another
 * row records the same words. Nothing is inferred from similar titles or
 * summaries, findings are never linked to each other, and a missing device,
 * folder, location or fix is never merged with another missing one.
 */
import type { ReviewRow } from '@conclave/core/client';
import type { StateTone } from '@/components/ui/List';

export type EvKind = 'project' | 'asset' | 'finding' | 'fix';
export type StateFilter = 'all' | ReviewRow['state'];

export interface EvNode {
  id: string;
  kind: EvKind;
  label: string;
  /** The second line: device and folder, or the state and location. */
  sub: string;
  /** The findings this node stands for, newest first (one for a finding). */
  rows: ReviewRow[];
  /** The project node it is drawn under (itself for a project; '' for a fix). */
  project: string;
  x: number;
  y: number;
  /** A collapsed project: its findings are counted, not drawn. */
  collapsed?: boolean;
}

export interface EvEdge {
  id: string;
  from: string;
  to: string;
}

export interface EvGraph {
  nodes: EvNode[];
  edges: EvEdge[];
  bounds: { w: number; h: number };
  /** Finding nodes drawn, and the filtered findings left off the map by the limit. */
  drawn: number;
  omitted: number;
}

export const NODE_W = 260;
export const NODE_H = 80;
const ROW = NODE_H + 20;
const GROUP_GAP = 28;
const COL = NODE_W + 58;
const COLUMN: Record<EvKind, number> = { project: 0, asset: 1, finding: 2, fix: 3 };

/** Most finding nodes drawn at once; the list shows the rest. */
export const DRAW_LIMIT = 150;
/** Over this many rows, projects open collapsed. */
export const COLLAPSE_AT = 60;

export const STATE_TONE: Record<ReviewRow['state'], StateTone> = { confirmed: 'ok', partial: 'warn', refuted: 'fault' };
export const STATES: ReviewRow['state'][] = ['confirmed', 'partial', 'refuted'];

// bidi overrides and isolates can reorder what a label seems to say; C0/C1 controls draw as junk
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Untrusted text as one plain line: never markup (React escapes it), no controls or direction overrides, bounded. */
export function clean(v: unknown, max = 500): string {
  const s = typeof v === 'string' ? v.replace(UNSAFE, '').replace(/\s+/g, ' ').trim() : '';
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** A display label, never the grouping key. Only explicit HTTP and source references get a type. */
export function locationInfo(location: string): { kind: 'Endpoint' | 'Source' | 'Location'; label: string; method?: string; line?: string } {
  const label = clean(location, 2000);
  const verb = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|CONNECT)\s+(?=\/|https?:\/\/)/i.exec(label);
  const path = label.slice(verb?.[0].length ?? 0).split(/[?#]/, 1)[0];
  if (verb || /^https?:\/\//i.test(path)) {
    const route = path.replace(/^https?:\/\/(?:[^/]*@)?/i, '');
    return { kind: 'Endpoint', label: route, ...(verb && { method: verb[1].toUpperCase() }) };
  }
  const ref = /(?:^|[\\/])([^\\/]+?)(?::(\d+(?::\d+)?)|#L(\d+)(?:-L?\d+)?)$/.exec(label);
  if (ref) return { kind: 'Source', label: ref[1], line: ref[2] ?? ref[3] };
  return { kind: 'Location', label };
}

export function weaknessTag(title: string): string | undefined {
  return /\bCWE-\d{1,6}\b/i.exec(title)?.[0].toUpperCase();
}

/** A row's state as the desk reads it: an unknown one reads partial. */
export const stateOf = (r: ReviewRow): ReviewRow['state'] => (r.state === 'confirmed' || r.state === 'refuted' ? r.state : 'partial');

/** Node ids from tuples, so no text can collide with a separator or another kind. */
const nid = (kind: EvKind, ...parts: string[]) => `${kind}:${JSON.stringify(parts)}`;

/** The project a row was recorded in: its device and folder, exactly. Without both, the row's own session stands alone. */
export function projectOf(r: ReviewRow): { id: string; label: string; sub: string } {
  const device = clean(r.device, 200);
  const cwd = clean(r.cwd, 300);
  // Keep full values for identity; shortening and folding spaces are for display only.
  if (device && cwd) return { id: nid('project', r.device, r.cwd), label: clean(r.cwd.split('/').filter(Boolean).pop(), 300) || cwd, sub: `${device}, ${cwd}` };
  return { id: nid('project', '', '', r.sessionId), label: clean(r.sessionTitle, 120) || 'Untitled session', sub: device ? `${device}, no folder recorded` : 'No device or folder recorded' };
}

/** The finding's own node id: its session and id, with a count when the same pair repeats. */
function findingIds(rows: ReviewRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = nid('finding', r.sessionId, r.id);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}#${n}` : base;
  });
}

/** The rows a filter shows: one state (or all) and words in the title, location, summary, note, fix, project or session. */
export function filterRows(rows: ReviewRow[], state: StateFilter, query: string): ReviewRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((r) => (state === 'all' || stateOf(r) === state) && (!q || [r.title, r.location, r.summary, r.note, r.fix, r.cwd, r.device, r.sessionTitle].some((v) => typeof v === 'string' && v.toLowerCase().includes(q))));
}

/** Newest first; a missing time sorts last. Ties keep their order. */
export const newestFirst = (rows: ReviewRow[]) => [...rows].sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));

/** Each project's rows, in order of its newest row; within a project, locations in order of their newest row. */
export function groupRows(rows: ReviewRow[]) {
  const ids = findingIds(rows);
  const projects = new Map<string, { id: string; label: string; sub: string; assets: Map<string, { id: string; label: string; items: Array<{ id: string; row: ReviewRow }> }> }>();
  const order = rows.map((_, i) => i).sort((a, b) => (Number(rows[b].createdAt) || 0) - (Number(rows[a].createdAt) || 0));
  for (const i of order) {
    const row = rows[i];
    const p = projectOf(row);
    const proj = projects.get(p.id) ?? { ...p, assets: new Map() };
    projects.set(p.id, proj);
    const loc = clean(row.location, 300);
    // no location recorded: the finding hangs off its project, never off a shared "unknown"
    const aKey = loc ? nid('asset', p.id, row.location) : `${p.id}|none`;
    const asset = proj.assets.get(aKey) ?? { id: aKey, label: loc, items: [] };
    proj.assets.set(aKey, asset);
    asset.items.push({ id: ids[i], row });
  }
  return [...projects.values()];
}

/** The fix text that more than one row records word for word (spacing aside). One row's fix is shown on its finding, not as a node. */
export function sharedFixes(rows: ReviewRow[]): Map<string, ReviewRow[]> {
  const by = new Map<string, ReviewRow[]>();
  for (const r of rows) {
    const f = clean(r.fix, Infinity);
    if (!f) continue;
    const group = by.get(f);
    if (group) group.push(r);
    else by.set(f, [r]);
  }
  for (const [k, v] of by) if (v.length < 2) by.delete(k);
  return by;
}

/**
 * The map: projects in column 1, recorded locations in 2, findings in 3,
 * shared remediation in 4. Findings stack in order; a location and a
 * project sit at the middle of their findings, a fix as near the middle of
 * its findings as the fixes above it allow. Rows past `limit` are counted.
 */
export function buildGraph(rows: ReviewRow[], collapsed: ReadonlySet<string>, limit = DRAW_LIMIT): EvGraph {
  const nodes: EvNode[] = [];
  const edges: EvEdge[] = [];
  const fixOf = new Map<ReviewRow, string>();
  const shared = sharedFixes(rows);
  for (const [text, rs] of shared) for (const r of rs) fixOf.set(r, text);
  const fixLinks = new Map<string, { ys: number[]; findings: string[] }>();
  let y = 0;
  let drawn = 0;
  let omitted = 0;
  for (const p of groupRows(rows)) {
    const all = [...p.assets.values()].flatMap((a) => a.items.map((i) => i.row));
    const top = y;
    const node: EvNode = { id: p.id, kind: 'project', label: p.label, sub: p.sub, rows: all, project: p.id, x: 0, y: 0 };
    nodes.push(node);
    if (collapsed.has(p.id)) {
      node.collapsed = true;
      node.y = y;
      y += ROW + GROUP_GAP;
      continue;
    }
    for (const a of p.assets.values()) {
      const room = Math.max(0, limit - drawn);
      const items = a.items.slice(0, room);
      omitted += a.items.length - items.length;
      if (!items.length) continue;
      const aTop = y;
      for (const it of items) {
        const st = stateOf(it.row);
        nodes.push({ id: it.id, kind: 'finding', label: clean(it.row.title, 200) || 'Untitled finding', sub: [st, clean(it.row.location, 120) || 'no location recorded'].join(', '), rows: [it.row], project: p.id, x: COL * COLUMN.finding, y });
        edges.push({ id: `e:${a.label ? a.id : p.id}>${it.id}`, from: a.label ? a.id : p.id, to: it.id });
        const fix = fixOf.get(it.row);
        if (fix) {
          const l = fixLinks.get(fix) ?? { ys: [], findings: [] };
          l.ys.push(y);
          l.findings.push(it.id);
          fixLinks.set(fix, l);
        }
        y += ROW;
        drawn++;
      }
      if (a.label) {
        nodes.push({ id: a.id, kind: 'asset', label: a.label, sub: `${a.items.length} ${a.items.length === 1 ? 'finding' : 'findings'} recorded here`, rows: a.items.map((i) => i.row), project: p.id, x: COL * COLUMN.asset, y: (aTop + y - ROW) / 2 });
        edges.push({ id: `e:${p.id}>${a.id}`, from: p.id, to: a.id });
      }
    }
    node.y = y > top ? (top + y - ROW) / 2 : top;
    if (y === top) y += ROW;
    y += GROUP_GAP;
  }
  // fixes: wanted at the middle of their findings, pushed down past the one above
  let floor = -Infinity;
  const fixes = [...fixLinks.entries()].map(([text, l]) => ({ text, l, want: l.ys.reduce((s, v) => s + v, 0) / l.ys.length })).sort((a, b) => a.want - b.want);
  for (const f of fixes) {
    const at = Math.max(f.want, floor);
    floor = at + ROW;
    const id = nid('fix', f.text);
    // its rows are every finding that records it, drawn or folded away
    const rs = shared.get(f.text)!;
    nodes.push({ id, kind: 'fix', label: clean(f.text), sub: `Recorded on ${rs.length} findings`, rows: newestFirst(rs), project: '', x: COL * COLUMN.fix, y: at });
    for (const fid of f.l.findings) edges.push({ id: `e:${fid}>${id}`, from: fid, to: id });
  }
  const maxY = Math.max(0, ...nodes.map((n) => n.y + NODE_H));
  const cols = Math.max(1, ...nodes.map((n) => COLUMN[n.kind] + 1));
  return { nodes, edges, bounds: { w: COL * (cols - 1) + NODE_W, h: maxY }, drawn, omitted };
}

/** A node and the nodes one wire away: what a pick lights up. */
export function neighbours(g: EvGraph, id: string | undefined): Set<string> {
  const out = new Set<string>();
  if (!id) return out;
  out.add(id);
  for (const e of g.edges) {
    if (e.from === id) out.add(e.to);
    if (e.to === id) out.add(e.from);
  }
  return out;
}

/** "2 confirmed, 1 partial": counts per state, states with none left out. */
export function stateWords(rows: ReviewRow[]): string {
  return STATES.map((s) => [s, rows.filter((r) => stateOf(r) === s).length] as const)
    .filter(([, n]) => n)
    .map(([s, n]) => `${n} ${s}`)
    .join(', ');
}

/** The dataset's identity: a new set of findings opens fresh (filters, folds and the view reset); edits to the same rows do not. */
export function datasetKey(rows: ReviewRow[]): string {
  let h = 5381;
  const s = rows.map((r) => `${r.sessionId}\u0000${r.id}`).join('\u0001');
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `${rows.length}:${h >>> 0}`;
}
