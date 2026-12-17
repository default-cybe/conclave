/**
 * A finished reply never shows "Thinking" under its final text. After the
 * model's last message lands (stopReason end_turn) the hub keeps the session
 * running through the turn end (Stop hooks, the verify gate); the live line
 * says that is wrapping up, not thinking. A signature-only thought after the
 * final text is left out of the reply.
 *
 *   bun test packages/web/test/live-after-text.test.ts
 */
import { describe, expect, test } from 'bun:test';
import type { ContentBlock, Message } from '@conclave/core/types';
import { finishedInText, livePhase, replyRuns, sameRuns, trailingEmptyThought } from '../src/features/conversation/units';
import { activityKey } from '../src/features/chat/MessageList';
import { turnPieces } from '../src/features/chat/Turn';
import { piecesOf } from '../src/features/conversation/Reply';
import type { ToolRun } from '../src/store/store';

let seq = 0;
const msg = (role: 'user' | 'assistant', content: ContentBlock[], extra: Partial<Message> = {}): Message =>
  ({ id: `m${++seq}`, sessionId: 's', seq, role, kind: 'normal', content, createdAt: seq, ...extra }) as Message;
const user = msg('user', [{ type: 'text', text: 'Fix the test' }]);
const said = (text: string): ContentBlock => ({ type: 'text', text });
const thought = (thinking: string): ContentBlock => ({ type: 'thinking', thinking });
const use = (id: string): ContentBlock => ({ type: 'tool_use', id, name: 'Bash', input: { command: 'bun test' } });
const running = (id: string): Record<string, ToolRun> => ({ [id]: { status: 'running' } as ToolRun });

describe('finishedInText', () => {
  const done = msg('assistant', [thought('check'), said('All green.')], { stopReason: 'end_turn' });

  test('true for a final text answer while the session still runs the turn end', () => {
    expect(finishedInText([user, done], {})).toBe(true);
    expect(finishedInText([user, msg('assistant', [said('Done.')], { stopReason: 'stop_sequence' })], {})).toBe(true);
  });

  test('false while the answer streams, a tool runs, or the turn goes on', () => {
    expect(finishedInText([user, msg('assistant', [said('Writ')])], {})).toBe(false);
    expect(finishedInText([user, msg('assistant', [said('Running it.'), use('t1')], { stopReason: 'tool_use' })], {})).toBe(false);
    expect(finishedInText([user, msg('assistant', [use('t2')], { stopReason: 'end_turn' }), done], running('t2'))).toBe(false);
    // a Stop hook sent the agent back: a new user message, real work again
    expect(finishedInText([user, done, msg('user', [said('Stop hook: tests fail')])], {})).toBe(false);
  });

  test('a trailing empty thought does not hide the final text', () => {
    expect(finishedInText([user, msg('assistant', [said('Done.'), thought('')], { stopReason: 'end_turn' })], {})).toBe(true);
  });

  test('the live line says finishing, never thinking; the Chat page phase too', () => {
    const s = { messages: { s: [user, done] }, tools: {}, streaming: {} };
    expect(activityKey(s, 's')).toBe('finishing');
    expect(livePhase([done], {}, {}, {})).toBe('finishing');
    // before the final message lands it still thinks
    expect(activityKey({ messages: { s: [user] }, tools: {}, streaming: {} }, 's')).toBe('thinking');
  });
});

describe('a signature-only thought after the final text', () => {
  const m = msg('assistant', [thought('plan'), said('All green.'), thought('')], { stopReason: 'end_turn' });

  test('is dropped; a thought with words keeps its place', () => {
    expect(trailingEmptyThought(m, 2, false)).toBe(true);
    expect(trailingEmptyThought(m, 0, false)).toBe(false);
    expect(trailingEmptyThought(m, 2, true)).toBe(false);
    const kept = msg('assistant', [said('First.'), thought('then this')], { stopReason: 'end_turn' });
    expect(trailingEmptyThought(kept, 1, false)).toBe(false);
  });

  test('Code view and Chat page pieces end on the text', () => {
    const turn = turnPieces([m], {}, {}, {});
    expect(turn[turn.length - 1]).toMatchObject({ type: 'block', block: { type: 'text' } });
    const chat = piecesOf([user, m]);
    expect(chat.map((p) => p.kind)).toEqual(['thinking', 'text']);
  });
});

describe('tool output while a tool runs', () => {
  const run = (extra: Partial<ToolRun> = {}): ToolRun => ({ status: 'running', name: 'Bash', startedAt: 1, progress: '', ...extra });

  test('an output chunk leaves the runs the replies read as they were', () => {
    const before = { t1: run(), t2: run({ status: 'ok', finishedAt: 2 }) };
    expect(sameRuns(before, { ...before, t1: { ...before.t1, progress: 'line 1\n' } })).toBe(true);
  });

  test('a run that finishes, starts or goes is a change', () => {
    const before = { t1: run() };
    expect(sameRuns(before, { t1: run({ status: 'ok', finishedAt: 2 }) })).toBe(false);
    expect(sameRuns(before, { ...before, t2: run() })).toBe(false);
    expect(sameRuns(before, {})).toBe(false);
  });

  test('after an output chunk, store updates that leave the runs alone do not compare them again', () => {
    const first = { t1: run(), t2: run({ status: 'ok', finishedAt: 2 }) };
    expect(replyRuns({ tools: first })).toBe(first);
    let scans = 0;
    const chunk = new Proxy({ ...first, t1: { ...first.t1, progress: 'line 1\n' } }, { ownKeys: (t) => (scans++, Reflect.ownKeys(t)) });
    expect(replyRuns({ tools: chunk })).toBe(first);
    const after = scans;
    expect(after).toBeGreaterThan(0);
    // a message delta or anything else: the same tools map, no scan
    expect(replyRuns({ tools: chunk })).toBe(first);
    expect(replyRuns({ tools: chunk })).toBe(first);
    expect(scans).toBe(after);
  });
});
