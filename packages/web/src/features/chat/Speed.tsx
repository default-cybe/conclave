/**
 * Generation speed in the transcript (Settings > Appearance, Show generation
 * speed): the live estimate next to the status line while a reply streams,
 * and the hub's exact figure on a finished reply's meta line.
 */
import { useMemo } from 'react';
import type { Message } from '@conclave/core/types';
import { useUi } from '@/store/ui';
import { useLiveRates } from '@/features/home/live';
import { rateWords, turnSpeed } from '@/lib/speed';
import { useNext } from '@/lib/next';
import { ReplySpeed } from '@/features/next/chat/Speed';

/** " · 42 tok/s" while the session streams text or thinking; nothing below 1 tok/s. */
export function LiveSpeed({ sessionId, className }: { sessionId: string; className?: string }) {
  const on = useUi((s) => s.showSpeed);
  const rate = useLiveRates().bySession[sessionId] ?? 0;
  // the Next look says it once, next to the header's state (NextLiveSpeed)
  const next = useNext();
  const words = on && !next ? rateWords(rate) : '';
  if (!words) return null;
  return (
    <span className={`num shrink-0 text-fg-3 ${className ?? ''}`} title="Estimated from the streamed text, about 4 characters per token">
      &nbsp;·&nbsp;{words}
    </span>
  );
}

/** "61 tok/s" from the reply's usage, with the tokens and times in its tooltip. */
export function TurnSpeedText({ messages, className }: { messages: Message[]; className?: string }) {
  const next = useNext();
  const on = useUi((s) => s.showSpeed);
  const speed = useMemo(() => (on && !next ? turnSpeed(messages) : undefined), [on, next, messages]);
  // the Next look: one decimal, and a click opens this chat's and this model's averages
  if (next) return <ReplySpeed messages={messages} className={className} />;
  const words = speed ? rateWords(speed.rate) : '';
  if (!speed || !words) return null;
  return (
    <span className={`num ${className ?? ''}`} title={speed.detail} aria-label={`${words}, ${speed.detail}`}>
      {words}
    </span>
  );
}
