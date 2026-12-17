/**
 * Several API keys for one provider (spec 7): secrets <id>, <id>#2, ...
 * in secrets.json providers, used in order. A request that a key's own
 * trouble refused before any output (401/403 rejected, 402 or spent quota
 * out of credit, 429 rate limited) marks that key and runs again on the
 * next one. Once text, thinking or a tool call went out it never rotates.
 * When every key is down the last error goes up as it was, so the account
 * order and paid fallback see what they always saw.
 */
import { COOLOFF_MS, editKeys, INVALID_KEY_RE, keyLast4, KeyListError, keyPool, keySpace, nextUtcDay, readKeys, type KeyMark, type KeyMetaStore, type KeyPool, type SecretSlots } from './key-pool';
import { ProviderError, type ChatRequest, type Provider, type StreamEvent } from './types';

/** Provider keys: secrets.json providers <id>, <id>#2 ..., labels and marks in kv provider.keys.<id>. */
export const PROVIDER_KEYS = keySpace('', 'provider.keys.', 'provider');

/** A refused key is tried again after this long: the owner may have fixed it at the provider. */
export const REJECTED_MS = 3_600_000;
/** A 429's wait is capped here, so a far-off reset header cannot park a key for days. */
export const MAX_COOLOFF_MS = 24 * 3_600_000;

export const providerKeyPool = (slots: SecretSlots, meta: KeyMetaStore) => keyPool(PROVIDER_KEYS, slots, meta);

/** One saved provider key as Settings shows it: label, last 4 characters, state. Never the key. */
export interface ProviderKeyDto {
  label?: string;
  last4: string;
  status: 'working' | 'credit' | 'cooloff' | 'rejected';
  until?: number;
}

/** PUT /api/providers/:provider/keys: add a key, replace the one at index, or remove it (key null; no index: all). PATCH: a new order, a label at index, or retry: clear the key's mark so the next request tries it. */
export type ProviderKeysUpdate = { key: string | null; label?: string; index?: number; add?: boolean } | { order: number[] } | { index: number; label?: string } | { index: number; retry: true };

export const providerKeyDtos = (pool: KeyPool, id: string): ProviderKeyDto[] =>
  pool.list(id).map((k) => ({ ...(k.label ? { label: k.label } : {}), last4: keyLast4(k.key), status: k.mark?.status ?? 'working', ...(k.mark?.until ? { until: k.mark.until } : {}) }));

/** Every configured provider that has a key saved, with its keys as Settings shows them (Accounts page, health alerts). */
export const providerKeyPools = (pool: KeyPool, providers: Record<string, { name?: string }>): Array<{ provider: string; name: string; keys: ProviderKeyDto[] }> =>
  Object.entries(providers)
    .map(([id, p]) => ({ provider: id, name: p.name ?? id, keys: providerKeyDtos(pool, id) }))
    .filter((p) => p.keys.length > 0);

/** Settings' edits of a provider's keys; a refusal is a KeyListError in words to show. */
export function editProviderKeys(slots: SecretSlots, meta: KeyMetaStore, id: string, u: ProviderKeysUpdate): void {
  if ('order' in u) {
    if (!Array.isArray(u.order) || u.order.some((i) => typeof i !== 'number')) throw new KeyListError('order must be a list of key indexes.');
    return editKeys(PROVIDER_KEYS, slots, meta, id, { order: u.order });
  }
  if (u.index !== undefined && !Number.isInteger(u.index)) throw new KeyListError('index must be a whole number.');
  if ('retry' in u) {
    const key = readKeys(PROVIDER_KEYS, slots, id)[u.index];
    if (key === undefined) throw new KeyListError(`There is no key ${u.index + 1}.`);
    return keyPool(PROVIDER_KEYS, slots, meta).mark(id, key, undefined);
  }
  if (u.label !== undefined && typeof u.label !== 'string') throw new KeyListError('label must be text.');
  if (!('key' in u)) return editKeys(PROVIDER_KEYS, slots, meta, id, { relabel: u.index, label: u.label });
  if (u.key !== null && typeof u.key !== 'string') throw new KeyListError('key must be text, or null to remove it.');
  // only an explicit null removes; a blank key is a mistake, never "remove every key"
  if (u.key === null) {
    if (u.add) throw new KeyListError('add needs a key.');
    return editKeys(PROVIDER_KEYS, slots, meta, id, { remove: u.index ?? 'all' });
  }
  const key = u.key.trim();
  if (!/^\S{8,1024}$/.test(key)) throw new KeyListError('That does not look like an API key: it is one word of at least 8 characters, with no spaces.');
  if (u.add || u.index === undefined) return editKeys(PROVIDER_KEYS, slots, meta, id, { add: key, label: u.label });
  editKeys(PROVIDER_KEYS, slots, meta, id, { replace: u.index, key, label: u.label });
}

/** What a refused request says about its key, or undefined when the key is not to blame (a bad prompt, an outage, a network error). */
export function keyMarkFor(err: unknown, now = Date.now()): KeyMark | undefined {
  if (!(err instanceof ProviderError) || err.status === undefined) return undefined;
  const until = (fallback: number) => err.resetAt ?? (err.retryAfterMs !== undefined ? now + err.retryAfterMs : fallback);
  // a 403 is often the request's (region, content policy, a model the key may not use): only one that says the key is bad marks it
  const badKey = err.status === 401 || (err.status === 403 && INVALID_KEY_RE.test(err.body || err.message));
  if (err.kind === 'auth' && badKey && !err.code) return { status: 'rejected', until: now + REJECTED_MS, at: now };
  if (err.kind === 'quota') return { status: 'credit', until: until(nextUtcDay(now)), at: now };
  if (err.kind === 'rate_limit' && err.status === 429) return { status: 'cooloff', until: Math.min(until(now + COOLOFF_MS), now + MAX_COOLOFF_MS), at: now };
  return undefined;
}

/** Inputs per pooled embedding call: Gemini's batch (gemini.ts), within OpenAI's 256. */
const EMBED_BATCH = 100;

/** Events that show the user something: after one, a request is never sent again on another key. */
const VISIBLE = new Set<StreamEvent['type']>(['text_delta', 'thinking_delta', 'tool_use_start', 'tool_use_delta', 'done']);

/**
 * One provider over a pool of keys. make builds a provider bound to one key;
 * each key gets its own instance, so a request never changes another's key.
 */
export class PooledProvider implements Provider {
  readonly id: string;
  readonly type: Provider['type'];
  private byKey = new Map<string, Provider>();

  constructor(
    private readonly keys: () => Array<{ key: string; mark?: KeyMark }>,
    private readonly mark: (key: string, mark: KeyMark | undefined) => void,
    private readonly make: (key: string) => Provider,
  ) {
    const first = this.at(this.keys()[0]!.key);
    this.id = first.id;
    this.type = first.type;
    const p = first as Provider;
    if (p.embed) this.embed = (texts, model) => this.embedBatches(texts, model);
    if (p.generateImage) this.generateImage = (req) => this.call((k) => k.generateImage!(req), req.signal);
    if (p.countTokens) this.countTokens = (req) => this.call((k) => k.countTokens!(req), req.signal);
    if (p.readsPdf) this.readsPdf = (model) => this.first().readsPdf!(model);
  }

  embed?: Provider['embed'];
  generateImage?: Provider['generateImage'];
  countTokens?: Provider['countTokens'];
  readsPdf?: Provider['readsPdf'];

  private at(key: string): Provider {
    let p = this.byKey.get(key);
    if (!p) this.byKey.set(key, (p = this.make(key)));
    return p;
  }

  /** Working keys in order, then the marked ones: a pool with every key down still tries key 1 so the error is the provider's own. */
  private order(): string[] {
    const all = this.keys();
    const ok = all.filter((k) => !k.mark).map((k) => k.key);
    return ok.length ? ok : all.slice(0, 1).map((k) => k.key);
  }

  private first(): Provider {
    return this.at(this.order()[0]!);
  }

  /**
   * A one-shot call over the keys in order, as stream: only a refusal that
   * blames the key (keyMarkFor: 401, 402, 429 before any work) moves on to
   * the next. A timeout or network error has no status, so it never rotates.
   */
  private async call<T>(run: (p: Provider) => Promise<T>, signal?: AbortSignal, clears = true): Promise<T> {
    const keys = this.order();
    for (let i = 0; ; i++) {
      const key = keys[i]!;
      try {
        const out = await run(this.at(key));
        if (clears) this.mark(key, undefined);
        return out;
      } catch (err) {
        const m = signal?.aborted ? undefined : keyMarkFor(err);
        if (!m) throw err;
        this.mark(key, m);
        if (i === keys.length - 1) throw err;
      }
    }
  }

  /** Batches of EMBED_BATCH, each over the keys: a refusal on a later batch never sends the earlier ones again. */
  private async embedBatches(texts: string[], model?: string): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH) {
      const batch = texts.slice(i, i + EMBED_BATCH);
      out.push(...(await this.call((k) => k.embed!(batch, model))));
    }
    return out;
  }

  /** A listing answers even on a key that is out of credit or rate limited, so it never clears a mark. */
  listModels() {
    return this.call((p) => p.listModels(), undefined, false);
  }

  model(id: string) {
    return this.first().model(id);
  }

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    const keys = this.order();
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      // events with nothing to show (start, rate_limit) wait until the attempt shows something, so a retry does not repeat them
      const held: StreamEvent[] = [];
      let shown = false;
      try {
        for await (const ev of this.at(key).stream(req)) {
          if (!shown && !VISIBLE.has(ev.type)) {
            held.push(ev);
            continue;
          }
          if (!shown) {
            shown = true;
            yield* held;
          }
          yield ev;
        }
        if (!shown) yield* held;
        this.mark(key, undefined);
        return;
      } catch (err) {
        const m = shown || req.signal?.aborted ? undefined : keyMarkFor(err);
        if (!m) throw err;
        this.mark(key, m);
        if (i === keys.length - 1) throw err;
      }
    }
  }
}
