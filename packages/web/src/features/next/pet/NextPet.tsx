/**
 * Purl, the thread dormouse (r5 pet/PET.md, DESIGN.md §12), in the side panel
 * footer next to the account row; the phone drawer footer mounts it with
 * `phone`. Renders nothing unless the Next look is on, so Classic gets no
 * timers or listeners. The calm rules live in machine.ts; this file feeds it
 * facts and locks, and draws the trusted inline SVG.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { registerSlot, setNext, useNext, useNextPrefs } from '@/lib/next';
import { useReducedMotion, usePageVisible } from '@/components/motion/useReducedMotion';
import { cn } from '@/lib/text';
import { PLAY_MS, Purl as Brain, type View } from './machine';
import { usePurlFacts, useSelectedChat } from './facts';
import svg from './purl.svg?raw';
import './purl.css';

export function NextPet({ phone }: { phone?: boolean }) {
  // Classic mounts nothing: no timers or listeners for anyone without Next
  return useNext() ? <PetSpot phone={phone} /> : null;
}

function PetSpot({ phone }: { phone?: boolean }) {
  const { pet, petHidden } = useNextPrefs();
  const chat = useSelectedChat();
  // Off and hidden chats unmount: the machine and its timers go with it
  if (pet === 'off' || (chat && petHidden.includes(chat))) return null;
  return <PurlButton chat={chat} quiet={pet === 'quiet'} phone={phone} />;
}

const TYPING_MS = 3_000;

function PurlButton({ chat, quiet, phone }: { chat?: string; quiet: boolean; phone?: boolean }) {
  const btn = useRef<HTMLButtonElement>(null);
  const art = useRef<HTMLSpanElement>(null);
  const [view, setView] = useState<View>({ pose: 'idle', play: 0 });
  const facts = usePurlFacts(chat);
  const reduced = useReducedMotion();
  const visible = usePageVisible();
  const brain = useMemo(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    return new Brain(
      {
        now: () => Date.now(),
        hour: () => new Date().getHours(),
        set: (fn, ms) => {
          clearTimeout(t);
          t = setTimeout(fn, ms);
        },
        clear: () => clearTimeout(t),
      },
      setView,
    );
  }, []);
  useEffect(() => () => brain.setLocked(true), [brain]); // unmount clears the timer

  useLayoutEffect(() => brain.setMotion(!quiet && !reduced), [brain, quiet, reduced]);
  useLayoutEffect(() => brain.setFacts(facts), [brain, facts]);

  // locks: reading the transcript, typing, a hidden or unfocused window
  const [reading, setReading] = useState(false);
  const [typing, setTyping] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [blurred, setBlurred] = useState(() => typeof document !== 'undefined' && !document.hasFocus());
  // a send (a new owner message) or another chat ends the reading and typing latches
  const sent = useRef(facts.turn);
  useEffect(() => {
    setReading(false);
    if (sent.current === facts.turn) return;
    sent.current = facts.turn;
    setTyping(false);
  }, [chat, facts.turn]);
  // the first visible reply text latches reading: nobody can tell when it was read
  useEffect(() => {
    if (facts.streaming) setReading(true);
  }, [facts.streaming]);
  useEffect(() => {
    let typed: ReturnType<typeof setTimeout> | undefined;
    let composing = false;
    const inLog = (t: EventTarget | null) => t instanceof Element && !!t.closest('[role=log]');
    const side = () => btn.current?.closest('aside, [role=dialog], footer') ?? null;
    const edit = () => {
      setTyping(true);
      clearTimeout(typed);
      typed = setTimeout(() => !composing && setTyping(false), TYPING_MS);
    };
    const onPointer = (e: Event) => {
      if (inLog(e.target)) setReading(true);
      // an explicit touch on the side panel, outside the transcript, ends reading
      else if (e.type === 'pointerdown' && e.target instanceof Node && side()?.contains(e.target)) setReading(false);
    };
    const onScroll = (e: Event) => {
      const el = e.target;
      if (el instanceof Element && el.matches('[role=log]') && el.scrollHeight - el.scrollTop - el.clientHeight > 48) setReading(true);
    };
    const onComp = (e: Event) => {
      composing = e.type === 'compositionstart';
      edit();
    };
    const onSel = () => setSelecting(!!document.getSelection()?.toString());
    const onFocus = () => setBlurred(false);
    const onBlur = () => setBlurred(true);
    const opts = { capture: true, passive: true } as const;
    for (const t of ['pointerdown', 'pointerover', 'touchstart', 'focusin', 'wheel']) document.addEventListener(t, onPointer, opts);
    document.addEventListener('scroll', onScroll, opts);
    document.addEventListener('input', edit, opts);
    document.addEventListener('compositionstart', onComp, opts);
    document.addEventListener('compositionend', onComp, opts);
    document.addEventListener('selectionchange', onSel);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    return () => {
      clearTimeout(typed);
      for (const t of ['pointerdown', 'pointerover', 'touchstart', 'focusin', 'wheel']) document.removeEventListener(t, onPointer, opts);
      document.removeEventListener('scroll', onScroll, opts);
      document.removeEventListener('input', edit, opts);
      document.removeEventListener('compositionstart', onComp, opts);
      document.removeEventListener('compositionend', onComp, opts);
      document.removeEventListener('selectionchange', onSel);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
    };
  }, []);
  const locked = reading || typing || selecting || blurred || !visible;
  useLayoutEffect(() => brain.setLocked(locked), [brain, locked]);

  // the drawing: inlined once, then only its attributes change
  const svgEl = () => art.current?.firstElementChild as SVGSVGElement | null | undefined;
  useLayoutEffect(() => {
    const el = svgEl();
    if (!el) return;
    const size = phone ? '24' : '32';
    el.setAttribute('width', size);
    el.setAttribute('height', size);
  }, [phone]);
  useLayoutEffect(() => {
    svgEl()?.setAttribute('data-state', view.pose);
  }, [view.pose]);
  useLayoutEffect(() => {
    const el = svgEl();
    if (!el || !view.play) return;
    el.classList.remove('play');
    void el.getBoundingClientRect(); // restart the animation
    el.classList.add('play');
    const t = setTimeout(() => el.classList.remove('play'), PLAY_MS[view.pose] + 40);
    return () => clearTimeout(t);
  }, [view.play, view.pose]);
  // lock: pause a running movement where it is; unlock: drop it, the machine already snapped still
  useLayoutEffect(() => {
    const el = svgEl();
    if (!el) return;
    el.classList.toggle('held', locked);
    if (!locked) el.classList.remove('play');
  }, [locked]);

  return (
    <button
      ref={btn}
      type="button"
      aria-label="Wave to Purl"
      data-phone={phone || undefined}
      className={cn('nx-purl', phone && 'nx-purl-phone')}
      onClick={() => brain.tap()}
    >
      <span ref={art} aria-hidden className="contents" dangerouslySetInnerHTML={useMemo(() => ({ __html: svg }), [])} />
    </button>
  );
}

/** "Hide for this chat" / "Show for this chat", for the chat's menu (slot chat.menu.items, props { sessionId, onDone }). */
export function PurlChatItem({ sessionId, onDone }: { sessionId?: string; onDone?: () => void }) {
  const { pet, petHidden } = useNextPrefs();
  if (!sessionId || pet === 'off') return null;
  const hidden = petHidden.includes(sessionId);
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      onClick={() => {
        void setNext({ petHidden: hidden ? petHidden.filter((x) => x !== sessionId) : [...petHidden, sessionId].slice(-200) });
        onDone?.();
      }}
      className="flex min-h-[30px] w-full items-center gap-2 rounded-[var(--r-1)] px-2 py-1 text-left text-[13px] text-fg outline-none hov:bg-hover focus-visible:bg-hover phone:min-h-12 phone:rounded-[10px] phone:text-[16px]"
    >
      <span className="min-w-0 flex-1 truncate">{hidden ? 'Show Purl in this chat' : 'Hide Purl in this chat'}</span>
    </button>
  );
}

registerSlot('chat.menu.items', PurlChatItem);
