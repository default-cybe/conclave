/**
 * The attack map's data, pure (tested in test/review-graph.test.tsx): the
 * review rows and the entry points a hunt mapped, as one tree per project
 * (endpoints and files by path), the findings beside the place they are on,
 * and the weaknesses and fixes they share.
 *
 * Only what was recorded is linked. Two findings are joined for one reason:
 * the hunt recorded that one yields a word the other needs, in the same
 * project. That is a chain to test, not a proven one, and the map says so. A
 * missing device, folder, place, weakness or fix is never merged with
 * another missing one.
 */
import type { ReviewRow, ReviewSurface } from '@conclave/core/client/review';
import type { StateTone } from '@/components/ui/List';

export type EvKind = 'project' | 'asset' | 'finding' | 'weakness' | 'fix';
export type EdgeKind = 'has' | 'on' | 'is' | 'fix' | 'chain';
export type StateFilter = 'all' | ReviewRow['state'];
export type LocKind = 'Endpoint' | 'Source' | 'Location';

export interface EvNode {
  id: string;
  kind: EvKind;
  label: string;
  /** The second line: device and folder, the full path, or the state and place. */
  sub: string;
  /** The findings this node stands for, with everything folded under it, newest first (one for a finding). */
  rows: ReviewRow[];
  x: number;
  y: number;
  w: number;
  h: number;
  /** Has nodes under it in the tree, and whether they are hidden. */
  folds?: boolean;
  collapsed?: boolean;
  loc?: LocKind;
  methods?: string[];
  /** Entry points at or under it that no finding is on. */
  quiet?: number;
}

export interface EvEdge {
  id: string;
  from: string;
  to: string;
  kind: EdgeKind;
  /** A chain's shared word. */
  label?: string;
}

export interface EvGraph {
  nodes: EvNode[];
  edges: EvEdge[];
  bounds: { w: number; h: number };
  /** Findings drawn, and the filtered ones left off by the limit. */
  drawn: number;
  omitted: number;
  /** Counted before folding: places in the tree, and the ones with no finding. */
  places: number;
  quiet: number;
}

const TREE_W = 340;
const INDENT = 18;
const PROJECT_H = 48;
const PLACE_H = 30;
const PLACE_ROW = 38;
const FINDING_W = 330;
const FINDING_H = 66;
const FINDING_ROW = FINDING_H + 10;
const FINDING_X = TREE_W + 64;
const SHARED_W = 240;
const SHARED_H = 54;
const SHARED_ROW = SHARED_H + 12;
const PROJECT_GAP = 30;

/** Most findings drawn at once; the list shows the rest. */
export const DRAW_LIMIT = 150;
/** Over this many rows, projects open folded. */
export const COLLAPSE_AT = 60;
/** A group of more entry points than this opens folded when no finding is under it. */
const QUIET_FOLD = 10;
const CHAIN_LIMIT = 40;

export const STATE_TONE: Record<ReviewRow['state'], StateTone> = { confirmed: 'ok', partial: 'warn', refuted: 'fault' };
export const STATES: ReviewRow['state'][] = ['confirmed', 'partial', 'refuted'];

// bidi overrides and isolates can reorder what a label seems to say; C0/C1 controls draw as junk
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Untrusted text as one plain line: never markup (React escapes it), no controls or direction overrides, bounded. */
export function clean(v: unknown, max = 500): string {
  const s = typeof v === 'string' ? v.replace(UNSAFE, '').replace(/\s+/g, ' ').trim() : '';
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** What a recorded place is. Only explicit HTTP routes and file paths get a type. */
export function locationInfo(location: string): { kind: LocKind; label: string; method?: string; line?: string; path: string } {
  const label = clean(location, Infinity);
  const verb = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|CONNECT)\s+(?=\/|https?:\/\/)/i.exec(label);
  const path = label.slice(verb?.[0].length ?? 0).split(/[?#]/, 1)[0];
  if (verb || /^https?:\/\//i.test(path)) {
    const route = path.replace(/^https?:\/\/(?:[^/]*@)?/i, '');
    return { kind: 'Endpoint', label: route, path: route, ...(verb && { method: verb[1].toUpperCase() }) };
  }
  const ref = /^(.*?)(?::(\d+)(?::\d+)?(?:-\d+)?|#L(\d+)(?:-L?\d+)?)$/.exec(label);
  const file = ref ? ref[1] : label;
  if (ref ? file && !/\s/.test(file) : /^\S*[\\/]\S*\.[a-z0-9]{1,8}$/i.test(file)) return { kind: 'Source', label: file.split(/[\\/]/).pop() || file, path: file, line: ref?.[2] ?? ref?.[3] };
  return { kind: 'Location', label, path: label };
}

/** The recorded CWE, else one the title names. */
export function weaknessOf(r: Pick<ReviewRow, 'title' | 'cwe'>): string | undefined {
  return r.cwe ?? /\bCWE-\d{1,5}\b/i.exec(r.title)?.[0].toUpperCase();
}

/** A row's state as the desk reads it: an unknown one reads partial. */
export const stateOf = (r: ReviewRow): ReviewRow['state'] => (r.state === 'confirmed' || r.state === 'refuted' ? r.state : 'partial');

/** Nothing left to do on it: refuted by the hunt, or fixed or dismissed by the owner. Drawn quiet. */
export const spent = (r: ReviewRow) => !!r.status || stateOf(r) === 'refuted';

/** How bad the live findings under a node are, for its colour: a confirmed one, else an open one. */
export const heat = (rows: ReviewRow[]) => {
  const live = rows.filter((r) => !spent(r));
  return live.some((r) => stateOf(r) === 'confirmed') ? 'hot' : live.length ? 'warm' : undefined;
};

/** Node ids from tuples, so no text can collide with a separator or another kind. */
const nid = (kind: EvKind, ...parts: string[]) => `${kind}:${JSON.stringify(parts)}`;

/** The project a row was recorded in: its device and folder, exactly. Without both, the row's own session stands alone. */
export function projectOf(r: Pick<ReviewRow, 'device' | 'cwd' | 'sessionId'> & { sessionTitle?: string }): { id: string; label: string; sub: string } {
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

/** The rows a filter shows: one state (or all) and words in what the row records. */
export function filterRows(rows: ReviewRow[], state: StateFilter, query: string): ReviewRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((r) => (state === 'all' || stateOf(r) === state) && (!q || [r.title, r.location, r.entry, r.cwe, r.huntClass, r.summary, r.note, r.fix, r.cwd, r.device, r.sessionTitle].some((v) => typeof v === 'string' && v.toLowerCase().includes(q))));
}

const time = (r: ReviewRow) => Number(r.createdAt) || 0;

/** Newest first; a missing time sorts last. Ties keep their order. */
export const newestFirst = (rows: ReviewRow[]) => [...rows].sort((a, b) => time(b) - time(a));

type Item = { id: string; row: ReviewRow };

/** Every row with its node id, newest first. */
function itemsOf(rows: ReviewRow[]): Item[] {
  const ids = findingIds(rows);
  return rows.map((row, i) => ({ id: ids[i], row })).sort((a, b) => time(b.row) - time(a.row));
}

/** Each project's rows, in order of its newest row; within a project, locations in order of their newest row. The list view. */
export function groupRows(rows: ReviewRow[]) {
  const projects = new Map<string, { id: string; label: string; sub: string; assets: Map<string, { id: string; label: string; items: Item[] }> }>();
  for (const item of itemsOf(rows)) {
    const p = projectOf(item.row);
    const proj = projects.get(p.id) ?? { ...p, assets: new Map() };
    projects.set(p.id, proj);
    const loc = clean(item.row.location, 300);
    // no location recorded: the finding hangs off its project, never off a shared "unknown"
    const aKey = loc ? nid('asset', p.id, item.row.location) : `${p.id}|none`;
    const asset = proj.assets.get(aKey) ?? { id: aKey, label: loc, items: [] };
    proj.assets.set(aKey, asset);
    asset.items.push(item);
  }
  return [...projects.values()];
}

/** The fix text that more than one row records word for word (spacing aside). One row's fix is shown on its finding, not as a node. */
export function sharedFixes(rows: ReviewRow[]): Map<string, ReviewRow[]> {
  const by = new Map<string, ReviewRow[]>();
  for (const r of rows) {
    const f = clean(r.fix, Infinity);
    if (f) by.set(f, [...(by.get(f) ?? []), r]);
  }
  for (const [k, v] of by) if (v.length < 2) by.delete(k);
  return by;
}

export interface Chain {
  from: ReviewRow;
  to: ReviewRow;
  word: string;
}

/** Pairs in one project where one finding yields a word the other needs. Refuted and closed findings lead nowhere. */
export function chainsOf(rows: ReviewRow[]): Chain[] {
  const live = rows.filter((r) => !spent(r));
  const out: Chain[] = [];
  for (const from of live) {
    if (!from.yields) continue;
    for (const to of live) if (to !== from && to.needs?.includes(from.yields) && projectOf(to).id === projectOf(from).id) out.push({ from, to, word: from.yields });
  }
  return out.slice(0, CHAIN_LIMIT);
}

// ---------------------------------------------------------------------------
// The path tree
// ---------------------------------------------------------------------------

/** One path prefix, a recorded place, or both (/orders and /orders/{id}). */
interface Place {
  key: string;
  label: string;
  full: string;
  loc: LocKind;
  /** Recorded itself, not only a prefix of something recorded. */
  own: boolean;
  methods: Set<string>;
  items: Item[];
  children: Map<string, Place>;
}

const PARAM = /^(\d+|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|:[\w-]+|\[[\w-]+\]|\{[\w-]+\}|<[\w:-]+>)$/i;

/** The steps from the project to a place. A route's parameters all read {id}, so :id and {invoiceId} are one place. */
function stepsOf(location: string): { loc: LocKind; steps: string[]; method?: string } {
  const info = locationInfo(location);
  if (info.kind === 'Location') return { loc: info.kind, steps: [info.path] };
  const lead = /^[\\/]/.test(info.path);
  const route = info.kind === 'Endpoint';
  const steps = info.path
    .split(route ? '/' : /[\\/]/)
    .filter(Boolean)
    .map((p, i) => (i || lead ? '/' : '') + (route && PARAM.test(p) ? '{id}' : p));
  return { loc: info.kind, steps: steps.length ? steps : ['/'], method: info.method };
}

/** One key for a method and path, whatever its parameters are called. */
export function placeKey(location: string): string {
  const { loc, steps, method = '' } = stepsOf(location);
  return [loc, method, steps.join('')].join('\u0000');
}

function put(root: Map<string, Place>, location: string): Place {
  const { loc, steps, method } = stepsOf(location);
  let level = root;
  let at!: Place;
  let full = '';
  for (const step of steps) {
    full += step;
    const key = `${loc}\u0000${full}`;
    at = level.get(key) ?? { key, label: step, full, loc, own: false, methods: new Set(), items: [], children: new Map() };
    level.set(key, at);
    level = at.children;
  }
  at.own = true;
  if (method) at.methods.add(method);
  return at;
}

const under = <T>(p: Place, of: (p: Place) => T[]): T[] => [...of(p), ...[...p.children.values()].flatMap((c) => under(c, of))];
const itemsUnder = (p: Place) => under(p, (x) => x.items);
const ownUnder = (p: Place) => under(p, (x) => (x.own ? [x] : []));
const quietUnder = (p: Place) => ownUnder(p).filter((x) => !x.items.length).length;

const LOC_ORDER: LocKind[] = ['Endpoint', 'Source', 'Location'];

/** One level of the tree. A prefix with one thing under it is one node: /api/coupons/validate, not three. */
function squash(places: Map<string, Place>): Place[] {
  return [...places.values()]
    .map((p) => {
      let at = p;
      while (!at.own && at.children.size === 1) {
        const only = [...at.children.values()][0];
        at = { ...only, label: at.label + only.label };
      }
      return at;
    })
    // places with findings first, then by name
    .sort((a, b) => Number(!itemsUnder(a).length) - Number(!itemsUnder(b).length) || LOC_ORDER.indexOf(a.loc) - LOC_ORDER.indexOf(b.loc) || a.full.localeCompare(b.full));
}

export interface GraphOptions {
  surface?: ReviewSurface[];
  /** Whether a project or group is folded, given how it opens. */
  folded?: (id: string, opens: boolean) => boolean;
  /** Leave out entry points with no finding on or under them. */
  hideQuiet?: boolean;
}

/**
 * The map: one tree per project on the left, indented by path; a finding level
 * with the place it is on; the weaknesses and shared fixes on the right, as
 * near the middle of their findings as the ones above allow.
 */
export function buildGraph(rows: ReviewRow[], { surface = [], folded = (_id, opens) => opens, hideQuiet = false }: GraphOptions = {}): EvGraph {
  const nodes: EvNode[] = [];
  const edges: EvEdge[] = [];
  const at = new Map<ReviewRow, { id: string; y: number }>();
  let y = 0;
  let drawn = 0;
  let omitted = 0;
  let places = 0;
  let quiet = 0;

  type Project = ReturnType<typeof projectOf> & { root: Map<string, Place>; loose: Item[] };
  const projects = new Map<string, Project>();
  const projectFor = (r: Parameters<typeof projectOf>[0]) => {
    const p = projectOf(r);
    const made = projects.get(p.id) ?? { ...p, root: new Map(), loose: [] };
    projects.set(p.id, made);
    return made;
  };
  for (const item of itemsOf(rows)) {
    const p = projectFor(item.row);
    // the route it is reached by, else the code it is in; neither: it hangs off the project itself
    const where = [item.row.entry, item.row.location].find((w) => clean(w));
    (where ? put(p.root, where).items : p.loose).push(item);
  }
  for (const s of surface) for (const e of s.entries) if (clean(e.entry)) put(projectFor(s).root, e.entry);

  /** Draws findings from the top of a block and returns the height they need. */
  const findings = (items: Item[], from: string) => {
    const shown = items.slice(0, DRAW_LIMIT - drawn);
    omitted += items.length - shown.length;
    shown.forEach(({ id, row }, i) => {
      const top = y + i * FINDING_ROW;
      nodes.push({ id, kind: 'finding', label: clean(row.title, 200) || 'Untitled finding', sub: `${row.status ?? stateOf(row)}, ${clean(row.location, 120) || 'no location recorded'}`, rows: [row], x: FINDING_X, y: top, w: FINDING_W, h: FINDING_H });
      edges.push({ id: `on:${from}>${id}`, from, to: id, kind: 'on' });
      at.set(row, { id, y: top });
    });
    drawn += shown.length;
    return shown.length * FINDING_ROW;
  };

  const place = (p: Place, project: string, parent: string, depth: number) => {
    const all = itemsUnder(p);
    if (hideQuiet && !all.length) return;
    const id = nid('asset', project, p.key);
    const kids = squash(p.children);
    const collapsed = kids.length > 0 && folded(id, kids.length > QUIET_FOLD && kids.every((k) => !itemsUnder(k).length));
    const x = Math.min(depth, 8) * INDENT;
    edges.push({ id: `has:${parent}>${id}`, from: parent, to: id, kind: 'has' });
    const height = findings(p.items, id);
    nodes.push({
      id, kind: 'asset', label: p.loc === 'Source' ? p.label.replace(/^\/(?=.)/, '') : p.label, sub: p.full, rows: newestFirst(all.map((i) => i.row)),
      // level with the middle of its first finding
      x, y: y + (height ? (FINDING_H - PLACE_H) / 2 : 0), w: TREE_W - x, h: PLACE_H,
      folds: kids.length > 0, collapsed, loc: p.loc, methods: [...p.methods].sort(), quiet: quietUnder(p),
    });
    y += Math.max(PLACE_ROW, height);
    if (!collapsed) for (const k of kids) place(k, project, id, depth + 1);
  };

  for (const p of projects.values()) {
    const top = squash(p.root);
    const all = [...p.loose, ...top.flatMap(itemsUnder)];
    const silent = top.reduce((n, t) => n + quietUnder(t), 0);
    places += top.flatMap(ownUnder).length;
    quiet += silent;
    // one project folded is a map with a single mark on it
    const collapsed = folded(p.id, projects.size > 1 && rows.length > COLLAPSE_AT);
    nodes.push({ id: p.id, kind: 'project', label: p.label, sub: p.sub, rows: newestFirst(all.map((i) => i.row)), x: 0, y, w: TREE_W, h: PROJECT_H, folds: true, collapsed, quiet: silent });
    if (collapsed) {
      y += PROJECT_H + PROJECT_GAP;
      continue;
    }
    y += Math.max(PROJECT_H + 10, findings(p.loose, p.id));
    for (const t of top) place(t, p.id, p.id, 1);
    y += PROJECT_GAP;
  }

  // what the drawn findings share: their weakness, and a fix recorded word for word
  const byWeakness = new Map<string, ReviewRow[]>();
  for (const r of rows) {
    const w = weaknessOf(r);
    if (w) byWeakness.set(w, [...(byWeakness.get(w) ?? []), r]);
  }
  const chains = chainsOf(rows).filter((c) => at.has(c.from) && at.has(c.to));
  // a chain bows out between the columns, so its word needs room there
  const sharedX = FINDING_X + FINDING_W + (chains.length ? 190 : 72);
  const shared = [
    ...[...byWeakness].map(([label, rs]) => ({ kind: 'weakness' as const, edge: 'is' as const, label, rs })),
    ...[...sharedFixes(rows)].map(([label, rs]) => ({ kind: 'fix' as const, edge: 'fix' as const, label, rs })),
  ]
    .map((s) => ({ ...s, on: s.rs.flatMap((r) => at.get(r) ?? []) }))
    .filter((s) => s.on.length)
    .map((s) => ({ ...s, mid: s.on.reduce((n, o) => n + o.y, 0) / s.on.length + (FINDING_H - SHARED_H) / 2 }))
    .sort((a, b) => a.mid - b.mid);
  let floor = 0;
  for (const s of shared) {
    const top = Math.max(s.mid, floor);
    floor = top + SHARED_ROW;
    const id = nid(s.kind, s.label);
    nodes.push({ id, kind: s.kind, label: clean(s.label), sub: `Recorded on ${s.rs.length} ${s.rs.length === 1 ? 'finding' : 'findings'}`, rows: newestFirst(s.rs), x: sharedX, y: top, w: SHARED_W, h: SHARED_H });
    for (const o of s.on) edges.push({ id: `${s.edge}:${o.id}>${id}`, from: o.id, to: id, kind: s.edge });
  }
  const named = new Set<string>();
  for (const c of chains) {
    const from = at.get(c.from)!.id;
    const to = at.get(c.to)!.id;
    // one label where the chains leave a finding, not one per arrow
    edges.push({ id: `chain:${from}>${to}`, from, to, kind: 'chain', label: named.has(from) ? undefined : c.word });
    named.add(from);
  }
  return { nodes, edges, bounds: { w: Math.max(0, ...nodes.map((n) => n.x + n.w)), h: Math.max(0, ...nodes.map((n) => n.y + n.h)) }, drawn, omitted, places, quiet };
}

/**
 * What a pick lights up: the findings it stands for, the path to each, their
 * weaknesses and fixes. A picked finding also lights the ones it chains with.
 */
export function related(g: EvGraph, id: string | undefined): Set<string> {
  const out = new Set<string>();
  const start = id && g.nodes.find((n) => n.id === id);
  if (!start) return out;
  out.add(start.id);
  const hits = new Set<string>();
  if (start.kind === 'finding') {
    hits.add(start.id);
    for (const e of g.edges) if (e.kind === 'chain' && (e.from === start.id || e.to === start.id)) hits.add(e.from).add(e.to);
  } else if (start.kind === 'weakness' || start.kind === 'fix') {
    for (const e of g.edges) if (e.to === start.id) hits.add(e.from);
  } else {
    // edges are in tree order: the one to a parent comes before the ones to its children
    for (const e of g.edges) if (e.kind === 'has' && out.has(e.from)) out.add(e.to);
    for (const e of g.edges) if (e.kind === 'on' && out.has(e.from)) hits.add(e.to);
  }
  for (const h of hits) {
    out.add(h);
    for (const e of g.edges) if (e.from === h && (e.kind === 'is' || e.kind === 'fix')) out.add(e.to);
  }
  const parent = new Map(g.edges.filter((e) => e.kind === 'has' || e.kind === 'on').map((e) => [e.to, e.from]));
  for (const n of [...out]) for (let up = parent.get(n); up && !out.has(up); up = parent.get(up)) out.add(up);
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
