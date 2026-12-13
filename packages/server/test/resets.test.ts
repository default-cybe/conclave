/**
 * Saved resets (core accounts/resets.ts, SPEC cliproxy-polish row 6): the
 * consume body allowlist, the redeem id reused on retry, the 2 hour auto
 * rule on a fake clock, stale reads blocking auto, and the answer codes.
 */
import { describe, expect, test } from 'bun:test';
import type { AccountDto } from '@conclave/core/client/accounts.ts';
import type { LimitWindow } from '@conclave/core/types.ts';
import { autoInputs, AUTO_MIN_BLOCK_MS, AUTO_STALE_MS, autoPick, availableResets, consumeCode, parseResetCredits, pendingSettled, redeemFor, type AutoInput } from '@conclave/core/accounts/resets.ts';
import { Management, USAGE_CALLS, assertAllowedCall, resetConsumeBody } from '../src/cliproxy/management';

const UUID = '0b8f1c1e-6d2a-4f7b-9a43-2c5e8d1f0a77';

describe('the consume body allowlist', () => {
  test('only redeem_request_id (a UUID) and credit_id (an id) are sent', () => {
    expect(resetConsumeBody({ redeem_request_id: UUID })).toBe(`{"redeem_request_id":"${UUID}"}`);
    expect(resetConsumeBody({ redeem_request_id: UUID, credit_id: 'rlrc_1' })).toBe(`{"redeem_request_id":"${UUID}","credit_id":"rlrc_1"}`);
    for (const bad of [
      {},
      { redeem_request_id: 'not-a-uuid' },
      { redeem_request_id: UUID, extra: 1 },
      { redeem_request_id: UUID, credit_id: 'a"}' },
      { redeem_request_id: UUID, credit_id: 7 },
      { redeem_request_id: UUID, credit_id: 'x'.repeat(129) },
      { redeem_request_id: UUID, model: 'gpt-6' },
    ])
      expect(() => resetConsumeBody(bad as Record<string, unknown>)).toThrow();
  });

  test('the two reset addresses are allowlisted, nothing near them is', () => {
    expect(USAGE_CALLS['codex-reset-consume']).toMatchObject({ method: 'POST', url: 'https://chatgpt.com/backend-api/wham/rate-limit-reset-credits/consume' });
    expect(() => assertAllowedCall({ method: 'GET', url: 'https://chatgpt.com/backend-api/wham/rate-limit-reset-credits' })).not.toThrow();
    expect(() => assertAllowedCall({ method: 'GET', url: 'https://chatgpt.com/backend-api/wham/rate-limit-reset-credits/consume' })).toThrow();
    expect(() => assertAllowedCall({ method: 'POST', url: 'https://chatgpt.com/backend-api/wham/rate-limit-reset-credits/consume?x=1' })).toThrow();
  });

  test('usageCall sends the built body and refuses a consume without one', async () => {
    const seen: any[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/credentials')) return Response.json({ files: [] });
      seen.push(JSON.parse(String(init?.body)));
      return Response.json({ status_code: 200, body: '{"code":"reset","windows_reset":2}' });
    }) as unknown as typeof fetch;
    const m = new Management('http://127.0.0.1:1', 'k', f);
    await expect(m.usageCall('codex-reset-consume', 'a1')).rejects.toThrow('redeem id');
    const r = await m.usageCall('codex-reset-consume', 'a1', { chatgptAccountId: 'acct-1', consume: { redeem_request_id: UUID, credit_id: 'rlrc_1' } });
    expect(consumeCode(r.status, r.json)).toBe('reset');
    expect(seen.at(-1)).toMatchObject({ method: 'POST', data: `{"redeem_request_id":"${UUID}","credit_id":"rlrc_1"}`, header: { 'Chatgpt-Account-Id': 'acct-1', Authorization: 'Bearer $TOKEN$' } });
    await expect(m.usageCall('codex-reset-consume', 'a1', { consume: { redeem_request_id: UUID, ...({ evil: 1 } as object) } as never })).rejects.toThrow();
  });
});

describe('the redeem id', () => {
  const uuid = () => '11111111-2222-4333-8444-555555555555';
  test('a retry reuses the pending id and credit; with nothing pending a new id', () => {
    const saved = { id: UUID, creditId: 'c1', at: 1_000 };
    expect(redeemFor(saved, 'c1', 2_000, uuid)).toEqual({ entry: saved, reused: true });
    expect(redeemFor(undefined, 'c1', 0, uuid)).toEqual({ entry: { id: uuid(), creditId: 'c1', at: 0 }, reused: false });
  });

  test('pending clears only on a fresh read with no full window', () => {
    const p = { id: UUID, creditId: 'c1', at: 1_000, wasFull: true };
    expect(pendingSettled(p, [{ usedPercent: 0, observedAt: 2_000 }, { usedPercent: 10, observedAt: 2_000 }])).toBe(true);
    // not full when sent: a read under 100% proves nothing
    expect(pendingSettled({ ...p, wasFull: undefined }, [{ usedPercent: 0, observedAt: 2_000 }])).toBe(false);
    expect(pendingSettled(p, [{ usedPercent: 100, observedAt: 2_000 }])).toBe(false);
    expect(pendingSettled(p, [{ usedPercent: 0, observedAt: 900 }])).toBe(false);
    expect(pendingSettled(p, [])).toBe(false);
  });
});

describe('the auto rule', () => {
  const now = 10_000_000_000;
  const plan = (p: Partial<AutoInput> = {}): AutoInput => ({ id: 'a', enabled: true, state: 'limited', until: now + AUTO_MIN_BLOCK_MS, observedAt: now - 60_000, credits: [{ id: 'c1' }], ...p });

  test('fake clock at the 2 hour boundary: exactly 2 hours uses one, a millisecond less does not', () => {
    expect(autoPick([plan()], now).pick).toEqual({ id: 'a', creditId: 'c1' });
    expect(autoPick([plan({ until: now + AUTO_MIN_BLOCK_MS - 1 })], now).pick).toBeUndefined();
  });

  test('every enabled plan must be blocked; a paused one does not count', () => {
    expect(autoPick([plan(), plan({ id: 'b', state: 'ready', until: undefined })], now).pick).toBeUndefined();
    expect(autoPick([plan(), plan({ id: 'b', state: 'cooldown' })], now).pick).toBeUndefined();
    expect(autoPick([plan(), plan({ id: 'b', enabled: false, state: 'paused' })], now).pick?.id).toBe('a');
  });

  test('stale state blocks auto, and so does no read since the last attempt', () => {
    expect(autoPick([plan({ observedAt: now - AUTO_STALE_MS - 1 })], now).why).toContain('stale');
    expect(autoPick([plan({ observedAt: undefined })], now).pick).toBeUndefined();
    expect(autoPick([plan()], now, now - 60_000).pick).toBeUndefined();
    expect(autoPick([plan()], now, now - AUTO_STALE_MS).pick).toBeDefined();
  });

  test('the longest block with a credit, and its credit that expires first', () => {
    const pick = autoPick(
      [plan({ id: 'short', until: now + 3 * 3600_000 }), plan({ id: 'long', until: now + 48 * 3600_000, credits: [{ id: 'late', expiresAt: now + 9e8 }, { id: 'soon', expiresAt: now + 1e6 }, { id: 'gone', expiresAt: now - 1 }] })],
      now,
    ).pick;
    expect(pick).toEqual({ id: 'long', creditId: 'soon' });
    expect(autoPick([plan({ credits: [] })], now).why).toBe('no saved reset');
  });
});

describe('review fixes', () => {
  const now = 10_000_000_000;
  const uuid = () => '11111111-2222-4333-8444-555555555555';
  const fullWeek = (over: Partial<LimitWindow> = {}): LimitWindow => ({ name: '7d', usedPercent: 100, resetsAt: now + 48 * 3600_000, source: 'oauth', observedAt: now - 60_000, ...over });
  const acct = (p: Partial<AccountDto> = {}): AccountDto =>
    ({ id: 'a', label: 'a', vendor: 'openai', vendorName: 'ChatGPT', kind: 'subscription', credential: 'a.json', enabled: true, state: 'limited', until: now + 48 * 3600_000, observedAt: now - 60_000, windows: [fullWeek()], models: [], saved: true, resets: { how: 'api', available: 1, credits: [{ id: 'c1' }] }, ...p }) as AccountDto;

  test('a pending attempt is resent unchanged, even when the list no longer has its credit and a day went by', () => {
    const pending = { id: UUID, creditId: 'c1', at: now };
    expect(redeemFor(pending, 'c2', now + 2 * 86_400_000, uuid)).toEqual({ entry: pending, reused: true });
  });

  test('a block the hub guessed from a 429 (no full window from the usage read) never spends a reset', () => {
    expect(autoPick(autoInputs([acct({ windows: [{ ...fullWeek(), usedPercent: 40 }] })], ['a.json'], {}), now).pick).toBeUndefined();
    expect(autoPick(autoInputs([acct({ windows: [fullWeek({ source: 'headers' })] })], ['a.json'], {}), now).pick).toBeUndefined();
    expect(autoPick(autoInputs([acct()], ['a.json'], {}), now).pick).toEqual({ id: 'a', creditId: 'c1' });
  });

  test('an enabled plan CLIProxyAPI does not list counts as unknown: no auto', () => {
    expect(autoPick(autoInputs([acct(), acct({ id: 'b', credential: 'b.json' })], ['a.json'], {}), now).pick).toBeUndefined();
  });

  test('a plan with a pending attempt is never picked by auto', () => {
    expect(autoPick(autoInputs([acct()], ['a.json'], { 'a.json': { id: UUID, creditId: 'c1', at: now } }), now).pick).toBeUndefined();
  });

  test('after an auto use, none again within 15 minutes even with a newer read', () => {
    expect(autoPick(autoInputs([acct({ observedAt: now - 1000, windows: [fullWeek({ observedAt: now - 1000 })] })], ['a.json'], {}), now, now - 60_000).pick).toBeUndefined();
  });
});

describe('reading', () => {
  test('the count, the list without spent credits, and only the four codes', () => {
    expect(availableResets({ rate_limit_reset_credits: { available_count: 2 } })).toBe(2);
    expect(availableResets({})).toBeUndefined();
    const l = parseResetCredits({ available_count: 2, credits: [{ id: 'b', status: 'available', expires_at: '2030-01-02T00:00:00Z' }, { id: 'a', status: 'available', expires_at: '2030-01-01T00:00:00Z', title: 'Full reset' }, { id: 'u', status: 'redeemed' }, { id: 'bad id' }] });
    expect(l?.credits.map((c) => c.id)).toEqual(['a', 'b']);
    expect(parseResetCredits({ nope: true })).toBeUndefined();
    expect(consumeCode(200, { code: 'no_credit' })).toBe('no_credit');
    expect(consumeCode(200, { code: 'other' })).toBeUndefined();
    expect(consumeCode(500, { code: 'reset' })).toBeUndefined();
  });
});
