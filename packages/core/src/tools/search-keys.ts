/**
 * Several keys per web search engine, used in order: when one runs out of
 * credit or is refused, WebSearch marks it and goes on with the next.
 *
 * The keys are secrets named search.<id>, search.<id>#2, search.<id>#3...
 * (the hub's secrets.json values, or a member's own secrets file), so an
 * old single key is key 1 as it is and ${secret:search.brave} still reads
 * it. A label and the state of each key live in kv under search.keys.<id>,
 * by a short hash of the key, so they follow a key when it moves and a new
 * key starts as working. Neither ever holds the key. The pool itself is
 * providers/key-pool.ts, shared with model providers' keys.
 */
import * as pool from '../providers/key-pool';
import { COOLOFF_MS, nextUtcDay, type KeyEdit, type KeyMark, type KeyMetaStore, type SecretSlots } from '../providers/key-pool';

export { checkedLabel, COOLOFF_MS, keyFingerprint, keyLast4, KeyListError, liveMark, MAX_KEYS, memoryMeta, nextUtcDay } from '../providers/key-pool';
export type { KeyMark, KeyMetaStore, KeyStatus, PoolKey, SecretSlots, KeyPool as SearchKeyPool } from '../providers/key-pool';

const SEARCH = pool.keySpace('search.', 'search.keys.');

/** The secret name of an engine's key at 0-based position i. */
export const keySlotName = SEARCH.slot;

export const readKeys = (slots: Pick<SecretSlots, 'get'>, id: string) => pool.readKeys(SEARCH, slots, id);
export const writeKeys = (slots: SecretSlots, id: string, keys: string[]) => pool.writeKeys(SEARCH, slots, id, keys);
export const readMeta = (meta: KeyMetaStore, id: string) => pool.readMeta(SEARCH, meta, id);
export const writeMeta = (meta: KeyMetaStore, id: string, m: pool.PoolMeta) => pool.writeMeta(SEARCH, meta, id, m);
export const keyPool = (slots: SecretSlots, meta: KeyMetaStore) => pool.keyPool(SEARCH, slots, meta);

/** The ways Settings > Web search and `conclave secret search.<id>` change an engine's list. */
export const editKeys = (slots: SecretSlots, meta: KeyMetaStore, id: string, op: KeyEdit) => pool.editKeys(SEARCH, slots, meta, id, op);

/** A reset time from Retry-After, X-RateLimit-Reset or RateLimit-Reset: seconds from now, an epoch, or an HTTP date. */
export function resetFrom(headers: Headers | undefined, pick: 'min' | 'max', now = Date.now()): number | undefined {
  if (!headers) return undefined;
  const times: number[] = [];
  for (const name of ['retry-after', 'x-ratelimit-reset', 'ratelimit-reset']) {
    const raw = headers.get(name);
    if (!raw) continue;
    // Brave sends one value per window, "1, 1419704"
    for (const part of raw.split(',')) {
      const t = part.trim();
      if (/^\d+(\.\d+)?$/.test(t)) {
        const n = Number(t);
        times.push(n > 1e12 ? n : n > 1e9 ? n * 1000 : now + n * 1000);
      } else {
        const d = Date.parse(t);
        if (!Number.isNaN(d)) times.push(d);
      }
    }
  }
  const future = times.filter((t) => t > now);
  if (!future.length) return undefined;
  return pick === 'min' ? Math.min(...future) : Math.max(...future);
}

const INVALID = /invalid[^.]{0,30}(api[ _-]?key|token|subscription|credential)|(api[ _-]?key|token)[^.]{0,30}(invalid|not valid|revoked|unknown)|unauthori[sz]ed|invalid_api_key|authentication failed/i;
const CREDIT = /credit|quota|limit exceeded|exceeded your|insufficient|balance|billing|payment|usage limit|monthly|limit reached|top.?up|run out/i;

/** Brave's quota is spent: its body counts past the limit, or the last (monthly) window of X-RateLimit-Remaining is 0. */
function quotaSpent(body: string, headers: Headers | undefined): boolean {
  const num = (f: string) => Number(body.match(new RegExp(`"${f}"\\s*:\\s*(\\d+)`))?.[1] ?? Number.NaN);
  if (num('quota_current') >= num('quota_limit')) return true;
  const left = headers?.get('x-ratelimit-remaining')?.split(',');
  return !!left && left.length > 1 && left.at(-1)!.trim() === '0';
}

/**
 * What a refused call says about its key, or undefined when the key is not
 * to blame (a server error, a bad query). 401 or an invalid key: rejected.
 * 402, a 403 or 4xx about credit: out of credit until the reset header or
 * the next UTC day. 429: a short cool-off, unless it is about the quota.
 */
export function classifyKeyError(status: number, body: string, headers?: Headers, now = Date.now()): KeyMark | undefined {
  // Brave answers a bad token with 422 SUBSCRIPTION_TOKEN_INVALID
  if (status === 401 || (status >= 400 && status < 500 && INVALID.test(body))) return { status: 'rejected', at: now };
  // Brave puts "quota_limit" and "quota_current" in every 429 body, a 1-request-a-second limit too, so those names are not words about credit
  const words = body.replace(/"quota_\w+"/g, '');
  if (status === 429 && !quotaSpent(body, headers) && !/quota|credit|monthly|insufficient|balance|usage|run out/i.test(words)) return { status: 'cooloff', until: resetFrom(headers, 'min', now) ?? now + COOLOFF_MS, at: now };
  if (status === 402 || status === 403 || status === 429 || (status >= 400 && status < 500 && CREDIT.test(words))) return { status: 'credit', until: resetFrom(headers, 'max', now) ?? nextUtcDay(now), at: now };
  return undefined;
}

const WORDS: Record<KeyMark['status'], string> = { credit: 'out of credit', cooloff: 'rate limited', rejected: 'rejected' };

/** "out of credit", or "out of credit or rejected" when the keys differ. */
export function downWords(marks: KeyMark[]): string {
  return [...new Set(marks.map((m) => WORDS[m.status]))].join(' or ');
}
