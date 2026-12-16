/**
 * A question from a running session under the Next look (r5 DESIGN.md §7.3,
 * GPT round 2's card without its tint): one hairline box, the question with
 * who asks, "1 of 2" and a segment per step at the right; one 32px row per
 * option (44 on touch) with a check or radio, its label and its hint at the
 * right; "Other…" opens a field in place. Nothing is sent on a pick: Back and
 * Next walk the steps and keep every choice, the last step's Submit sends
 * them all. Keys: 1-9 pick, Enter goes on. The answer logic is Classic's
 * (answerQuestion with question -> answer).
 */
import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { QuestionRequest } from '@conclave/core/types';
import { answerQuestion, useHub, useOnPage } from '@/store/store';
import { askFromInbox, askFromLine, askHome } from '@/lib/asks';
import { cn } from '@/lib/text';
import { ModelName } from '@/components/logo';

type Choice = { picked: string[]; other: string | null };
const EMPTY: Choice = { picked: [], other: null };

/** What a step answers with: the picked labels, then the Other text; '' when nothing. */
export function answerOf(c: Choice | undefined): string {
  if (!c) return '';
  const other = c.other?.trim();
  return [...c.picked, ...(other ? [other] : [])].join(', ');
}

export function NextQuestion({ question: req, inSession, here, className, title }: { question: QuestionRequest; inSession?: boolean; here?: string; className?: string; title?: string }) {
  const session = useHub((s) => s.sessions[req.sessionId]);
  const homeTitle = useHub((s) => (req.from ? s.sessions[askHome(req)]?.title : undefined));
  const from = here ? askFromLine(req, here) : undefined;
  const heading = title ?? askFromInbox(req, homeTitle) ?? session?.title ?? 'Question';
  useOnPage(req.id);
  const [step, setStep] = useState(0);
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const q = req.questions[step];
  const total = req.questions.length;
  const c = choices[step] ?? EMPTY;
  const multi = !!q?.multiSelect;
  const ready = !!answerOf(c);
  const last = step === total - 1;

  const set = (next: Choice) => setChoices((all) => ({ ...all, [step]: next }));
  const toggle = (label: string) => {
    if (busy) return;
    if (multi) set({ ...c, picked: c.picked.includes(label) ? c.picked.filter((x) => x !== label) : [...c.picked, label] });
    else set({ picked: c.picked[0] === label ? [] : [label], other: null });
  };
  const go = async () => {
    if (!ready || busy) return;
    if (!last) return setStep(step + 1);
    const out: Record<string, string> = {};
    req.questions.forEach((x, i) => (out[x.question] = answerOf(choices[i])));
    setBusy(true);
    await answerQuestion(req.id, out);
    setBusy(false);
  };

  // 1-9 pick, Enter goes on; only while focus is in the card and not in its field
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' && e.key !== 'Enter') return;
      const n = Number(e.key);
      if (n >= 1 && n <= 9 && q?.options[n - 1]) {
        e.preventDefault();
        toggle(q.options[n - 1].label);
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void go();
      }
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  });

  if (!q) return null;
  const box = multi ? 'rounded-[4px]' : 'rounded-full';
  return (
    <div ref={root} id={`ask-${req.id}`} data-nx-question="" data-ask-from={from ? '' : undefined} className={cn('my-2 rounded-[10px] border border-rule-2 bg-raise', className)}>
      {from && <p className="m-0 truncate px-3 pt-2 text-[12px] leading-[16px] text-fg-3">{from}</p>}
      {!inSession && <p className="m-0 truncate px-3 pt-2 text-[12px] leading-[16px] text-fg-3">{heading}</p>}
      <div className="flex items-start gap-3 px-3 pt-2.5 pb-1.5">
        <p className="m-0 min-w-0 flex-1 text-[14px] leading-[20px] font-semibold text-fg phone:text-[15px]">
          {q.question}
          {!from && (
            <span className="ml-1.5 font-normal text-fg-3">
              {session?.model ? <ModelName model={session.model} as="model" size={13} logo={false} /> : 'The agent'} asks
            </span>
          )}
        </p>
        {total > 1 && (
          <span className="flex shrink-0 items-center gap-2 pt-0.5 text-[12px] text-fg-3">
            <span className="nx-num">
              {step + 1} of {total}
            </span>
            <span aria-hidden className="flex gap-1">
              {req.questions.map((_, i) => (
                <span key={i} className={cn('h-[3px] w-6 rounded-full transition-colors duration-200', i <= step ? 'bg-signal' : 'bg-rule-2')} />
              ))}
            </span>
          </span>
        )}
      </div>
      <div key={step} role={multi ? 'group' : 'radiogroup'} aria-label={q.question} className="nx-answer px-1.5 pb-1">
        {q.options.map((o, i) => {
          const on = c.picked.includes(o.label);
          return (
            <button
              key={o.label}
              type="button"
              role={multi ? 'checkbox' : 'radio'}
              aria-checked={on}
              disabled={busy}
              onClick={() => toggle(o.label)}
              className="flex min-h-8 w-full items-center gap-2.5 rounded-[6px] px-1.5 text-left hov:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-signal phone:min-h-11"
            >
              <span aria-hidden className={cn('grid size-4 shrink-0 place-items-center border transition-colors duration-150', box, on ? 'border-signal bg-signal text-[var(--nx-on-accent,var(--bg))]' : 'border-fg-4')}>
                {on && (multi ? <Check className="size-3" strokeWidth={3} /> : <span className="size-1.5 rounded-full bg-current" />)}
              </span>
              <span className={cn('min-w-0 shrink-0 truncate text-[13.5px] leading-[20px] text-fg phone:text-[15px]', on && 'font-[550]')}>{o.label}</span>
              {o.description && <span className="min-w-0 flex-1 truncate text-right text-[12px] text-fg-3 phone:text-[13px]">{o.description}</span>}
              {i < 9 && !o.description && <span className="nx-num ml-auto shrink-0 text-[11px] text-fg-4 phone:hidden">{i + 1}</span>}
            </button>
          );
        })}
        {c.other === null ? (
          <button type="button" disabled={busy} onClick={() => set({ picked: multi ? c.picked : [], other: '' })} className="flex min-h-8 w-full items-center gap-2.5 rounded-[6px] px-1.5 text-left text-[13.5px] text-fg-3 hov:bg-hover phone:min-h-11 phone:text-[15px]">
            <span aria-hidden className={cn('size-4 shrink-0 border border-fg-4', box)} />
            Other…
          </button>
        ) : (
          <div className="flex min-h-8 items-center gap-2.5 px-1.5 phone:min-h-11">
            <span aria-hidden className={cn('size-4 shrink-0 border border-signal', box)} />
            <input
              autoFocus
              value={c.other}
              onChange={(e) => set({ ...c, picked: multi ? c.picked : [], other: e.target.value })}
              placeholder="Your answer"
              aria-label="Your answer"
              className="h-7 min-w-0 flex-1 border-b border-rule-2 bg-transparent text-[13.5px] text-fg outline-none placeholder:text-fg-3 focus:border-signal phone:text-[16px]"
            />
          </div>
        )}
      </div>
      <div className="flex items-center gap-3 border-t border-rule px-3 py-1.5">
        <button type="button" disabled={step === 0 || busy} onClick={() => setStep(step - 1)} className="h-7 rounded-[6px] px-1.5 text-[13px] text-fg-2 hov:bg-hover disabled:text-fg-4 disabled:hover:bg-transparent phone:h-10">
          Back
        </button>
        <span className="ml-auto text-[12px] text-fg-3">{multi ? 'Choose any' : 'Choose one'}</span>
        <button
          type="button"
          disabled={!ready || busy}
          onClick={() => void go()}
          className="nx-press h-7 rounded-[7px] bg-solid px-3 text-[13px] font-medium text-solid-fg transition-opacity duration-150 disabled:opacity-40 phone:h-10 phone:px-4"
        >
          {busy ? 'Sending' : last ? 'Submit' : 'Next'}
        </button>
      </div>
    </div>
  );
}
