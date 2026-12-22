/**
 * A Security session with the mode on opens on its review desk; the chat is
 * one tab away (Review, Chat, and Side by side on wide screens). ChatView
 * keys this by session id, so a switch drops the desk and its imported file.
 *
 * The composer, Stop and the running tasks stay docked under both tabs.
 * Approvals, questions and queued messages live in the transcript, so the
 * chat opens by itself when one waits, when the session waits on you, and
 * after you send. Both panes stay mounted once shown: nothing typed in a
 * card or a note is lost by switching tabs.
 */
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@conclave/core/types';
import { useHub, useQueue } from '@/store/store';
import { asksOf } from '@/lib/asks';
import { useIsWide } from '@/lib/hooks';
import { cn } from '@/lib/text';
import { useUi } from '@/store/ui';
import { Tabs } from '@/components/ui/Tags';
import { Notice } from '@/components/ui/Section';
import { LoadingRows } from '@/components/ui/EmptyState';
import { isFinding } from '@/features/chat/FindingCard';
import { isContextOnly, isToolResultOnly } from '@/features/chat/util';
import { peekFocus, takeFocus } from './hubRows';

const ReviewDesk = lazy(() => import('./ReviewDesk'));

export type ReviewView = 'review' | 'chat' | 'split';

/** The tab each session was left on, in memory only. */
const VIEWS = new Map<string, ReviewView>();

/** The chat must show: a request waits on you, a message waits in the queue, or the session waits on an answer. */
export function needsChat(s: { asks: number; queued: number; status: string }): boolean {
  return s.asks > 0 || s.queued > 0 || s.status === 'waiting_approval' || s.status === 'waiting_input';
}

/** The view on screen: Side by side needs room (a wide window, the details panel closed), else the chat (never the desk, so nothing in the chat hides). */
export const shownView = (v: ReviewView, roomy: boolean): ReviewView => (v === 'split' && !roomy ? 'chat' : v);

export function ReviewSwitch({ session, chat }: { session: Session; chat: ReactNode }) {
  const wide = useIsWide();
  const panel = useUi((s) => s.contextOpen);
  const roomy = wide && !panel;
  const id = session.id;
  // a finding opened from the Security desk picks the tab it asked for
  const [view, setViewState] = useState<ReviewView>(() => {
    const f = VIEWS.get(id) === 'split' ? undefined : peekFocus(id)?.where;
    return f ?? VIEWS.get(id) ?? 'review';
  });
  const setView = (v: ReviewView) => {
    VIEWS.set(id, v);
    setViewState(v);
  };
  const shown = shownView(view, roomy);
  const asks = useHub((s) => asksOf(Object.values(s.approvals), id).length + asksOf(Object.values(s.questions), id).length);
  const queued = useQueue(id).length;
  const findings = useHub((s) => s.messages[id]?.filter(isFinding).length ?? 0);
  // your last own message: a new one means you sent, and the reply comes in the chat
  const sent = useHub((s) => s.messages[id]?.findLast((m) => m.role === 'user' && !isToolResultOnly(m) && !isContextOnly(m))?.id);
  const loaded = useHub((s) => !!s.messagesLoaded[id]);
  const needs = needsChat({ asks, queued, status: session.status });

  // a message counts as sent only after the transcript first loaded, so opening the session keeps the desk
  const before = useRef<{ needs: boolean; sent?: string; loaded: boolean }>({ needs: false, sent, loaded });
  useEffect(() => {
    const was = before.current;
    before.current = { needs, sent, loaded };
    if (shown === 'review' && ((needs && !was.needs) || (was.loaded && sent !== was.sent))) setView('chat');
  }, [needs, sent, loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // a pane mounts the first time it shows, then stays
  const [mounted, setMounted] = useState({ review: false, chat: false });
  const deskOn = shown !== 'chat';
  const chatOn = shown !== 'review';
  if ((deskOn && !mounted.review) || (chatOn && !mounted.chat)) setMounted({ review: mounted.review || deskOn, chat: mounted.chat || chatOn });

  const showInChat = (messageId?: string) => {
    if (shown === 'review') setView('chat');
    if (messageId) requestAnimationFrame(() => document.getElementById(`msg-${messageId}`)?.scrollIntoView({ block: 'center' }));
  };

  // Show in chat from another page: the desk may never mount, so the chat scrolls to it here
  useEffect(() => {
    if (loaded && peekFocus(id)?.where === 'chat') showInChat(takeFocus(id)?.messageId);
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const options = [
    { value: 'review' as const, label: 'Review', count: findings },
    { value: 'chat' as const, label: 'Chat', count: asks || undefined },
    ...(roomy ? [{ value: 'split' as const, label: 'Side by side' }] : []),
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-rule">
        <div className="flex h-10 items-center gap-4 px-8 phone:h-11 phone:px-4">
          <Tabs value={shown} onChange={setView} options={options} label="Review desk or chat" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        {mounted.review && (
          <div role="tabpanel" aria-label="Review desk" hidden={!deskOn} className={cn('min-h-0 min-w-0 flex-1 flex-col', deskOn && 'flex')}>
            {needs && shown === 'review' && (
              <Notice className="shrink-0 border-b border-rule px-8 phone:px-4" tone="warn" action={{ label: 'Open chat', onClick: () => showInChat() }}>
                {asks ? 'A request waits on you in the chat.' : queued ? 'Your queued message is in the chat.' : 'The session waits on you in the chat.'}
              </Notice>
            )}
            <Suspense fallback={<LoadingRows loading rows={4} className="px-8 pt-6 phone:px-4" />}>
              <ReviewDesk session={session} onShowChat={showInChat} />
            </Suspense>
          </div>
        )}
        {mounted.chat && (
          <div role="tabpanel" aria-label="Chat" hidden={!chatOn} className={cn('min-h-0 min-w-0 flex-col', chatOn && 'flex', 'flex-1', shown === 'split' && 'border-l border-rule')}>
            {chat}
          </div>
        )}
      </div>
    </div>
  );
}
