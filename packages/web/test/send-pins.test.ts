/**
 * Sending jumps to the reply (chat/window.ts announceSent, followSends): every
 * send in a session re-pins its transcript to the bottom, even after you had
 * scrolled up; scrolling up while the reply streams still unpins (sticks).
 *
 *   bun test packages/web/test/send-pins.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { announceSent, followSends, sticks } from '../src/features/chat/window';

describe('a send re-pins its transcript', () => {
  test('only the transcript of that session follows, until it unsubscribes', () => {
    const pinned: string[] = [];
    const offA = followSends('a', () => pinned.push('a'));
    const offB = followSends('b', () => pinned.push('b'));
    announceSent('a');
    expect(pinned).toEqual(['a']);
    offA();
    announceSent('a');
    announceSent('b');
    expect(pinned).toEqual(['a', 'b']);
    offB();
  });

  test('scrolling up while it streams still unpins; at the bottom it follows', () => {
    // 2000px of log, 600px view: at the bottom it sticks
    expect(sticks({ top: 1400, height: 2000, viewport: 600 }, 1400)).toBe(true);
    // a few px up by hand, near the bottom: no longer follows
    expect(sticks({ top: 1380, height: 2000, viewport: 600 }, 1400)).toBe(false);
  });

  test('every send path and every transcript use it', () => {
    const src = (p: string) => readFileSync(join(import.meta.dir, '../src', p), 'utf8');
    for (const p of ['features/chat/Composer.tsx', 'features/conversation/actions.ts']) expect(src(p)).toContain('announceSent(');
    for (const p of ['features/chat/MessageList.tsx', 'features/chat/PhoneTranscript.tsx', 'features/conversation/ChatMessages.tsx']) expect(src(p)).toContain('followSends(');
  });
});
