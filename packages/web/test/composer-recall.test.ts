/**
 * Up and Down in the composer walk the messages sent in this session
 * (src/features/chat/recall.ts): newest first, hub notes and attachment-only
 * messages left out, repeats in a row kept once, and the keys only take over
 * from an empty box or an unchanged recalled text at its first or last line.
 *
 *   bun test packages/web/test/composer-recall.test.ts
 */
import { describe, expect, test } from 'bun:test';
import type { Message } from '@conclave/core/types';
import { recall, RECALL_IDLE, sentTexts, type RecallState } from '../src/features/chat/recall';

const msg = (role: 'user' | 'assistant', ...content: Message['content']): Message => ({ id: Math.random().toString(36), role, content, createdAt: '2026-12-08T00:00:00Z' }) as Message;
const text = (t: string) => ({ type: 'text' as const, text: t });

describe('sentTexts', () => {
  test('your texts newest first, without notes, replies, attachment-only or repeats in a row', () => {
    const list = [
      msg('user', text('first')),
      msg('assistant', text('reply')),
      msg('user', text('<system-reminder>a hub note</system-reminder>')),
      msg('user', { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'x' } } as never),
      msg('user', text('/release-notes since v0.1'), text('<system-reminder>skill</system-reminder>')),
      msg('user', text('again')),
      msg('user', text('again')),
    ];
    expect(sentTexts(list)).toEqual(['again', '/release-notes since v0.1', 'first']);
    expect(sentTexts(undefined)).toEqual([]);
  });
});

describe('recall', () => {
  const history = ['third', 'line one\nline two', 'first'];
  const at = (t: string, caret = t.length) => ({ text: t, start: caret, end: caret });

  test('Up walks back from an empty box, Down walks forward and ends at the draft', () => {
    let s: RecallState = RECALL_IDLE;
    const up1 = recall('up', history, s, at(''))!;
    expect(up1.text).toBe('third');
    s = up1.state;
    // caret at the end of a one-line text is still its first line
    const up2 = recall('up', history, s, at('third'))!;
    expect(up2.text).toBe('line one\nline two');
    s = up2.state;
    // a multi-line recall: Up from the second line moves the caret, from the first it walks on
    expect(recall('up', history, s, at(up2.text))).toBeUndefined();
    const up3 = recall('up', history, s, at(up2.text, 3))!;
    expect(up3.text).toBe('first');
    s = up3.state;
    expect(recall('up', history, s, at('first'))).toBeUndefined();
    const down1 = recall('down', history, s, at('first'))!;
    expect(down1.text).toBe('line one\nline two');
    s = down1.state;
    // Down from the first line of a multi-line text moves the caret
    expect(recall('down', history, s, at(down1.text, 2))).toBeUndefined();
    const down2 = recall('down', history, s, at(down1.text))!;
    expect(down2.text).toBe('third');
    const back = recall('down', history, down2.state, at('third'))!;
    expect(back.text).toBe('');
    expect(back.state).toEqual(RECALL_IDLE);
  });

  test('typed text, an edited recall, a selection or no history leave the keys alone', () => {
    expect(recall('up', history, RECALL_IDLE, at('my draft'))).toBeUndefined();
    expect(recall('down', history, RECALL_IDLE, at(''))).toBeUndefined();
    const up = recall('up', history, RECALL_IDLE, at(''))!;
    expect(recall('up', history, up.state, at('third!'))).toBeUndefined();
    expect(recall('down', history, up.state, at('third!'))).toBeUndefined();
    expect(recall('up', history, up.state, { text: 'third', start: 0, end: 5 })).toBeUndefined();
    expect(recall('up', [], RECALL_IDLE, at(''))).toBeUndefined();
  });
});
