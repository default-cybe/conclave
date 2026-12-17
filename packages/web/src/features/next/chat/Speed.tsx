/**
 * Speed under the Next look (r5 DESIGN.md §7.4, r7 §3.6). Live: Classic's
 * LiveSpeed on the status line (features/chat/Speed.tsx), never in the
 * header. Per reply: the hub's exact figure in the turn's author line; a
 * click opens the averages: this reply, this chat and this model, each a
 * ratio of sums over finished replies.
 */
import { useMemo, useRef, useState } from 'react';
import type { Message } from '@conclave/core/types';
import { useHub } from '@/store/store';
import { useUi } from '@/store/ui';
import { Popover } from '@/components/ui/Overlay';
import { modelName } from '@/lib/models';
import { averageSpeed, rateWords1, replyTurns, secs, turnSpeed, type AverageSpeed } from '@/lib/speed';
import { cn } from '@/lib/text';
// the chat's average also sits at the top of the right panel's Details (rightpanel.details.top)
import '@/features/next/panel/register';
import './ledger.css';

function Line({ label, a, note }: { label: string; a?: AverageSpeed | { rate: number; n?: number }; note?: string }) {
  return (
    <div className="flex h-8 items-center gap-3 px-3 text-[13px]">
      <span className="min-w-0 flex-1 truncate text-fg-2">{label}</span>
      {a ? (
        <span className="nx-num shrink-0 text-fg">
          {rateWords1(a.rate)}
          {'n' in a && a.n !== undefined && <span className="ml-1.5 text-[12px] text-fg-3">{a.n === 1 ? '1 reply' : `${a.n} replies`}</span>}
        </span>
      ) : (
        <span className="shrink-0 text-[12px] text-fg-3">{note ?? 'No timing yet'}</span>
      )}
    </div>
  );
}

/** "61.2 tok/s" on a finished reply; the averages on click. */
export function ReplySpeed({ messages, className }: { messages: Message[]; className?: string }) {
  const on = useUi((s) => s.showSpeed);
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const speed = useMemo(() => (on ? turnSpeed(messages) : undefined), [on, messages]);
  const model = messages[0]?.model;
  const sessionId = messages[0]?.sessionId;
  const all = useHub((s) => (open ? s.messages : undefined));
  const avg = useMemo(() => {
    if (!open || !all || !sessionId) return undefined;
    const chat = averageSpeed(replyTurns(all[sessionId] ?? []));
    // every transcript this window has loaded: the hub keeps no per-model timing totals (GET /api/me/usage has tokens, not stream time)
    const turns = Object.values(all).flatMap((list) => replyTurns(list ?? []));
    return { chat, model: averageSpeed(turns, model) };
  }, [open, all, sessionId, model]);
  if (!speed) return null;
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={speed.detail}
        onClick={() => setOpen((o) => !o)}
        className={cn('nx-num rounded-[6px] px-1 hov:bg-hover hov:text-fg-2', className)}
      >
        {rateWords1(speed.rate)}
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} placement="bottom-start" width={280} label="Generation speed" sheetTitle="Generation speed">
        <div className="py-1.5">
          <Line label="This reply" a={speed} />
          <p className="m-0 px-3 pb-1 text-[12px] leading-[16px] text-fg-3">
            {speed.tokens} tokens in {secs(speed.genMs)} s, first after {secs(speed.ttftMs)} s
          </p>
          <div className="my-1 border-t border-rule" />
          <Line label="This chat" a={avg?.chat} />
          {model && <Line label={`${modelName(model)}, open chats`} a={avg?.model} />}
          <p className="m-0 px-3 pt-0.5 text-[12px] leading-[16px] text-fg-3">Output tokens over generation time, summed. Across every chat needs usage timing on the hub.</p>
        </div>
      </Popover>
    </>
  );
}
