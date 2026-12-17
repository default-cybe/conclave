/**
 * A reply's actions under a pack (message.actions / message.more): moves,
 * Copy-only replies, and nothing unreachable.
 *
 *   cd packages/web && bun test test/ledger-slots.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { placeAll } from '@conclave/core/themes/slots';
import { MSG_IDS, replyActions } from '../src/features/conversation/messageSlots';

const ctx = { surface: 'message' as const, phone: false };
const known = (id: string) => (MSG_IDS as readonly string[]).includes(id);

describe('replyActions', () => {
  test('defaults: the Classic row, the rest in the menu', () => {
    const p = placeAll(undefined, ctx, known);
    const r = replyActions(p['message.actions'], p['message.more'], {});
    expect(r.bar).toEqual(['msg.copy', 'msg.retry', 'msg.branch', 'msg.ask', 'msg.more']);
    expect(r.menu).toEqual(['msg.retry.with', 'msg.continue', 'msg.send.friend']);
  });
  test('a pack moves Branch into the menu and Retry with into the row', () => {
    const p = placeAll({ 'message.actions': ['msg.copy', 'msg.retry.with'], 'message.more': ['msg.branch'] }, ctx, known);
    const r = replyActions(p['message.actions'], p['message.more'], {});
    expect(r.bar).toEqual(['msg.copy', 'msg.retry.with', 'msg.more']); // msg.more is essential
    expect(r.menu[0]).toBe('msg.branch');
    // dropped from both lists, still reachable
    for (const id of MSG_IDS) expect([...r.bar, ...r.menu]).toContain(id);
  });
  test('continue joins the row before ⋯ when the reply suggests it', () => {
    const p = placeAll(undefined, ctx, known);
    const r = replyActions(p['message.actions'], p['message.more'], { suggestsSession: true });
    expect(r.bar.slice(-2)).toEqual(['msg.continue', 'msg.more']);
    expect(r.menu).not.toContain('msg.continue');
  });
  test("someone else's reply: Copy only", () => {
    expect(replyActions(['msg.retry', 'msg.more'], [], { copyOnly: true })).toEqual({ bar: ['msg.copy'], menu: [] });
  });
});
