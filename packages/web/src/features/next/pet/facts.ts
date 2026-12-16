/**
 * What Purl reads about the selected chat, from the stores the chat already
 * uses: session status, open asks (lib/asks), running tools, the same running
 * tasks as RunningTasks, and the chat's plan meters (PlanChips). No message
 * text is read, only block types and stop reasons.
 */
import { useMemo } from 'react';
import { useLocation } from 'wouter';
import { useHub } from '@/store/store';
import { asksOf } from '@/lib/asks';
import { usedOf } from '@/lib/accounts';
import { useRunningTasks } from '@/features/chat/liveTasks';
import { useChatFamilies } from '@/features/conversation/PlanChips';
import type { Facts } from './machine';

/** The chat on screen: /s/:id or /chat/:id (App.tsx routes). */
export function useSelectedChat(): string | undefined {
  const [loc] = useLocation();
  return /^\/(?:s|chat)\/([^/?#]+)/.exec(loc)?.[1];
}

export function usePurlFacts(chat: string | undefined): Facts {
  const session = useHub((s) => (chat ? s.sessions[chat] : undefined));
  const asks = useHub((s) => {
    if (!chat) return '';
    const q = asksOf(Object.values(s.questions), chat);
    const a = asksOf(Object.values(s.approvals), chat);
    // a string, so the selector stays equal while nothing changed
    return `${q.length ? 'q' : ''}|${q[0]?.id ?? a[0]?.id ?? ''}|${a.length ? 'a' : ''}`;
  });
  const turn = useHub((s) => {
    const list = chat ? s.messages[chat] : undefined;
    if (!list?.length) return '|||';
    let user = '';
    let streaming = false;
    let tool = false;
    // the current turn: back to the last message the owner sent
    for (let i = list.length - 1; i >= 0 && !user; i--) {
      const m = list[i];
      // tool results ride in user messages: only words the owner sent start a turn
      if (m.role === 'user' && m.kind !== 'aside' && !m.content.every((b) => b.type === 'tool_result')) user = m.id;
      if (m.role !== 'assistant') continue;
      if (s.streaming[m.id] && m.content.some((b) => b.type === 'text' && b.text.trim())) streaming = true;
      if (m.content.some((b) => b.type === 'tool_use' && s.tools[b.id]?.status === 'running')) tool = true;
    }
    const last = list.findLast((m) => m.role === 'assistant');
    return `${user}|${last?.stopReason === 'end_turn' ? 1 : ''}|${streaming ? 1 : ''}|${tool ? 1 : ''}`;
  });
  const parallel = useRunningTasks(chat ?? '').length;
  const fams = useChatFamilies(chat ? session : undefined, undefined);
  const limitKey = useMemo(() => {
    for (const f of fams)
      for (const u of f.uses) {
        const w = u.window;
        if (u.role === 'next' || !w) continue;
        if ((usedOf(w) ?? 0) >= 90) return `${u.a.id}:${w.name}:${w.resetsAt ?? ''}`;
      }
    return undefined;
  }, [fams]);
  return useMemo(() => {
    const [q, askId, a] = asks.split('|');
    const [user, ok, streaming, tool] = turn.split('|');
    return {
      chat,
      status: session?.status,
      question: !!q,
      waiting: !!a,
      askId: askId || undefined,
      streaming: !!streaming,
      tool: !!tool,
      parallel,
      turn: user || undefined,
      endedOk: !!ok,
      limitKey,
    };
  }, [chat, session?.status, asks, turn, parallel, limitKey]);
}
