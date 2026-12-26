/**
 * Usage page redesign (#417): the limit row's pace and forecast, the account
 * card's state word and stale dimming, route order, and the chart stacking.
 *
 *   bun test packages/web/test/usage-redesign.test.tsx
 */
import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AccountDto } from '@conclave/core/client';
import { AccountLimitCard, LimitRow, accountStateWord } from '../src/components/ui/Meter';
import { looseVendor, routeOrder } from '../src/features/usage/UsagePage';
import { stackOf } from '../src/features/usage/value';

const H = 3_600_000;
// the text between tags, for assertions on our own render (not a sanitizer)
const text = (html: string) => html.split(/<[^>]*>/).join('');
const acct = (extra: Partial<AccountDto> = {}): AccountDto => ({ id: 'a', label: 'neu', prefix: 'neu', vendor: 'anthropic', vendorName: 'Claude', kind: 'subscription', plan: 'Max 20x', enabled: true, state: 'ready', windows: [], models: [], saved: true, ...extra });

describe('LimitRow', () => {
  test('pace tick and forecast when the window fills before its reset', () => {
    const now = Date.now();
    // 4h of a 5h window left (20% elapsed) and 60% used: full long before the reset
    const html = renderToStaticMarkup(<LimitRow window={{ name: '5h', usedPercent: 60, resetsAt: now + 4 * H, windowMs: 5 * H }} plan="neu" />);
    expect(html).toContain('data-pace');
    expect(text(html)).toContain('60% used');
    expect(text(html)).toContain('at this pace, full around');
  });

  test('no forecast on an even pace, and none when stale', () => {
    const now = Date.now();
    const even = renderToStaticMarkup(<LimitRow window={{ name: '5h', usedPercent: 50, resetsAt: now + 2.5 * H, windowMs: 5 * H }} plan="neu" />);
    expect(text(even)).not.toContain('at this pace');
    const stale = renderToStaticMarkup(<LimitRow window={{ name: '5h', usedPercent: 60, resetsAt: now + 4 * H, windowMs: 5 * H }} plan="neu" stale />);
    expect(text(stale)).not.toContain('at this pace');
    expect(stale).toContain('text-fg-3');
  });
});

describe('AccountLimitCard', () => {
  test('state words', () => {
    const now = Date.now();
    expect(accountStateWord(acct(), true, now).word).toBe('Next call');
    expect(accountStateWord(acct(), false, now).word).toBe('Ready');
    expect(accountStateWord(acct({ state: 'paused' }), false, now).word).toBe('Paused');
    expect(accountStateWord(acct({ gone: true }), false, now)).toMatchObject({ word: 'Signed out', signedOut: true });
    expect(accountStateWord(acct({ state: 'error', detail: 'refresh token expired' }), false, now).signedOut).toBe(true);
    // any other failure is not a sign-out, and a limit is not a failure
    expect(accountStateWord(acct({ state: 'error', detail: 'HTTP 500' }), false, now)).toEqual({ word: 'Not working', tone: 'fault' });
    expect(accountStateWord(acct({ state: 'limited', until: now + H }), false, now)).toMatchObject({ word: expect.stringMatching(/^Limited until /), tone: 'warn' });
  });

  test('a full window draws the warn border, nothing in fault; old numbers say last known', () => {
    const now = Date.now();
    const full = renderToStaticMarkup(<AccountLimitCard a={acct({ state: 'limited', until: now + H, windows: [{ name: '5h', usedPercent: 100, resetsAt: now + H, windowMs: 5 * H, kind: 'session' }], observedAt: now - 60_000 })} />);
    expect(full).toContain('border-warn');
    expect(full).not.toContain('fault');
    const old = renderToStaticMarkup(<AccountLimitCard a={acct({ windows: [{ name: '5h', usedPercent: 40, resetsAt: now + H, windowMs: 5 * H, kind: 'session' }], observedAt: now - 42 * 60_000 })} />);
    expect(text(old)).toContain('last known, 42 min ago');
    expect(text(old)).not.toContain('at this pace');
  });
});

describe('Usage', () => {
  test('limits keep the route order, accounts in no route after', () => {
    const list = [acct({ id: 'x' }), acct({ id: 'y' }), acct({ id: 'z' })];
    expect(routeOrder(list, [{ order: ['z', 'x'] }]).map((a) => a.id)).toEqual(['z', 'x', 'y']);
  });

  test("a reader's plan state names its vendor, so a plan card of that vendor hides it", () => {
    expect(['claude-max', 'claude-code', 'codex', 'zai', 'google', 'antigravity'].map(looseVendor)).toEqual(['anthropic', 'anthropic', 'openai', 'zai', 'gemini', 'gemini']);
  });

  test('chart stacks paid under plan value, never below zero', () => {
    expect(stackOf({ costUsd: 2, apiValueUsd: 10 } as never)).toEqual({ paid: 2, plan: 8 });
    expect(stackOf({ costUsd: 5, apiValueUsd: 3 } as never)).toEqual({ paid: 5, plan: 0 });
    expect(stackOf({ costUsd: 4 } as never)).toEqual({ paid: 4, plan: 0 });
  });
});
