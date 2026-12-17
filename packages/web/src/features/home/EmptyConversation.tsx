/**
 * A new conversation, in any of the three modes: the greeting and the box,
 * like claude.ai. Under the box, and only here, today's cards: what waits on
 * you in this mode (answerable in place; the other modes' requests are one
 * line, "3 more in Inbox") and, in Assistant, the day's plan and proposals
 * (start.ts showsDay; Chat and Code leave the day out). Chat sends
 * start a chat at /chat/:id; Assistant and Code start a session at /s/:id
 * (SessionStart.tsx).
 *
 * With a mouse and keyboard the first key typed goes into the box; on touch
 * nothing takes focus.
 */
import { useEffect } from 'react';
import { useCoarsePointer } from '@/lib/hooks';
import { useQuietAskToasts } from '@/store/store';
import { ChatComposer } from '@/features/conversation/ChatComposer';
import { Greeting } from '@/features/conversation/Greeting';
import { IncognitoToggle } from '@/features/conversation/incognito';
import { useSessionTarget } from './SessionStart';
import { TodaySection } from './today';
import { WaitingSection } from './sections';
import { LearningsBadge } from '@/features/settings/reflectLearnings';
import { offersIncognito, showsDay, type SessionKind, type StartMode } from './start';
import { ModesNote } from './modes';
import { SetupLaterSection } from '@/features/onboarding/SetupLater';
import { useNext } from '@/lib/next/prefs';
import { NextHomeLines } from '@/features/next/agents/HomeLines';
import { Slot } from '@/lib/next/slots';
import '@/features/next/home/register';

/** The knot over the greeting: as heavy over its 26px heading as the phone's 64px mark over its 28px one. */
const MARK = 60;

const PLACEHOLDER = { chat: 'Ask anything, or type / for skills' };

/** Canvas starts no conversation: Home sends it to /canvas (HomePage), so it never gets here. */
export function EmptyConversation({ mode }: { mode: Exclude<StartMode, 'canvas'> }) {
  const touch = useCoarsePointer();
  const next = useNext();
  useTypeToStart(!touch);
  // what waits on you is listed here, answerable in place: no toast over it
  useQuietAskToasts();
  const box = mode === 'chat' ? <ChatComposer chatId="new" minRows={3} blurOnEsc placeholder={PLACEHOLDER.chat} /> : <SessionComposer key={mode} mode={mode} />;
  // the Next look's Home: the lake hero with the same box on it (features/next/home)
  if (next)
    return (
      <div className="relative flex min-h-0 flex-1 flex-col">
        {offersIncognito(mode) && <IncognitoToggle code={mode === 'code'} className="absolute top-3 right-4 z-10" />}
        <Slot name="home.page" mode={mode} composer={box} />
      </div>
    );
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
      {/* Assistant is one kept thread, a hunt keeps its records: no incognito there */}
      {offersIncognito(mode) && <IncognitoToggle code={mode === 'code'} className="absolute top-1 right-3 z-10" />}
      <div aria-hidden className="min-h-8 flex-[4]" />
      <Greeting as="h1" size={MARK} />
      <div className="mt-7">{box}</div>
      <div className={next ? 'mx-auto w-full max-w-[712px] space-y-6 px-8 pt-2' : 'mx-auto w-full max-w-[784px] space-y-7 px-8 pt-4'}>
        <ModesNote />
        {/* the Next look's calm Home: resume, live runs and the day as lines; the day's cards stay at /today */}
        {next && <NextHomeLines mode={mode} />}
        <WaitingSection key={mode} mode={mode} open={1} />
        <LearningsBadge />
        {!next && showsDay(mode) && <TodaySection />}
        <SetupLaterSection />
      </div>
      <div aria-hidden className="min-h-8 flex-[6]" />
    </div>
  );
}

function SessionComposer({ mode }: { mode: SessionKind }) {
  const target = useSessionTarget(mode);
  return <ChatComposer chatId={`new:${mode}`} minRows={3} blurOnEsc target={target} />;
}

/**
 * Typing on a fresh page starts the message: the first printable key with
 * nothing else focused moves focus into the box, and the key lands there.
 * The box does not take focus on load, so no caret blinks and macOS draws
 * no input source badge beside it. Once the box has had focus, keys are the
 * shell's again, so Esc then G shortcuts work as before.
 */
function useTypeToStart(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const box = () => document.querySelector<HTMLElement>('[data-composer]');
    const onKey = (e: KeyboardEvent) => {
      // "/" is the shell's key for the box; modified keys are shortcuts
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1 || e.key === '/') return;
      const at = document.activeElement;
      if ((at && at !== document.body) || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      box()?.focus({ preventScroll: true });
      // the key is text for the box now, not a shortcut
      e.stopPropagation();
    };
    const done = (e: FocusEvent) => {
      if ((e.target as HTMLElement | null)?.matches?.('[data-composer]')) stop();
    };
    const stop = () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('focusin', done);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('focusin', done);
    return stop;
  }, [on]);
}
