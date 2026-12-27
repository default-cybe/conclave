// Browser-safe contract. Never resolve files, execute commands or render HTML here.
export const SURFACE_CATALOG = 'conclave:kit/1';
export const CAPS = { spec: 65536, data: 262144, html: 524288, patch: 32768, components: 200, depth: 8, fields: 64, records: 1000, assets: 8, actions: 8, runs: 8, open: 6 } as const;
export type Literal = string | number | boolean | null;
export type Binding = { '@path': string };
export type FieldSpec =
  | { type: 'number'; min: number; max: number; step?: number; unit?: string; writable?: boolean; resetTo?: number }
  | { type: 'range'; min: number; max: number; step?: number; unit?: string; writable?: boolean; minGap?: number }
  | { type: 'boolean'; writable?: boolean }
  | { type: 'enum'; options: { id: string; label: string }[]; multiple?: boolean; writable?: boolean }
  | { type: 'string'; maxLength: number; multiline?: boolean; writable?: boolean }
  | { type: 'color'; alpha?: boolean; writable?: boolean }
  | { type: 'points'; maxPoints: number; x: [number, number]; y: [number, number]; writable?: boolean }
  | { type: 'ids'; writable?: boolean }
  | { type: 'records'; key: string; columns?: string[] }
  | { type: 'media' } | { type: 'json' };
export type FieldType = FieldSpec['type'];
export type AssetRef = { path: string } | { toolUseId: string; image?: number };
export interface RunSpec {
  tool: 'Bash' | 'RenderFile'; on: 'action'; input: Record<string, string>;
  timeoutMs?: number;
  output?: { field: string; kind: 'image' | 'video' | 'audio' | 'json' | 'text' };
}
export interface ActionSpec { label: string; intent?: 'primary' | 'neutral' | 'danger'; run?: string; submit?: boolean; confirm?: string }
export interface Component {
  id: string; component: KitName; label?: string; help?: string;
  children?: string[] | { path: string; componentId: string };
  visibleWhen?: Binding & { equals: Literal }; disabled?: boolean | Binding;
  action?: { event: { name: string; context?: Record<string, Literal | Binding> } };
  [prop: string]: unknown;
}
export interface SurfaceSpec {
  v: 1; surfaceId: string; catalogId: typeof SURFACE_CATALOG; title: string; need?: string; placement: 'inline' | 'panel';
  components?: Component[]; html?: string; dataModel: Record<string, unknown>; fields: Record<string, FieldSpec>;
  assets?: Record<string, AssetRef>; actions?: Record<string, ActionSpec>; runs?: Record<string, RunSpec>; tellAgent?: string[]; template?: string;
}
export interface SurfaceOffer { offerId: string; title: string; brief: string; placement: 'inline' | 'panel'; because: string }
export type JsonPatchOp = { op: 'add' | 'replace' | 'remove'; path: string; value?: unknown };
export type ShowSurfaceInput =
  | ({ op: 'offer' } & SurfaceOffer)
  | { op: 'create'; offerId: string; spec: SurfaceSpec }
  | { op: 'create'; template: string; surfaceId: string; assets?: SurfaceSpec['assets']; dataModel: SurfaceSpec['dataModel']; runs?: SurfaceSpec['runs'] }
  | { op: 'update'; surfaceId: string; patch: JsonPatchOp[] }
  | { op: 'components'; surfaceId: string; components: Component[]; remove?: string[] }
  | { op: 'close'; surfaceId: string; note?: string };
export type SurfaceInput = { baseRevision: number } & ({ changes: { field: string; value: unknown }[] } | { invoke: string });
export interface SurfaceLayout { order?: string[]; hidden?: string[]; labels?: Record<string, string> }
export interface SurfaceState {
  initialNumbers?: Record<string,number>;
  exports?: Record<string,{ asset:string; extension:string; revision:number; settings:Record<string,unknown> }>;
  spec: SurfaceSpec; revision: number; dataModel: SurfaceSpec['dataModel']; layout?: SurfaceLayout; dismissed?: boolean }
export interface SurfaceSnapshot { surfaces: SurfaceState[]; offers: SurfaceOffer[]; accepted?: SurfaceOffer; dismissedOffer?: SurfaceOffer; offerRevision?: number }
export interface SurfaceTemplate { revision: number; id: string; name: string; pinned: boolean; spec: Omit<SurfaceSpec,'runs'|'assets'|'template'|'html'>; layout?: SurfaceLayout; assetSlots: string[]; uses: number; createdAt: number }
// Preview and save use the same projection. Only existing display strings can be edited.
export function pinStructure({ spec, layout }: SurfaceState, name: string, changes: Record<string,string> = {}) {
  const { assets, runs, template, dataModel, need, html, ...structure } = spec;
  const body = structuredClone({ spec: { ...structure, surfaceId:'template', title:name, dataModel:{} }, layout, assetSlots:Object.keys(assets ?? {}) });
  const labels: Record<string,string> = {};
  function edit(prefix: string, object: Record<string,any>, keys: string[]) {
    for (const k of keys) {
      if (typeof object[k] !== 'string') continue;
      const key = `${prefix}.${k}`;
      labels[key] = object[k];
      if (Object.hasOwn(changes,key)) object[k] = changes[key];
    }
  }
  for (const c of body.spec.components ?? []) edit(c.id,c,['label','onLabel','offLabel','triggerLabel','unit','units']);
  for (const [id,a] of Object.entries(body.spec.actions ?? {})) edit(`action.${id}`,a,['label','confirm']);
  for (const [id,f] of Object.entries(body.spec.fields)) {
    if (f.type === 'enum') f.options.forEach((option,i) => edit(`${id}.option.${i}`,option,['label']));
    if ('unit' in f) edit(`field.${id}`,f,['unit']);
  }
  if (body.layout?.labels) edit('layout.labels',body.layout.labels,Object.keys(body.layout.labels));
  return { body, labels };
}

export interface SurfaceEvent {
  type: 'surface.updated'; sessionId: string; surfaceId: string; revision: number;
  op: ShowSurfaceInput['op'] | 'input' | 'run' | 'offer.closed' | 'layout'; by: 'agent' | 'owner' | 'run' | 'hub';
  spec?: SurfaceSpec; offer?: SurfaceOffer; components?: Component[]; remove?: string[]; patch?: JsonPatchOp[]; baseRevision?: number; layout?: SurfaceLayout;
}

export interface KitEntry { props: Record<string, string>; binds?: FieldType[]; children?: 'list' | 'template'; live?: string[] }
const input = (type: FieldType, props: KitEntry['props'] = {}): KitEntry => ({ binds: [type], props: { value: type, ...props } });
const photo = 'brightness contrast saturate hue grayscale sepia invert blur opacity exposure highlights shadows temperature tint gamma levels curve'.split(' ');
export const KIT: Record<KitName, KitEntry> = catalog();
export type KitName = keyof ReturnType<typeof catalog>;
function catalog() {
  return {
    Slider: input('number', { neutral: 'number', ticks: 'array' }), Dial: input('number', { neutral: 'number', sensitivity: 'number', wrap: 'boolean' }),
    Number: input('number', { precision: 'number' }), Range: input('range', { handleLabels: 'strings' }), Toggle: input('boolean', { onLabel: 'string', offLabel: 'string' }),
    Segmented: input('enum'), Select: input('enum', { searchable: 'boolean' }), Color: input('color', { swatches: 'strings' }),
    TextField: input('string', { placeholder: 'string' }), Curve: input('points', { axisLabels: 'strings', interpolation: 'string', lockEnds: 'boolean' }),
    Image: { props: { source: 'asset', alt: 'string', fit: 'string', adjust: 'adjust', zoom: 'number', cropEnabled: 'boolean', aspect: 'number' }, live: [...photo, 'rotate', 'flipX', 'flipY', 'zoom'] },
    Compare: { props: { before: 'asset', after: 'asset', labels: 'strings', mode: 'wipe|side|blink', divider: 'number', syncZoom: 'boolean', adjust: 'adjust' }, live: photo },
    Video: { props: { source: 'asset', clock: 'string', timeline: 'boolean', trim: 'range', markers: 'array', snap: 'number', adjust: 'adjust' }, live: 'time playing trim speed volume muted loop'.split(' ') },
    Waveform: { props: { source: 'asset', peaks: 'array', channels: 'number', clock: 'string', selection: 'range', loop: 'boolean', markers: 'array', adjust: 'adjust' }, live: 'gain pan mute loop selection'.split(' ') },
    Table: { props: { rows: 'array', columns: 'array', selectionMode: 'string', selectedIds: 'ids', pageSize: 'number' } },
    Chart: { props: { kind: 'line|bar|scatter|area', rows: 'array', x: 'string', y: 'string', series: 'string', units: 'string', brush: 'boolean', selectedIds: 'ids' } },
    Timeline: { props: { items: 'array', lanes: 'array', window: 'range', zone: 'string', snap: 'number', editable: 'boolean', selectedIds: 'ids' } },
    Board: { props: { lanes: 'array', cards: 'array', groupBy: 'string', cardFields: 'strings', reorder: 'boolean', selectedIds: 'ids' } },
    Graph: { props: { nodes: 'array', edges: 'array', layout: 'string', direction: 'string', edgeLabels: 'boolean', expandedIds: 'ids', selectedIds: 'ids' } },
    Metric: { props: { value: 'literal', unit: 'string', format: 'string', baseline: 'number', target: 'number', status: 'string', asOf: 'string' } },
    Progress: { props: { done: 'number', total: 'number', phase: 'string', status: 'string', detail: 'string', follow: 'follow' } },
    Log: { props: { stream: 'array', levels: 'strings', follow: 'boolean', maxLines: 'number', paused: 'boolean' } },
    Group: { children: 'template' as const, props: { direction: 'row|column', wrap: 'boolean', collapsible: 'boolean', open: 'boolean' } },
    Tabs: { children: 'list' as const, props: { labels: 'strings', activeId: 'string' } },
    Split: { children: 'list' as const, props: { axis: 'string', ratio: 'number', minSizes: 'array', stackOrder: 'strings' } },
    Sheet: { children: 'list' as const, props: { triggerLabel: 'string', edge: 'string', open: 'boolean', returnFocusId: 'string' } },
    Text: { props: { text: 'literal' } }, Button: { props: { action: 'action' } }, Buttons: { children: 'list' as const, props: { primaryId: 'string' } },
  };
}

export const isObject = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x) && Object.getPrototypeOf(x) === Object.prototype;
export const validId = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(x) && !(x in Object.prototype) && x !== 'prototype';
export const validSurfaceId = (x: unknown): x is string => validId(x) && /^[a-z0-9][a-z0-9_-]*$/.test(x);
export const text = (x: unknown, max = 2000): x is string => typeof x === 'string' && !!x.trim() && x.length <= max;
export const only = (obj: unknown, keys: string): obj is Record<string, any> => isObject(obj) && Object.keys(obj).every(k => keys.split(' ').includes(k));
export const bytes = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every(v => typeof v === 'string');
const unique = (a: unknown[]) => new Set(a).size === a.length;
const literal = (x: unknown) => x === null || typeof x === 'string' || typeof x === 'boolean' || Number.isFinite(x);
const pair = (x: unknown): x is [number, number] => Array.isArray(x) && x.length === 2 && x.every(Number.isFinite) && x[0] <= x[1];
const safeJson = (x: unknown, depth = 0): boolean => depth < 20 && (literal(x) ? typeof x !== 'string' || x.length <= 2000 : Array.isArray(x) ? x.every(v => safeJson(v, depth + 1)) : isObject(x) && Object.entries(x).every(([k,v]) => !(k in Object.prototype) && k !== 'prototype' && safeJson(v, depth + 1)));
export const NOTE_LIMIT = 4000;
export const SUBMIT_TOO_LONG = `Shorten these values to send them. The limit is ${NOTE_LIMIT} characters including field names and escaping.`;
export const surfaceData = (value: unknown) => JSON.stringify(value).replaceAll('<','\\u003c').replaceAll('>','\\u003e');
export function submission({spec, dataModel}: SurfaceState) {
  return Object.fromEntries(Object.entries(dataModel).filter(([key]) => writable(spec.fields[key])));
}
export function writable(f?: FieldSpec): boolean { return !!f && 'writable' in f && f.writable === true; }
function fieldValid(f: FieldSpec): boolean {
  if (!isObject(f)) return false;
  const base = 'type writable ';
  if ('writable' in f && typeof f.writable !== 'boolean') return false;
  switch (f.type) {
    case 'number': case 'range':
      return only(f, base + 'min max step unit ' + (f.type === 'range' ? 'minGap' : 'resetTo')) && pair([f.min, f.max]) &&
        (f.step === undefined || (Number.isFinite(f.step) && f.step > 0)) && (f.unit === undefined || text(f.unit, 32)) &&
        (f.type === 'number' ? f.resetTo === undefined || validValue(f, f.resetTo) : f.minGap === undefined || (Number.isFinite(f.minGap) && f.minGap >= 0 && f.minGap <= f.max - f.min));
    case 'enum': return only(f, base + 'options multiple') && (f.multiple === undefined || typeof f.multiple === 'boolean') && Array.isArray(f.options) && !!f.options.length && f.options.every(o => only(o, 'id label') && typeof o.id === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(o.id) && text(o.label)) && unique(f.options.map(o => o.id));
    case 'points': return only(f, base + 'x y maxPoints') && pair(f.x) && pair(f.y) && Number.isInteger(f.maxPoints) && f.maxPoints > 0 && f.maxPoints <= 1000;
    case 'string': return only(f, base + 'maxLength multiline') && Number.isInteger(f.maxLength) && f.maxLength > 0 && f.maxLength <= 20000 && (f.multiline === undefined || typeof f.multiline === 'boolean');
    case 'color': return only(f, base + 'alpha') && (f.alpha === undefined || typeof f.alpha === 'boolean');
    case 'boolean': case 'ids': return only(f, base);
    case 'media': case 'json': return only(f, 'type');
    case 'records': return only(f, 'type key columns') && validId(f.key) && (f.columns === undefined || strings(f.columns));
    default: return false;
  }
}
export function validValue(f: FieldSpec, v: unknown): boolean {
  switch (f.type) {
    case 'number': case 'range': {
      const ok = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= f.min && n <= f.max && (!f.step || Math.abs((n - f.min) / f.step - Math.round((n - f.min) / f.step)) < 1e-8);
      return f.type === 'number' ? ok(v) : pair(v) && v.every(ok) && v[1] - v[0] >= (f.minGap ?? 0);
    }
    case 'string': return typeof v === 'string' && v.length <= f.maxLength;
    case 'boolean': return typeof v === 'boolean';
    case 'enum': return f.multiple ? strings(v) && unique(v) && v.every(id => f.options.some(o => o.id === id)) : f.options.some(o => o.id === v);
    case 'ids': return strings(v) && v.length <= 1000 && unique(v) && v.every(id => text(id, 128));
    case 'color': return typeof v === 'string' && (f.alpha ? /^#[\da-f]{6}([\da-f]{2})?$/i : /^#[\da-f]{6}$/i).test(v);
    case 'points': return Array.isArray(v) && v.length <= f.maxPoints && v.every((p,i) => only(p, 'x y') && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= f.x[0] && p.x <= f.x[1] && p.y >= f.y[0] && p.y <= f.y[1] && (!i || p.x > v[i-1].x));
    case 'records': return Array.isArray(v) && v.length <= CAPS.records && v.every(r => isObject(r) && (text(r[f.key]) || Number.isFinite(r[f.key])) && safeJson(r)) && unique(v.map(r => String(r[f.key])));
    case 'media': return only(v, 'asset revision') && validId(v.asset) && Number.isSafeInteger(v.revision) && v.revision >= 0;
    case 'json': return safeJson(v);
    default: return false;
  }
}

// Single simple command, not shell source. Dynamic paths must occupy a whole argument.
export function renderRun(s: SurfaceSpec, run: RunSpec, paths?: Record<string,string>, out?: string): Record<string, unknown> {
  const { input } = run;
  const bad = (): never => { throw new Error('Invalid run or unsafe placeholder'); };
  if (run.tool === 'RenderFile') {
    if (!only(input, 'path format width') || !text(input.path) || !/^[\w.-]+\.(md|html|svg)$/.test(input.path) || !['png','pdf'].includes(input.format!)) bad();
    if (!('width' in input)) return { ...input };
    if (typeof input.width !== 'string') return bad();
    const key = /^\{\{([\w-]+)\}\}$/.exec(input.width)?.[1];
    if (!key || !validId(key) || s.fields[key]?.type !== 'number') return bad();
    return { ...input, width: s.dataModel[key] };
  }
  if (run.tool !== 'Bash' || !only(input, 'command') || !text(input.command)) return bad();
  if (/[\x00-\x1f\x7f]/.test(input.command)) bad();
  const words = input.command.trim().split(/ +/);
  if (!/^[a-zA-Z][\w.-]*$/.test(words[0]!)) bad();
  const command = words.map(word => {
    const slot = /^\{\{(asset|out):([\w-]+)\}\}$/.exec(word);
    if (slot) {
      const k = slot[2]!;
      if (slot[1] === 'asset' ? !validId(k) || !s.assets?.[k] : !/^(png|jpg|webp|gif|mp4|webm|mov|wav|mp3|m4a|ogg)$/.test(k)) bad();
      if (!paths) return word;
      const path = slot[1] === 'asset' ? paths[k] : out;
      if (!path || !/^\/[\w .+/-]+$/.test(path)) return bad();
      return `'${path}'`;
    }
    const rendered = word.replace(/\{\{([\w-]+)(?:\.([01]))?(?:\|(pow2|pct|ms|fixed2|neg))?\}\}/g, (_, key: string, index: string, filter: string) => {
      const f = validId(key) && s.fields[key];
      const value = s.dataModel[key];
      if (!f || !validValue(f, value)) return bad();
      if (f.type === 'enum' && !f.multiple && !index && !filter) return String(value);
      if (f.type === 'boolean' && !index && !filter) return value ? '1' : '0';
      const n = f.type === 'number' && !index ? value : f.type === 'range' && index && Array.isArray(value) ? value[Number(index)] : undefined;
      if (typeof n !== 'number') return bad();
      const result = filter === 'pow2' ? 2 ** n : filter === 'pct' ? n / 100 : filter === 'ms' ? n * 1000 : filter === 'neg' ? -n : n;
      if (!Number.isFinite(result)) return bad();
      return filter === 'fixed2' ? result.toFixed(2) : String(result);
    });
    if (!/^[a-zA-Z0-9_.:,=+/@-]+$/.test(rendered)) bad();
    return rendered;
  }).join(' ');
  return { command, timeout: run.timeoutMs ?? 30000 };
}

function checkComponents(s: SurfaceSpec, check: (ok: unknown, path: string) => void) {
  const list = s.components!;
  check(Array.isArray(list) && list.length <= CAPS.components, '/components');
  const tree = new Map<string,string[]>();
  const binding = (v: unknown) => only(v, '@path') && typeof v['@path'] === 'string' && v['@path'].startsWith('/') && validId(v['@path'].slice(1)) ? s.fields[v['@path'].slice(1)] : undefined;
  function prop(kind: string, v: unknown, kit: KitEntry): boolean {
    const f = binding(v);
    if (f) return kind === 'array' ? f.type === 'records' : kind === 'asset' ? f.type === 'media' : kind === 'literal' ? ['number','boolean','enum','string','color'].includes(f.type) && !(f.type === 'enum' && f.multiple) : kind === f.type;
    switch (kind) {
      case 'asset': return validId(v) && !!s.assets?.[v];
      case 'literal': return literal(v);
      case 'strings': case 'ids': return strings(v);
      case 'range': return pair(v);
      case 'array': return Array.isArray(v) && v.length <= CAPS.records;
      case 'follow': return only(v,'toolUseId') && text(v.toolUseId, 200);
      case 'action': return only(v,'event') && only(v.event,'name context') && validId(v.event.name) && !!s.actions?.[v.event.name] && (v.event.context === undefined || (isObject(v.event.context) && Object.values(v.event.context).every(x => literal(x) || !!binding(x))));
      case 'adjust': return isObject(v) && Object.entries(v).every(([k,x]) => kit.live?.includes(k) && binding(x)?.type === (k === 'curve' ? 'points' : ['selection','trim'].includes(k) ? 'range' : ['playing','muted','mute','loop','flipX','flipY'].includes(k) ? 'boolean' : 'number'));
      default: return kind.includes('|') ? typeof v === 'string' && kind.split('|').includes(v) : typeof v === kind;
    }
  }
  list.forEach((c,i) => {
    const path = `/components/${i}`;
    check(isObject(c) && validId(c.id) && !tree.has(c.id) && validId(c.component) && Object.hasOwn(KIT,c.component), path);
    const kit = KIT[c.component];
    const { id, component, children, visibleWhen, ...props } = c;
    if (visibleWhen !== undefined) {
      const field = binding({'@path':visibleWhen['@path']});
      check(only(visibleWhen,'@path equals') && literal(visibleWhen.equals) && field && validValue(field,visibleWhen.equals), path + '/visibleWhen');
    }
    const allowed: Record<string,string> = { label:'string', help:'string', disabled:'boolean', ...kit.props };
    for (const [key,v] of Object.entries(props)) check(Object.hasOwn(allowed,key) && prop(allowed[key]!,v,kit), path + '/' + key);
    if (kit.binds) {
      const f = binding(props.value);
      check(text(c.label) && f && writable(f) && kit.binds.includes(f.type), path + '/value');
    }
    if (component === 'Button') check(c.action && text(c.label), path + '/action');
    if (component === 'Text') check('text' in props, path + '/text');
    if (component === 'Metric') check('value' in props, path + '/value');
    if (component === 'Progress') check('follow' in props || 'done' in props && 'total' in props, path + '/done');
    for (const key of REQUIRED) if (key in kit.props) check(key in props,path + '/' + key);
    if (kit.children) {
      if (Array.isArray(children)) {
        check(children.length && children.every(validId) && (component !== 'Split' || children.length === 2),path + '/children');
        tree.set(id,children);
      } else {
        check(kit.children === 'template' && only(children,'path componentId') && binding({'@path':children.path})?.type === 'records' && validId(children.componentId),path + '/children');
        tree.set(id,[children!.componentId]);
      }
    } else { check(children === undefined,path + '/children'); tree.set(id,[]); }
  });
  const seen = new Set<string>();
  function visit(id: string, depth: number) {
    check(tree.has(id) && !seen.has(id) && depth <= CAPS.depth, '/components/' + id);
    seen.add(id);
    for (const child of tree.get(id)!) visit(child, depth + 1);
  }
  visit('root',1);
  check(seen.size === list.length, '/components');
}

/** A valid field of each type with a value it takes. The model reads them; test/surface.test.ts validates them. */
export const FIELD_EXAMPLES: Record<FieldType, { field: FieldSpec; value: unknown }> = {
  number: { field: { type: 'number', min: 0, max: 10, step: 1, writable: true }, value: 3 },
  range: { field: { type: 'range', min: 0, max: 10, writable: true }, value: [2, 5] },
  boolean: { field: { type: 'boolean', writable: true }, value: true },
  enum: { field: { type: 'enum', options: [{ id: 'a', label: 'A' }], writable: true }, value: 'a' },
  string: { field: { type: 'string', maxLength: 80, writable: true }, value: 'text' },
  color: { field: { type: 'color', writable: true }, value: '#336699' },
  points: { field: { type: 'points', maxPoints: 8, x: [0, 1], y: [0, 1], writable: true }, value: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
  ids: { field: { type: 'ids', writable: true }, value: ['row1'] },
  records: { field: { type: 'records', key: 'id' }, value: [{ id: 'row1', name: 'First' }] },
  media: { field: { type: 'media' }, value: { asset: 'photo', revision: 0 } },
  json: { field: { type: 'json' }, value: { any: 1 } },
};
const REQUIRED = ['source','before','after','rows','cards','nodes','items','stream'];
function componentShape(name: KitName): string {
  const { props, binds, children, live } = KIT[name];
  const list = Object.entries(props).map(([k,kind]) => binds && k === 'value' ? `value bound to a writable ${binds.join(' or ')} field` : `${k} ${kind}${REQUIRED.includes(k) ? ' (required)' : ''}`);
  return `${name}: ${[...(children ? ['children ids'] : []), ...list].join(', ')}${live ? `; adjust keys ${live.join(' ')}` : ''}`;
}
/** What create accepts, written from the tables the validator uses. Sent once an offer is accepted, so only a chat that builds one pays for it. */
export function surfaceContract(): string {
  return `spec has v 1, catalogId "${SURFACE_CATALOG}", surfaceId (lowercase), title, placement (inline or panel), fields, dataModel and components; assets, actions, runs and tellAgent only when used. No other keys.
Fields and a starting value of each type: ${Object.values(FIELD_EXAMPLES).map(({field,value}) => `${JSON.stringify(field)} takes ${JSON.stringify(value)}`).join('; ')}. Every writable field needs a starting value in dataModel. Limits, steps and options go on the field, never on the component.
Components are a flat list and form one tree from id "root": each child id exists and is used once. Every component may have label, help, disabled and visibleWhen; controls and Button need a label. Bind with {"@path":"/field"}; an array prop takes a list or a bound records field.
${(Object.keys(KIT) as KitName[]).map(componentShape).join('\n')}
Values the owner changes stay on the surface; an action is needed only to run a command or to send them to you. When create is refused, fix what the error names and call it again.`;
}
function expected(path: string, value: unknown): string {
  const [,part,key] = path.split('/');
  const spec: Record<string, any> = isObject(value) ? value : {};
  if (part === 'components') {
    if (!key || !/^\d+$/.test(key)) return 'components must form one tree from id "root": each child id exists, is used once, and nothing is left out';
    const name = spec.components?.[key]?.component;
    return typeof name === 'string' && Object.hasOwn(KIT,name)
      ? `expected ${componentShape(name as KitName)}. Limits, steps and options go on the field, and a control needs a label`
      : `each component needs its own id and a component from: ${Object.keys(KIT).join(', ')}`;
  }
  if (part === 'fields') return `expected one of these shapes: ${Object.values(FIELD_EXAMPLES).map(e => JSON.stringify(e.field)).join(' ')}`;
  if (part === 'dataModel') return key ? `the value must fit the field ${JSON.stringify(spec.fields?.[key])}, and a writable field needs one` : 'dataModel holds a value only for names declared in fields';
  if (part === 'actions') return 'expected {label, run or submit:true, intent?, confirm?}; run names an entry in runs, and intent "danger" needs confirm';
  if (part === 'html') return 'give components, or html, not both';
  if (part) return 'invalid value';
  return `spec needs v 1, catalogId "${SURFACE_CATALOG}", a lowercase surfaceId, title (80 characters at most), placement inline or panel, fields, dataModel and components, and no other keys than assets, actions, runs, tellAgent and need`;
}

export function validateSurface(value: unknown): { ok: true; spec: SurfaceSpec } | { ok: false; errors: {path: string; message: string}[] } {
  let at = '/';
  function check(ok: unknown, path: string) { if (!ok) { at = path; throw new Error(expected(path,value)); } }
  try {
    check(only(value,'v surfaceId catalogId title need placement components dataModel fields assets actions runs tellAgent template html'),'/');
    const s = value as SurfaceSpec;
    const { html, dataModel, ...rest } = s;
    check(s.v === 1 && s.catalogId === SURFACE_CATALOG && validSurfaceId(s.surfaceId) && text(s.title,80) && ['panel','inline'].includes(s.placement) && (s.need === undefined || text(s.need,200)) && (s.template === undefined || validId(s.template)) && safeJson(rest) && bytes(rest) <= CAPS.spec, '/');
    check((html === undefined) !== (s.components === undefined) && (html === undefined || text(html,CAPS.html) && bytes(html) <= CAPS.html),'/html');
    for (const key of ['fields','assets','actions','runs'] as const) {
      if (key !== 'fields' && s[key] === undefined) continue;
      check(isObject(s[key]) && Object.keys(s[key]!).length <= CAPS[key] && Object.keys(s[key]!).every(validId),'/' + key);
    }
    check(isObject(dataModel) && bytes(dataModel) <= CAPS.data && Object.keys(dataModel).every(k => Object.hasOwn(s.fields,k)), '/dataModel');
    for (const [k,f] of Object.entries(s.fields)) {
      check(fieldValid(f),'/fields/' + k);
      check((!(k in dataModel) && !writable(f)) || validValue(f,dataModel[k]),'/dataModel/' + k);
    }
    if (s.tellAgent !== undefined) check(strings(s.tellAgent) && unique(s.tellAgent) && s.tellAgent.every(k => validId(k) && writable(s.fields[k])), '/tellAgent');
    for (const [k,a] of Object.entries(s.assets ?? {})) check('path' in a ? only(a,'path') && text(a.path) : only(a,'toolUseId image') && text(a.toolUseId,200) && (a.image === undefined || Number.isSafeInteger(a.image) && a.image >= 0),'/assets/' + k);
    for (const [k,r] of Object.entries(s.runs ?? {})) {
      at = '/runs/' + k;
      check(only(r,'tool input timeoutMs on output') && r.on === 'action' && (r.timeoutMs === undefined || Number.isInteger(r.timeoutMs) && r.timeoutMs > 0 && r.timeoutMs <= 120000),at);
      renderRun(s,r);
      if (r.output !== undefined) {
        const o = r.output;
        check(only(o,'field kind') && validId(o.field) && ['image','audio','video','text','json'].includes(o.kind) && s.fields[o.field]?.type === (o.kind === 'text' ? 'string' : o.kind === 'json' ? 'json' : 'media') && !writable(s.fields[o.field]),at);
      }
    }
    for (const [k,a] of Object.entries(s.actions ?? {})) {
      check(only(a,'label intent run submit confirm') && text(a.label,80) && (a.intent === undefined || ['primary','neutral','danger'].includes(a.intent)) && (a.confirm === undefined ? a.intent !== 'danger' : text(a.confirm)) && (a.submit === undefined || typeof a.submit === 'boolean') && (a.run === undefined ? a.submit : validId(a.run) && s.runs?.[a.run]),'/actions/' + k);
    }
    if (s.components !== undefined) checkComponents(s,check);
    return { ok:true, spec:s };
  } catch (error) { return { ok:false, errors:[{path:at,message:error instanceof Error ? error.message : 'Invalid surface'}] }; }
}

/** Atomic top-level fields and array items only. Revalidate the merged model before publishing. */
export function applyPatch(model: SurfaceSpec['dataModel'], patch: JsonPatchOp[]) {
  if (!Array.isArray(patch) || !patch.length || bytes(patch) > CAPS.patch) throw new Error('Invalid surface patch');
  const next = structuredClone(model);
  for (const p of patch) {
    const match = typeof p?.path === 'string' && /^\/([\w-]+)(?:\/(0|[1-9]\d*|-))?$/.exec(p.path);
    if (!match || !validId(match[1]) || !only(p,'op path value') || !['add','replace','remove'].includes(p.op) || (p.op === 'remove') === ('value' in p)) throw new Error('Invalid surface patch operation');
    const [,field,index] = match;
    const a = next[field!];
    if (index === undefined) {
      if (p.op !== 'add' && !Object.hasOwn(next,field!)) throw new Error('Missing field');
      if (p.op === 'remove') delete next[field!]; else next[field!] = structuredClone(p.value);
    } else {
      if (!Array.isArray(a)) throw new Error('Expected array');
      const i = index === '-' ? a.length : Number(index);
      if (i > a.length || (i === a.length && p.op !== 'add')) throw new Error('Invalid index');
      if (p.op === 'remove') a.splice(i,1); else a.splice(i,p.op === 'add' ? 0 : 1,structuredClone(p.value));
    }
  }
  return next;
}
