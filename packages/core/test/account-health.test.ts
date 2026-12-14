import { describe, expect, test } from 'bun:test';
import type { AccountDto } from '../src/client/accounts';
import { HealthWatch, KV_HEALTH, gapProblems, keyProblems, pluginProblems, problemsOf, summaryOf, suspects } from '../src/accounts/health';

const H = 3_600_000;
const acct = (over: Partial<AccountDto>): AccountDto => ({ id: 'a1', label: 'main', vendor: 'openai', vendorName: 'ChatGPT', kind: 'subscription', credential: 'codex-a.json', enabled: true, state: 'ready', windows: [], models: [{ id: 'gpt-5', name: 'GPT-5' }], saved: true, observedAt: 0, ...over });

function store() {
  const m = new Map<string, unknown>();
  return { m, get: <T>(k: string, f: T) => (m.has(k) ? (m.get(k) as T) : f), set: (k: string, v: unknown) => void m.set(k, v) };
}

describe('account health alerts', () => {
  test('tells a problem once, then its recovery once', () => {
    const s = store();
    const told: string[] = [];
    const w = new HealthWatch(s, (n) => told.push(n.title));
    const bad = [acct({ state: 'error', detail: 'refresh token expired' })];
    w.observe('plans', problemsOf(bad, 0), 0);
    w.observe('plans', problemsOf(bad, 60_000), 60_000);
    // a restart reads the open problems from kv: no second message
    new HealthWatch(s, (n) => told.push(n.title)).observe('plans', problemsOf(bad, 120_000), 120_000);
    expect(told).toEqual(['main: sign-in expired']);
    expect(w.open().map((a) => a.reason)).toEqual(['signin']);
    w.observe('plans', problemsOf([acct({})], 180_000), 180_000);
    w.observe('plans', problemsOf([acct({})], 240_000), 240_000);
    expect(told).toEqual(['main: sign-in expired', 'main: working again']);
    expect(w.open()).toEqual([]);
  });

  test('a ToS refusal is urgent and stays open while the account is paused', () => {
    const s = store();
    const told: string[] = [];
    const w = new HealthWatch(s, (n) => told.push(`${n.level}:${n.title}`));
    const fresh = w.observe('plans', problemsOf([acct({ state: 'error', detail: '403 Forbidden: terms of service' })], 0), 0);
    expect(fresh[0].urgent).toBe(true);
    // paused now: no problem is seen, but pausing is no recovery
    w.observe('plans', problemsOf([acct({ enabled: false })], 1), 1, new Set(['a1']));
    expect(told).toEqual(['error:main: refused by ChatGPT']);
    expect(w.open()).toHaveLength(1);
  });

  test('a failing model list waits 24 h; one source never closes another', () => {
    const s = store();
    const told: string[] = [];
    const w = new HealthWatch(s, (n) => told.push(n.title));
    const a = [acct({ modelError: 'HTTP 500' })];
    w.observe('plans', problemsOf(a, 0), 0);
    expect(told).toEqual([]);
    w.observe('plans', problemsOf(a, 24 * H), 24 * H);
    expect(told).toEqual(['main: model list fails']);
    w.observe('keys', keyProblems([{ provider: 'openai', name: 'OpenAI', keys: [{ last4: 'abcd', status: 'rejected' }] }]), 24 * H);
    w.observe('keys', [], 25 * H);
    expect(Object.keys(s.m.get(KV_HEALTH) as object)).toEqual(['a1:models']);
  });

  test('every account of a vendor blocked for 2 h', () => {
    const p = problemsOf([acct({ state: 'limited', until: 3 * H }), acct({ id: 'a2', state: 'limited', until: 4 * H })], 0);
    expect(p.map((x) => x.key)).toEqual(['vendor:openai:blocked']);
    expect(problemsOf([acct({ state: 'limited', until: H })], 0)).toEqual([]);
  });

  test('only suspect plans are probed', () => {
    const now = 10 * 24 * H;
    const list = [acct({ id: 'ok', observedAt: now - H }), acct({ id: 'err', state: 'error', observedAt: now }), acct({ id: 'idle', observedAt: now - 8 * 24 * H }), acct({ id: 'key', kind: 'api', credential: undefined })];
    expect(suspects(list, [], now).map((a) => a.id)).toEqual(['err', 'idle']);
  });

  test('a plugin behind its pin and new catalog gaps: told once, grouped, and they end quietly', () => {
    const s = store();
    const told: string[] = [];
    const w = new HealthWatch(s, (n) => told.push(n.title));
    const pins = { kiro4cpa: { version: '1.0.11' } };
    expect(pluginProblems([{ id: 'kiro4cpa', name: 'Kiro', version: '1.0.11' }, { id: 'other', name: 'X', version: '0.0.1' }], pins)).toEqual([]);
    w.observe('plugins', pluginProblems([{ id: 'kiro4cpa', name: 'Kiro', version: '1.0.9' }], pins), 0);
    w.observe('plugins', pluginProblems([{ id: 'kiro4cpa', name: 'Kiro', version: '1.0.9' }], pins), 1);
    w.observe('gaps', gapProblems(['gpt-6.4', 'gpt-6.5']), 0, undefined, { group: true });
    w.observe('gaps', gapProblems(['gpt-6.4', 'gpt-6.5']), 1, undefined, { group: true });
    expect(told).toEqual(['Kiro plugin 1.0.9 is behind 1.0.11', 'CLIProxyAPI cannot route gpt-6.4 yet and 1 more']);
    w.observe('plugins', [], 2);
    w.observe('gaps', gapProblems(['gpt-6.5']), 2, undefined, { group: true });
    expect(told).toHaveLength(2);
    expect(w.open().map((a) => a.key)).toEqual(['gap:gpt-6.5']);
  });

  test('summary counts', () => {
    expect(summaryOf([acct({}), acct({ state: 'limited' }), acct({ state: 'error' }), acct({ enabled: false, state: 'paused' })])).toEqual({ ready: 1, limited: 1, attention: 1 });
  });
});
