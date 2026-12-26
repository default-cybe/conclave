import { describe, expect, test } from 'bun:test';
import type { AccountDto, AccountsStatus } from '@conclave/core/client';
import type { LimitState, LimitWindow } from '@conclave/core/types';
import { chatFamilies } from '../src/lib/accounts';
import { chipWords, headsUp } from '../src/features/conversation/PlanChips';
import { noticeLimit } from '../src/features/chat/Notices';

const NOW = new Date('2026-12-04T12:00:00').getTime();
const H = 3_600_000;
const T = { warn: 70, fault: 90 };
const w = (name: string, usedPercent: number, resetsAt: number, extra: Partial<LimitWindow> = {}): LimitWindow => ({ name, usedPercent, resetsAt, kind: name === '5h' ? 'session' : 'weekly', windowMs: name === '5h' ? 5 * H : 7 * 24 * H, observedAt: NOW - 60_000, ...extra });
const plan = (id: string, vendor: string, prefix: string, windows: LimitWindow[], extra: Partial<AccountDto> = {}): AccountDto => ({
  id,
  label: prefix,
  prefix,
  vendor,
  vendorName: vendor === 'anthropic' ? 'Claude' : 'ChatGPT',
  kind: 'subscription',
  plan: 'Max',
  enabled: true,
  state: 'ready',
  windows,
  models: vendor === 'anthropic' ? [{ id: 'claude-opus-5-5', name: 'Opus', vendor }] : [{ id: 'gpt-6.1-sol', name: 'Sol', vendor }],
  observedAt: NOW - 60_000,
  saved: true,
  ...extra,
});
const status = (accounts: AccountDto[]): Pick<AccountsStatus, 'accounts' | 'routes'> => ({
  accounts,
  routes: [...new Set(accounts.map((a) => a.vendor))].map((vendor) => ({ vendor, vendorName: vendor, order: accounts.filter((a) => a.vendor === vendor).map((a) => a.id) })),
});
const chat = (s: ReturnType<typeof status>, extra: Array<{ model: string; role: 'agent' | 'next' }> = []) => chatFamilies([{ model: 'cliproxy/claude-opus-5-5', role: 'chat' }, ...extra], undefined, undefined, s, NOW);

describe('chat limits per family (#418)', () => {
  test('one family below warn: name, window and percent, quiet', () => {
    const [f] = chat(status([plan('a', 'anthropic', 'neu', [w('5h', 42, NOW + 2 * H)])]));
    expect(chipWords(f, T, NOW)).toMatchObject({ text: 'neu · 5h 42%', short: '5h 42%', tone: 'neutral', pct: 42 });
  });

  test('the plan the hub keeps the session on wins over the order, while it can take the call', () => {
    const s = status([plan('a', 'anthropic', 'neu', [w('5h', 42, NOW + 2 * H)]), plan('b', 'anthropic', 'neu-2', [w('5h', 81, NOW + 2 * H)])]);
    const bound = { boundAccount: { model: 'cliproxy/claude-opus-5-5', account: 'b' } };
    const fam = (meta?: Record<string, unknown>) => chatFamilies([{ model: 'cliproxy/claude-opus-5-5', role: 'chat' }], meta, undefined, s, NOW)[0];
    expect(fam().tight?.a.id).toBe('a');
    expect(fam(bound).tight?.a.id).toBe('b');
    // bound for another model, or the bound plan is out: the order decides
    expect(fam({ boundAccount: { model: 'cliproxy/claude-sonnet-5-5', account: 'b' } }).tight?.a.id).toBe('a');
    s.accounts[1].state = 'limited';
    expect(fam(bound).tight?.a.id).toBe('a');
  });

  test('a job on another family adds its own chip; families not used do not show', () => {
    const s = status([plan('a', 'anthropic', 'neu', [w('5h', 42, NOW + 2 * H)]), plan('g', 'openai', 'gpt', [w('5h', 10, NOW + 2 * H)]), plan('z', 'zai', 'glm', [w('5h', 99, NOW + 2 * H)], { models: [{ id: 'glm-5', name: 'GLM-5', vendor: 'zai' }] })]);
    expect(chat(s, [{ model: 'cliproxy/gpt-6.1-sol', role: 'agent' }]).map((f) => f.vendor)).toEqual(['anthropic', 'openai']);
  });

  test('warn and fault add the reset; fault tone only at a threshold someone set', () => {
    const [f] = chat(status([plan('a', 'anthropic', 'neu', [w('5h', 78, NOW + 2 * H)])]));
    expect(chipWords(f, T, NOW)).toMatchObject({ tone: 'warn', short: '78% · 14:00' });
    const [g] = chat(status([plan('a', 'anthropic', 'neu', [w('5h', 95, NOW + 2 * H)])]));
    expect(chipWords(g, T, NOW)?.tone).toBe('fault');
    expect(chipWords(g, { warn: 70, fault: Infinity }, NOW)?.tone).toBe('warn');
  });

  test('limited with no other plan: Full until; no windows: hidden', () => {
    const [f] = chat(status([plan('a', 'anthropic', 'neu', [w('5h', 100, NOW + 2 * H)], { state: 'limited', until: NOW + 2 * H })]));
    expect(chipWords(f, T, NOW)).toMatchObject({ text: 'Full until 14:00', tone: 'warn' });
    const [g] = chat(status([plan('a', 'anthropic', 'neu', [])]));
    expect(chipWords(g, T, NOW)).toBeUndefined();
  });

  test('stale numbers are quiet and say when they were read', () => {
    const [f] = chat(status([plan('a', 'anthropic', 'neu', [w('5h', 80, NOW + 2 * H)], { observedAt: NOW - 42 * 60_000 })]));
    expect(chipWords(f, T, NOW)).toMatchObject({ tone: 'dim', title: 'last known, 42 min ago' });
  });

  test('heads-up at fault names where calls go next; not below it with no forecast', () => {
    const s = status([plan('a', 'anthropic', 'neu', [w('5h', 92, NOW + 40 * 60_000)]), plan('b', 'anthropic', 'neu-2', [w('5h', 10, NOW + 2 * H)])]);
    const h = headsUp(chat(s), 90, NOW);
    expect(h?.text).toBe("neu's 5-hour limit is 92% used, resets 12:40 (in 40m). Then calls go to neu-2.");
    expect(h?.key).toBe(`a:5h:${NOW + 40 * 60_000}`);
    expect(headsUp(chat(status([plan('a', 'anthropic', 'neu', [w('5h', 30, NOW + 4 * H)])])), 90, NOW)).toBeUndefined();
  });
});

describe('limit notice lookup', () => {
  const l = (provider: string, account?: string): LimitState => ({ provider, ...(account ? { account } : {}), label: account ?? provider, windows: [], updatedAt: 0 });
  test('finds the plan by provider:account, else any of the provider', () => {
    const limits = { 'cliproxy:x': l('cliproxy', 'x'), 'cliproxy:y': l('cliproxy', 'y') };
    expect(noticeLimit(limits, { provider: 'cliproxy', account: 'y' })?.account).toBe('y');
    expect(noticeLimit(limits, { provider: 'cliproxy' })?.account).toBe('x');
    expect(noticeLimit(limits, {})).toBeUndefined();
  });
});
