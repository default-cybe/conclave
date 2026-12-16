/**
 * One 28px line over the Next composer while a question or an approval of
 * this chat waits out of view (r5 DESIGN.md §6): what asks, and "Go to it",
 * which scrolls the card in and focuses it. It never repeats the form.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { useHub } from '@/store/store';
import { asksOf } from '@/lib/asks';

/** True while the element with this id exists and is out of the viewport. */
function useOffScreen(id: string | undefined): boolean {
  const [off, setOff] = useState(false);
  useEffect(() => {
    if (!id) return setOff(false);
    let io: IntersectionObserver | undefined;
    // the card mounts with the transcript: look again until it is there
    const t = setInterval(() => {
      const el = document.getElementById(id);
      if (!el || io) return;
      io = new IntersectionObserver(([e]) => setOff(!e.isIntersecting));
      io.observe(el);
    }, 400);
    return () => {
      clearInterval(t);
      io?.disconnect();
    };
  }, [id]);
  return off;
}

export function AskStrip({ sessionId }: { sessionId: string }) {
  const approvals = useHub((s) => s.approvals);
  const questions = useHub((s) => s.questions);
  const first = useMemo(() => {
    const q = asksOf(Object.values(questions), sessionId)[0];
    if (q) return { id: `ask-${q.id}`, words: q.questions[0]?.question ?? 'A question' };
    const a = asksOf(Object.values(approvals), sessionId)[0];
    return a ? { id: `ask-${a.id}`, words: a.summary || `Allow ${a.tool}?` } : undefined;
  }, [approvals, questions, sessionId]);
  const off = useOffScreen(first?.id);
  if (!first || !off) return null;
  return (
    <div data-nx-askstrip="" className="nx-receipt flex h-7 items-center gap-2 border-b border-rule px-3 text-[12.5px]">
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warn" />
      <span className="min-w-0 flex-1 truncate text-fg-2">
        <span className="text-fg">{first.words}</span> <span className="text-fg-3">waiting above</span>
      </span>
      <button
        type="button"
        onClick={() => {
          const el = document.getElementById(first.id);
          el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
          el?.querySelector<HTMLElement>('button:not([disabled]),input')?.focus({ preventScroll: true });
        }}
        className="flex h-6 shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-fg-2 hov:bg-hover hov:text-fg"
      >
        <ArrowUp className="size-3.5" strokeWidth={1.75} aria-hidden />
        Go to it
      </button>
    </div>
  );
}
