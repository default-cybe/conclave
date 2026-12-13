/**
 * Several API keys for one provider (spec 7): secrets <id>, <id>#2, ...
 * in secrets.json providers, used in order. A request that a key's own
 * trouble refused before any output (401/403 rejected, 402 or spent quota
 * out of credit, 429 rate limited) marks that key and runs again on the
 * next one. Once text, thinking or a tool call went out it never rotates.
 * When every key is down the last error goes up as it was, so the account
 * order and paid fallback see what they always saw.
 */
import { COOLOFF_MS, keyPool, keySpace, nextUtcDay, type KeyMark, type KeyMetaStore, type SecretSlots } from './key-pool';
import { ProviderError, type ChatRequest, type Provider, type StreamEvent } from './types';

/** Provider keys: secrets.json providers <id>, <id>#2 ..., labels and marks in kv provider.keys.<id>. */
export const PROVIDER_KEYS = keySpace('', 'provider.keys.');

export const providerKeyPool = (slots: SecretSlots, meta: KeyMetaStore) => keyPool(PROVIDER_KEYS, slots, meta);

/** What a refused request says about its key, or undefined when the key is not to blame (a bad prompt, an outage, a network error). */
export function keyMarkFor(err: unknown, now = Date.now()): KeyMark | undefined {
  if (!(err instanceof ProviderError) || err.status === undefined) return undefined;
  const until = (fallback: number) => err.resetAt ?? (err.retryAfterMs !== undefined ? now + err.retryAfterMs : fallback);
  if (err.kind === 'auth' && (err.status === 401 || err.status === 403) && !err.code) return { status: 'rejected', at: now };
  if (err.kind === 'quota') return { status: 'credit', until: until(nextUtcDay(now)), at: now };
  if (err.kind === 'rate_limit' && err.status === 429) return { status: 'cooloff', until: until(now + COOLOFF_MS), at: now };
  return undefined;
}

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
    if (p.embed) this.embed = (texts, model) => this.first().embed!(texts, model);
    if (p.generateImage) this.generateImage = (req) => this.first().generateImage!(req);
    if (p.countTokens) this.countTokens = (req) => this.first().countTokens!(req);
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

  listModels() {
    return this.first().listModels();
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
