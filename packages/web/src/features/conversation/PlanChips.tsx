/**
 * Limits in the chat (#418): every plan or key the conversation is using or
 * will use next, one small meter per model family (the chat's model, the
 * agents it started, the plan calls move to), left of the model picker. A
 * tap opens the plans with each window, why the chat runs there and where it
 * goes when one runs out. A family the chat does not use does not show; a
 * plan with no window read yet shows nothing rather than a fake 0%.
 */
import { useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import type { Session, SessionStatus } from '@conclave/core/types';
import type { AccountDto } from '@conclave/core/client';
import { creditsWords, windowApplies, windowPace } from '@conclave/core/accounts/windows';
import { useHub } from '@/store/store';
import { useIsMobile, useNow } from '@/lib/hooks';
import { durationShort } from '@/lib/format';
import { cn } from '@/lib/text';
import { modelName } from '@/lib/models';
import { Popover } from '@/components/ui/Overlay';
import { CompanyMark } from '@/components/logo';
import { LimitGauge, LimitRow, STALE_MS, ago, limitTone, useLimitThresholds, windowLabel, type LimitTone } from '@/components/ui/Meter';
import { STATE_WORD, chatFamilies, limitFallbackRoute, markedName, resetWords, rowWindows, sessionPlan, useAccounts, usedOf, type ChatFamily, type PlanReason, type PlanUse } from '@/lib/accounts';
import { Row } from './ComposerParts';
import { QUIET, useQuietLevel } from './quietLevel';
import { useGuest } from '@/features/chat/shared';

const bareModelId = (m: string) => m.slice(m.lastIndexOf('/') + 1);

/** A child session still at work: its model is in use. */
const ACTIVE = new Set<SessionStatus>(['running', 'waiting_approval', 'waiting_input', 'waiting_reset', 'paused']);

/**
 * The families a chat uses: its model (or the one picked for a new chat), the
 * models of the agents it started that are still at work, and, when no other
 * plan serves the chat's model, the owner's usage fallback model.
 */
export function useChatFamilies(session: Session | undefined, model: string | undefined, also?: readonly string[]): ChatFamily[] {
  const { status } = useAccounts();
  const agentModel = useHub((s) => s.agents.find((a) => a.name === session?.agent)?.model);
  const hubDefault = useHub((s) => s.hub?.defaultModel);
  const sessions = useHub((s) => s.sessions);
  const config = useHub((s) => s.config);
  const now = useNow(60_000);
  const guest = useGuest(session);
  const running = session?.model ?? model;
  return useMemo(() => {
    // a shared chat seen by someone else: their plans do not serve it, so no chips
    if (!running || guest) return [];
    const kids = session ? Object.values(sessions).filter((s) => s.parentId === session.id && ACTIVE.has(s.status)).map((s) => ({ model: s.model, role: 'agent' as const, meta: s.meta })) : [];
    // also: models the session's mode runs besides its own (debaters, jurors); only the Next usage line passes them
    const list = [{ model: running, role: 'chat' as const }, ...kids, ...(also ?? []).filter((m) => m !== running).map((m) => ({ model: m, role: 'agent' as const }))];
    const fams = chatFamilies(list, session?.meta, agentModel ?? hubDefault, status, now);
    const chat = fams.flatMap((f) => f.uses).find((u) => u.role === 'chat');
    // the usage fallback list is the owner's (config is only theirs): used when the chat's model has no other plan
    const route = limitFallbackRoute(config?.models as Parameters<typeof limitFallbackRoute>[0]);
    if (chat?.next || route.kind !== 'usage') return fams;
    return chatFamilies([...list, { model: route.models[0], role: 'next' }], session?.meta, agentModel ?? hubDefault, status, now);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, guest, session, sessions, agentModel, hubDefault, status, config, now, also?.join('\n')]);
}

export interface ChipWords {
  /** Desktop, one family: "neu-claude · 5h 42%". */
  text: string;
  /** Phone, or one of several families: "5h 42%", "78% · 15:40". */
  short: string;
  tone: LimitTone | 'dim';
  /** The meter's fill; none when the plan is out (the words say it). */
  pct?: number;
  /** Stale: "last known, 42 min ago". */
  title?: string;
}

/** What a family's chip says, from the state table in the spec (B); undefined hides it. */
export function chipWords(f: ChatFamily, t: { warn: number; fault: number }, now: number): ChipWords | undefined {
  const out = f.uses.find((u) => u.role !== 'next' && !u.ready);
  if (out) {
    const name = markedName(out.a);
    if (out.next) return { text: `${name} full → ${markedName(out.next)}`, short: `full → ${markedName(out.next)}`, tone: 'fault' };
    const until = out.a.until ?? out.window?.resetsAt;
    const words = until && until > now ? `Full until ${resetWords(until, now)}` : 'Full';
    return { text: words, short: words, tone: 'fault' };
  }
  const u = f.tight;
  const w = u?.window;
  const pct = w ? usedOf(w) : undefined;
  if (!u || !w || pct === undefined) return undefined;
  // a full ChatGPT plan running on its own Codex credits
  const credits = creditsWords(u.a.windows, now, bareModelId(u.model));
  if (credits) return { text: `${markedName(u.a)} · ${credits}`, short: credits.replace('using ', ''), tone: 'warn' };
  const observed = u.a.observedAt ?? w.observedAt ?? 0;
  const stale = observed > 0 && now - observed > STALE_MS;
  const tone: ChipWords['tone'] = stale ? 'dim' : limitTone(pct, t);
  const title = stale ? `last known, ${ago(observed, now)}` : undefined;
  if (w.kind === 'budget') return { text: `budget ${pct}%`, short: `budget ${pct}%`, tone, pct, title };
  const pace = windowPace(w, now);
  const hot = pct >= t.warn || pace.fullAt !== undefined;
  const reset = hot && w.resetsAt ? resetWords(w.resetsAt, now) : undefined;
  return { text: `${markedName(u.a)} · ${w.name} ${pct}%${reset ? ` · ${reset}` : ''}`, short: reset ? `${pct}% · ${reset}` : `${w.name} ${pct}%`, tone, pct, title };
}

const RANK: Record<ChipWords['tone'], number> = { fault: 3, warn: 2, neutral: 1, dim: 0 };
const TONE_TEXT: Record<ChipWords['tone'], string> = { neutral: 'text-fg-3', dim: 'text-fg-3', warn: 'text-warn', fault: 'text-fault' };

/** "5-hour", "weekly", "week, opus". */
function windowWords(name: string): string {
  const n = name.trim().toLowerCase();
  return n === '5h' ? '5-hour' : n === '7d' ? 'weekly' : windowLabel(name).toLowerCase();
}

/**
 * The near-limit line above the composer (spec B): the first plan in use whose
 * window is at the fault threshold, or would fill within 30 minutes at its
 * pace. At 100% the limit notice takes over.
 */
export function headsUp(fams: ChatFamily[], fault: number, now: number): { use: PlanUse; text: string; key: string } | undefined {
  for (const f of fams)
    for (const u of f.uses) {
      const w = u.window;
      if (u.role === 'next' || !w?.resetsAt || w.resetsAt <= now) continue;
      const pct = usedOf(w) ?? 0;
      if (pct >= 100) continue;
      const fullAt = windowPace(w, now).fullAt;
      if (pct < fault && !(fullAt && fullAt - now <= 30 * 60_000)) continue;
      const then = u.next ? `Then calls go to ${markedName(u.next)}.` : 'Then this chat waits.';
      return { use: u, key: `${u.a.id}:${w.name}:${w.resetsAt}`, text: `${markedName(u.a)}'s ${windowWords(w.name)} limit is ${pct}% used, resets ${resetWords(w.resetsAt, now)} (in ${durationShort(w.resetsAt - now)}). ${then}` };
    }
  return undefined;
}

/**
 * Opens the model picker in the composer's quiet row.
 * shortcut: finds the chip by its data attribute; a composer without one (the phone chat's sheet) does nothing, pass a handler when that matters.
 */
export function openModelPicker(): void {
  document.querySelector<HTMLElement>('[data-chip="model"]')?.click();
}

export const vendorMark = (vendor: string) => (vendor === 'gemini' ? 'google' : vendor);

/** The chips: one mini meter per family in use, or on phones the most urgent one and "+N". A tap opens every plan. */
export function PlanChips({ session, model }: { session?: Session; model?: string }) {
  const fams = useChatFamilies(session, model);
  const t = useLimitThresholds();
  const now = useNow(30_000);
  const mobile = useIsMobile();
  const quiet = useQuietLevel();
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const shown = fams.flatMap((f) => {
    const w = chipWords(f, t, now);
    return w ? [{ f, w }] : [];
  });
  if (!shown.length) return null;
  // a phone has room for one; a desktop for three, the most urgent first when there are more
  const room = mobile ? 1 : 3;
  const list = shown.length > room ? [...shown].sort((x, y) => RANK[y.w.tone] - RANK[x.w.tone] || (y.w.pct ?? 100) - (x.w.pct ?? 100)).slice(0, room) : shown;
  // the phone row short of room: the bars and "97%" only, the rest is in the sheet
  const short = quiet >= QUIET.LIMITS_SHORT;
  const more = short ? 0 : shown.length - list.length;
  const several = shown.length > 1;
  const spoken = shown.map(({ f, w }) => `${f.vendorName} ${w.text}`).join(', ');
  return (
    <>
      <button ref={ref} type="button" data-chip="plan" aria-label={`Limits: ${spoken}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex h-6 min-w-0 shrink items-center gap-2.5 rounded-[var(--r-1)] px-1.5 text-[12px] hov:bg-hover phone:h-9 phone:gap-1.5 phone:px-1 phone:text-[13px]">
        {list.map(({ f, w }) => (
          <span key={f.vendor} title={w.title} className={cn('flex min-w-0 items-center gap-1.5 whitespace-nowrap', TONE_TEXT[w.tone])}>
            {several && !short && <CompanyMark provider={vendorMark(f.vendor)} size={12} className="shrink-0" />}
            {w.pct !== undefined && <LimitGauge value={w.pct} segments={6} label={f.vendorName} dim={w.tone === 'dim'} className="w-[26px] shrink-0 phone:h-1.5" />}
            <span className="num truncate">{short && w.pct !== undefined ? `${w.pct}%` : several || mobile ? w.short : w.text}</span>
          </span>
        ))}
        {more > 0 && <span className="num shrink-0 text-fg-3">+{more}</span>}
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} placement="top-end" width={360} maxHeight={560} label="Limits" sheetTitle="Limits">
        <ChatLimits fams={fams} session={session} model={session?.model ?? model} onClose={() => setOpen(false)} />
      </Popover>
    </>
  );
}

/** "neu-claude, Max 20x": a plan by its short name and its plan, a key by its label. */
const planWords = (a: AccountDto) => [markedName(a), a.plan].filter(Boolean).join(', ');

const STATE_TEXT: Record<string, string> = { ok: 'text-ok', warn: 'text-warn', fault: 'text-fault', dim: 'text-fg-3', live: 'text-fg' };

/** One plan or key: its name, its state when not ready, and the windows that limit this model (as on Usage). */
function PlanLimits({ a, model, note }: { a: AccountDto; model: string; note?: string }) {
  const state = STATE_WORD[a.state];
  const windows = rowWindows(a).filter((w) => windowApplies(w, model));
  const credits = creditsWords(a.windows, Date.now(), bareModelId(model));
  return (
    <div className="py-1.5">
      <div className="flex items-baseline justify-between gap-3 text-[13px] phone:text-[15px]">
        <span className="min-w-0 truncate text-fg">
          {planWords(a)}
          {note && <span className="text-[12px] text-fg-3 phone:text-[13px]"> · {note}</span>}
        </span>
        {state.tone !== 'ok' && <span className={cn('shrink-0 text-[12px] phone:text-[13px]', STATE_TEXT[state.tone])}>{state.word}</span>}
        {state.tone === 'ok' && credits && <span className="shrink-0 text-[12px] text-warn phone:text-[13px]">{credits}</span>}
      </div>
      {windows.map((w) => (
        <LimitRow key={w.name} window={w} plan={planWords(a)} blocked={a.state === 'limited' && (w.usedPercent ?? 0) >= 99} />
      ))}
      {!windows.length && <p className="m-0 text-[12px] text-fg-3 phone:text-[13px]">not read yet</p>}
    </div>
  );
}

/** The plan or key the chat's model runs on, why, the others that serve it, and where calls go when it runs out (GET /api/accounts). */
export function PlanSection({ session, model, fallback }: { session?: Session; model: string; /** The usage fallback model, when the owner set one. */ fallback?: string }) {
  const { status } = useAccounts();
  const agentModel = useHub((s) => s.agents.find((a) => a.name === session?.agent)?.model);
  const hubDefault = useHub((s) => s.hub?.defaultModel);
  const plan = sessionPlan(model, session?.meta, agentModel ?? hubDefault, status);
  if (!plan) return null;
  const bare = model.slice(model.lastIndexOf('/') + 1);
  const why = (r: PlanReason) =>
    r.kind === 'fallback' ? `Usage fallback: ${modelName(r.from)} hit its limit. It goes back once that is ready.` : r.kind === 'switched' ? `${r.was ? markedName(r.was) : modelName(r.from)} hit its limit, so it moved here until that resets.` : r.kind === 'picked' ? 'Picked for this conversation.' : 'The default model.';
  const route = plan.current && !plan.pinned ? ' First ready plan in your order.' : '';
  const then = plan.next ? `next calls go to ${markedName(plan.next)}` : fallback ? `next calls go to ${modelName(fallback)}` : 'this chat waits';
  return (
    <div>
      <dl className="m-0 space-y-1.5 text-[13px] phone:text-[15px]">
        <Row k="Model">{modelName(model)}</Row>
        <Row k="On">{plan.current ? planWords(plan.current) : 'No plan or key ready'}</Row>
      </dl>
      <p className="m-0 mt-1 text-[12px] text-fg-3 phone:text-[13px]">
        {why(plan.reason)}
        {route}
      </p>
      {plan.current && <PlanLimits a={plan.current} model={bare} />}
      {plan.others.length > 0 && (
        <>
          <div className="mt-2 text-[12px] text-fg-3 phone:text-[13px]">Also serves it</div>
          {plan.others.map((a) => (
            <PlanLimits key={a.id} a={a} model={bare} />
          ))}
        </>
      )}
      <p className="m-0 mt-1 text-[12px] text-fg-3 phone:text-[13px]">If this runs out: {then}.</p>
    </div>
  );
}

const ROLE: Record<PlanUse['role'], string> = { chat: 'this chat', agent: 'agent', next: 'next in line' };

/** The chips' popover (a sheet on phones): a block per family, the chat's model first with its plan in full, then Switch model and All limits. */
export function ChatLimits({ fams, session, model, onClose }: { fams: ChatFamily[]; session?: Session; model?: string; onClose: () => void }) {
  const config = useHub((s) => s.config);
  const route = limitFallbackRoute(config?.models as Parameters<typeof limitFallbackRoute>[0]);
  const fallback = route.kind === 'usage' ? route.models[0] : undefined;
  return (
    <>
      {fams.map((f) => {
        const chat = f.uses.some((u) => u.role === 'chat');
        // the chat's own plans are in its PlanSection; the rest of the family follows
        const rest = chat ? f.uses.filter((u) => u.role === 'agent' && u.model !== model) : f.uses;
        return (
          <section key={f.vendor} aria-label={f.vendorName} className="border-b border-rule p-3">
            <h3 className="m-0 mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-fg-2 phone:text-[13px]">
              <CompanyMark provider={vendorMark(f.vendor)} size={14} tone="brand" />
              {f.vendorName}
            </h3>
            {chat && model && <PlanSection session={session} model={model} fallback={fallback} />}
            {rest.map((u) => (
              <PlanLimits key={`${u.a.id}:${u.model}`} a={u.a} model={u.model.slice(u.model.lastIndexOf('/') + 1)} note={`${ROLE[u.role]}, ${modelName(u.model)}`} />
            ))}
          </section>
        );
      })}
      <div className="flex items-center gap-4 px-3 py-2 text-[12px] phone:text-[13px]">
        <button
          type="button"
          className="link phone:min-h-11"
          onClick={() => {
            onClose();
            openModelPicker();
          }}
        >
          Switch model
        </button>
        <Link href="/usage" className="link" onClick={onClose}>
          All limits
        </Link>
      </div>
    </>
  );
}
