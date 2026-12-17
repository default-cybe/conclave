/**
 * The chat's generation speed at the top of the right panel's Details (r8
 * DESIGN.md §5 E2): "Speed  58.4 tok/s · 12 replies", and this model's
 * figure over every chat this window has loaded. Ratio of sums over finished
 * replies (lib/speed.ts averageSpeed), the same numbers as the reply speed
 * popover. Nothing until a reply has a measured speed.
 */
import { useMemo } from 'react';
import type { Session } from '@conclave/core/types';
import { useHub } from '@/store/store';
import { useUi } from '@/store/ui';
import { modelName } from '@/lib/models';
import { averageSpeed, rateWords1, replyTurns } from '@/lib/speed';

export function ChatSpeed({ session, sessionId }: { session?: Session; sessionId?: string }) {
  const on = useUi((s) => s.showSpeed);
  const id = session?.id ?? sessionId;
  const mine = useHub((s) => (id ? s.messages[id] : undefined));
  const chat = useMemo(() => (mine ? averageSpeed(replyTurns(mine)) : undefined), [mine]);
  const model = session?.model ?? mine?.findLast((m) => m.role === 'assistant' && m.model)?.model;
  // every loaded transcript, read again only when this chat gains a measured reply (not per streamed token)
  const byModel = useMemo(() => (chat && model ? averageSpeed(Object.values(useHub.getState().messages).flatMap((l) => replyTurns(l ?? [])), model) : undefined), [chat?.n, model]);
  if (!on || !chat) return null;
  return (
    <dl data-nx-chat-speed="" className="mx-[18px] mb-1 mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px] phone:text-[14px]">
      <dt className="text-fg-3">Speed</dt>
      <dd className="m-0 min-w-0 truncate text-fg">
        <span className="nx-num">{rateWords1(chat.rate)}</span>
        <span className="text-fg-3"> · {chat.n === 1 ? '1 reply' : `${chat.n} replies`}</span>
      </dd>
      {byModel && byModel.n > chat.n && model && (
        <>
          <dt className="text-fg-3">{modelName(model)}</dt>
          <dd className="m-0 min-w-0 truncate text-fg-2" title="Over every chat open in this window">
            <span className="nx-num">{rateWords1(byModel.rate)}</span>
            <span className="text-fg-3"> · open chats</span>
          </dd>
        </>
      )}
    </dl>
  );
}
