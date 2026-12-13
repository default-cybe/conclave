/**
 * Several keys for one service, used in order: when one runs out of credit,
 * is rate limited or is refused, the caller marks it and goes on with the
 * next. Web search (tools/search-keys.ts) and model providers
 * (providers/pooled.ts) share it; each names its secret slots its own way.
 *
 * A label and the state of each key live in kv, by a short hash of the key,
 * so they follow a key when it moves and a new key starts as working.
 * Neither ever holds the key.
 */
import { createHash } from 'node:crypto';

export type KeyStatus = 'working' | 'credit' | 'cooloff' | 'rejected';

/** Why a key is skipped, and until when. rejected has no end: it lasts until the key is replaced. */
export interface KeyMark {
  status: Exclude<KeyStatus, 'working'>;
  until?: number;
  at: number;
}

export interface PoolKey {
  key: string;
  label?: string;
  mark?: KeyMark;
}

/** A service's keys in order with their labels and marks. */
export interface KeyPool {
  list(id: string): PoolKey[];
  mark(id: string, key: string, mark: KeyMark | undefined): void;
}

/** Secrets by name: the hub's (ConfigStore) or a member's own (AccountSecrets). */
export interface SecretSlots {
  get(name: string): string | undefined;
  set(name: string, value: string | undefined): void;
}

/** KvRepo, or a Map for a hub without a database (tests). */
export interface KeyMetaStore {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

/** How one kind of pool names its secrets and its kv entry. */
export interface KeySpace {
  /** The secret name of a key at 0-based position i: key 1 keeps the old single key's name. */
  slot(id: string, i: number): string;
  /** The kv key of the labels and marks. */
  meta(id: string): string;
  /** What owns a list, in refusals: "engine", "provider". */
  noun: string;
}

export interface PoolMeta {
  labels: Record<string, string>;
  marks: Record<string, KeyMark>;
}

export const MAX_KEYS = 20;
/** A 429 with no reset header waits this long. */
export const COOLOFF_MS = 60_000;

/** A key space of secrets named <prefix><id>, <prefix><id>#2, ... with kv under <metaPrefix><id>. */
export const keySpace = (prefix: string, metaPrefix: string, noun: string): KeySpace => ({
  slot: (id, i) => (i === 0 ? `${prefix}${id}` : `${prefix}${id}#${i + 1}`),
  meta: (id) => `${metaPrefix}${id}`,
  noun,
});

/** A body that says the key itself is bad (Brave's 422 SUBSCRIPTION_TOKEN_INVALID, OpenAI's invalid_api_key). */
export const INVALID_KEY_RE = /invalid[^.]{0,30}(api[ _-]?key|token|subscription|credential)|(api[ _-]?key|token)[^.]{0,30}(invalid|not valid|revoked|unknown)|unauthori[sz]ed|invalid_api_key|authentication failed/i;

/** A short hash that names a key in kv and logs without giving it away. */
export const keyFingerprint = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 16);

/** The last 4 characters, as Settings shows a key; none for a key too short to show any. */
export const keyLast4 = (key: string) => (key.length >= 12 ? key.slice(-4) : '');

export function readKeys(space: KeySpace, slots: Pick<SecretSlots, 'get'>, id: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < MAX_KEYS; i++) {
    const v = slots.get(space.slot(id, i));
    if (!v) break;
    out.push(v);
  }
  return out;
}

/** Write a service's keys in this order and drop the slots past the end. */
export function writeKeys(space: KeySpace, slots: SecretSlots, id: string, keys: string[]): void {
  const old = readKeys(space, slots, id).length;
  for (let i = 0; i < Math.max(old, keys.length); i++) {
    if (slots.get(space.slot(id, i)) !== keys[i]) slots.set(space.slot(id, i), keys[i]);
  }
}

export function readMeta(space: KeySpace, meta: KeyMetaStore, id: string): PoolMeta {
  const m = meta.get<Partial<PoolMeta>>(space.meta(id), {});
  return { labels: { ...(m.labels ?? {}) }, marks: { ...(m.marks ?? {}) } };
}

export function writeMeta(space: KeySpace, meta: KeyMetaStore, id: string, m: PoolMeta): void {
  meta.set(space.meta(id), m);
}

/** A mark that still holds now; an ended one reads as working. */
export function liveMark(mark: KeyMark | undefined, now = Date.now()): KeyMark | undefined {
  if (!mark) return undefined;
  // a rejected mark with no end (web search) lasts until the key is replaced
  if (mark.status === 'rejected' && !mark.until) return mark;
  return mark.until && mark.until > now ? mark : undefined;
}

export function keyPool(space: KeySpace, slots: SecretSlots, meta: KeyMetaStore): KeyPool {
  return {
    list(id) {
      const m = readMeta(space, meta, id);
      return readKeys(space, slots, id).map((key) => {
        const fp = keyFingerprint(key);
        const mark = liveMark(m.marks[fp]);
        return { key, ...(m.labels[fp] ? { label: m.labels[fp] } : {}), ...(mark ? { mark } : {}) };
      });
    },
    mark(id, key, mark) {
      const m = readMeta(space, meta, id);
      const fp = keyFingerprint(key);
      if (!mark && !m.marks[fp]) return;
      if (mark) m.marks[fp] = mark;
      else delete m.marks[fp];
      writeMeta(space, meta, id, m);
    },
  };
}

/** Labels and marks in memory: for a key from config.json or the environment, and for a hub without a database. */
export function memoryMeta(): KeyMetaStore {
  const map = new Map<string, unknown>();
  return { get: <T>(k: string, fb: T) => (map.has(k) ? (map.get(k) as T) : fb), set: (k, v) => void map.set(k, structuredClone(v)) };
}

export class KeyListError extends Error {}

/** A label as typed: trimmed, at most 40 characters, no control characters. Empty drops it. */
export function checkedLabel(label: string | undefined): string | undefined {
  const l = label?.trim();
  if (!l) return undefined;
  if (l.length > 40 || /[\u0000-\u001f\u007f]/.test(l)) throw new KeyListError('A label is up to 40 characters on one line, such as "personal" or "card 2".');
  return l;
}

function setLabel(m: PoolMeta, key: string, label: string | undefined): void {
  const fp = keyFingerprint(key);
  if (label) m.labels[fp] = label;
  else delete m.labels[fp];
}

function forget(m: PoolMeta, key: string): void {
  const fp = keyFingerprint(key);
  delete m.labels[fp];
  delete m.marks[fp];
}

export type KeyEdit = { add: string; label?: string } | { replace: number; key: string; label?: string } | { remove: number | 'all' } | { order: number[] } | { relabel: number; label?: string };

/** The ways Settings change a list: add, replace, remove, reorder, relabel. */
export function editKeys(space: KeySpace, slots: SecretSlots, meta: KeyMetaStore, id: string, op: KeyEdit): void {
  const keys = readKeys(space, slots, id);
  const m = readMeta(space, meta, id);
  const at = (i: number) => {
    if (!Number.isInteger(i) || i < 0 || i >= keys.length) throw new KeyListError(`There is no key ${i + 1}; this ${space.noun} has ${keys.length}.`);
    return i;
  };
  if ('add' in op) {
    if (keys.includes(op.add)) throw new KeyListError('That key is already in the list.');
    if (keys.length >= MAX_KEYS) throw new KeyListError(`${/^[aeiou]/.test(space.noun) ? 'An' : 'A'} ${space.noun} takes up to ${MAX_KEYS} keys.`);
    keys.push(op.add);
    setLabel(m, op.add, checkedLabel(op.label));
  } else if ('replace' in op) {
    const old = keys[at(op.replace)]!;
    if (old !== op.key && keys.includes(op.key)) throw new KeyListError('That key is already in the list.');
    // a new key starts as working; the label stays unless a new one is given
    const label = op.label !== undefined ? checkedLabel(op.label) : m.labels[keyFingerprint(old)];
    forget(m, old);
    keys[op.replace] = op.key;
    setLabel(m, op.key, label);
  } else if ('remove' in op) {
    const gone = op.remove === 'all' ? keys.splice(0) : keys.splice(at(op.remove), 1);
    for (const k of gone) forget(m, k);
  } else if ('order' in op) {
    const o = op.order;
    if (o.length !== keys.length || new Set(o).size !== o.length || o.some((i) => at(i) !== i)) throw new KeyListError('order must list every key index once.');
    const moved = o.map((i) => keys[i]!);
    keys.splice(0, keys.length, ...moved);
  } else {
    setLabel(m, keys[at(op.relabel)]!, checkedLabel(op.label));
  }
  writeKeys(space, slots, id, keys);
  writeMeta(space, meta, id, m);
}

/** The next 00:00 UTC. */
export function nextUtcDay(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}
