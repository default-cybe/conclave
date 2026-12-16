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
  test('every chat menu has the Next rows: MenuList rows on a computer, the slot in the phone sheet', () => {
    for (const f of ['features/chat/ChatView.tsx', 'features/conversation/ChatPage.tsx']) {
      expect(src(f)).toContain('...nx.items,');
      expect(src(f)).toContain('{nx.overlay}');
    }
    expect(src('features/chat/ConversationSheet.tsx')).toMatch(/<Slot name="chat\.menu\.items"[^>]*sessionId=\{session\.id\}[^>]*onDone=/);
    expect(src('features/next/chat/menuItems.tsx')).toMatch(/if \(!next\) return \{ items: \[\], overlay: null \};/);
  });
  test('limits sit under the Next composer, never in a header; Classic keeps its chips', () => {
    expect(src('features/chat/Composer.tsx')).toContain('<NextUsageLine session={session} model={session.model} />');
    expect(src('features/conversation/ChatComposer.tsx')).toContain('<NextUsageLine session={session} model={usedModel} />');
    expect(src('features/chat/Composer.tsx')).toContain('<PlanChips session={session} />');
    for (const f of ['features/chat/ChatView.tsx', 'features/conversation/ChatPage.tsx']) expect(src(f)).not.toContain('chat.header.limits');
    expect(src('features/chat/ChatView.tsx')).not.toContain('NextLiveSpeed');
  });
  test('tok/s is on the status line under Next too', () => {
    expect(src('features/chat/Speed.tsx')).toContain("const words = on ? rateWords(rate) : '';");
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
