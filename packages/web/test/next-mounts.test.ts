/**
 * Source pins for the Next look's mount points: every chat menu (desktop
 * header, chat page, phone sheet) carries the chat.menu.items slot, the Chat
 * page composer picks ModelChip under Next, and the phone drawer has the
 * one-chat Assistant row. Slot renders nothing with Next off (slots.tsx).
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

describe('Next mounts', () => {
  test('chat.menu.items is in every chat menu, with sessionId and onDone', () => {
    for (const f of ['features/chat/ChatView.tsx', 'features/conversation/ChatPage.tsx', 'features/chat/ConversationSheet.tsx']) {
      expect(src(f)).toMatch(/<Slot name="chat\.menu\.items"[^>]*sessionId=\{session\.id\}[^>]*onDone=/);
    }
  });
  test('the Chat page composer shows ModelChip only under Next', () => {
    expect(src('features/conversation/ChatComposer.tsx')).toContain('const Picker = next ? ModelChip : ModelEffort;');
  });
  test('the phone drawer opens the one Assistant chat under Next', () => {
    expect(src('components/PhoneFrame.tsx')).toMatch(/\{next && <AssistantMainRow/);
  });
  test('Slot renders nothing with Next off', () => {
    expect(src('lib/next/slots.tsx')).toMatch(/if \(!next\) return null;/);
  });
});
