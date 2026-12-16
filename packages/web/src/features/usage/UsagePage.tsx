/**
 * Usage (#417, docs/design usage redesign): one column, the same order at
 * every width. Limits first and full width: a card per plan or key in the
 * hub's order, each window with how full it is, the pace tick, when it
 * resets and, when it would run out first, about when. Then the range's
 * Spend (plan value, billed, requests), one stacked chart of value per day
 * (Paid under Plan), one breakdown table with a switch, and the activity.
 * The range and the breakdown live in the URL (?range=, ?by=).
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useLocation, useSearch } from 'wouter';
import type { LimitState, UsageRecord } from '@conclave/core/types';
import type { AccountDto, UsageBucketDto, UsageSummary } from '@conclave/core/client';
import { RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import { attempt, useHub, useIsOwner } from '@/store/store';
import { useIsMobile, useIsWide, useLoad, useNow } from '@/lib/hooks';
import { cn } from '@/lib/text';
import { compact, duration, hhmm, shortDate, usd } from '@/lib/format';
import { harnessId, modelName } from '@/lib/models';
import { Page, PageHeader } from '@/components/ui/Page';
import { Segmented } from '@/components/ui/Field';
import { Section, SectionHeading, TextAction, Notice } from '@/components/ui/Section';
import { Meter, LimitGroup, AccountLimitCard, accountStateWord, ago, cardWindows } from '@/components/ui/Meter';
import { limitKey } from '@conclave/core/accounts/windows';
import { Table, type Column } from '@/components/ui/Table';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { Button } from '@/components/ui/Button';
import { HarnessName, ModelName } from '@/components/logo';
import { useAccounts, limitFallbackRoute, resetWords } from '@/lib/accounts';
import { CostColumns, type ColumnDatum } from './charts';
import { StatCard } from './StatCard';
import { ByChat } from './ByChat';
import { useNext } from '@/lib/next/prefs';
import { ModelSpeed } from '@/features/next/agents/ModelSpeed';
import { deltaWords, planServed, saved, stackOf, topRows, worth } from './value';

export type Range = 'today' | '7d' | '30d' | '90d';
export type By = 'model' | 'account' | 'source' | 'purpose' | 'device';
const RANGES: Range[] = ['today', '7d', '30d', '90d'];
const BYS: By[] = ['model', 'account', 'source', 'purpose', 'device'];
const DAY = 86_400_000;
const HOUR = 3_600_000;

function startOfDay(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function dayKey(t: number) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const keyTime = (key: string) => new Date(key + 'T12:00').getTime();
const DAYS: Record<Exclude<Range, 'today'>, number> = { '7d': 7, '30d': 30, '90d': 90 };

/** The range from the start of its first day to now, and the same length just before it. */
export function rangeBounds(range: Range, now: number): { from: number; to: number; prevFrom: number; prevTo: number } {
  const from = range === 'today' ? startOfDay(now) : startOfDay(now - (DAYS[range] - 1) * DAY);
  const len = range === 'today' ? DAY : DAYS[range] * DAY;
  return { from, to: now, prevFrom: from - len, prevTo: from - 1 };
}

const EMPTY: UsageBucketDto = { key: '', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, apiValueUsd: 0, calls: 0 };
const tokensIn = (b: UsageBucketDto) => b.inputTokens + b.cacheReadTokens + b.cacheWriteTokens;
const cacheRate = (b: UsageBucketDto) => (tokensIn(b) ? b.cacheReadTokens / tokensIn(b) : 0);
const percent = (f: number) => `${Math.round(f * 100)}%`;

/** Where usage came from, in words. */
const SOURCES: Record<string, { name: string; help: string }> = {
  api: { name: 'Direct API', help: 'sessions, routines and juries calling providers' },
  chat: { name: 'Chat', help: 'conversations on the Chat page' },
  gateway: { name: 'Gateway', help: 'CLIs routed through the hub' },
  starter: { name: 'Window starter', help: 'one tiny request per 5-hour window' },
  'claude-code': { name: 'Claude Code', help: 'read from its own logs' },
  codex: { name: 'Codex', help: 'read from its own logs' },
  'gemini-cli': { name: 'Gemini CLI', help: 'read from its own logs' },
  opencode: { name: 'OpenCode', help: 'read from its own logs' },
};

/** What each call was for. */
const PURPOSES: Record<string, string> = {
  turn: 'Session turns',
  jury: 'Juries',
  debate: 'Debates',
  review: 'Second opinions',
  compaction: 'Compaction',
  title: 'Titles',
  memory: 'Memory notes',
  routine: 'Routines',
  summary: 'Summaries',
  handoff: 'Switches',
  starter: 'Window starter',
};

const capital = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** ?range= and ?by= with their defaults; anything else in the URL stays. */
function useUrlState(): { range: Range; by: By; set: (p: { range?: Range; by?: By }) => void } {
  const search = useSearch();
  const [loc, navigate] = useLocation();
  const q = new URLSearchParams(search);
  const range = (RANGES as string[]).includes(q.get('range') ?? '') ? (q.get('range') as Range) : '30d';
  const by = (BYS as string[]).includes(q.get('by') ?? '') ? (q.get('by') as By) : 'model';
  const set = (p: { range?: Range; by?: By }) => {
    const next = new URLSearchParams(search);
    if (p.range) next.set('range', p.range);
    if (p.by) next.set('by', p.by);
    navigate(`${loc}?${next}`, { replace: true });
  };
  return { range, by, set };
}

export default function UsagePage() {
  const mobile = useIsMobile();
  const [, navigate] = useLocation();
  const { range, by, set } = useUrlState();
  // the Next look (owner only) adds average tok/s per model
  const next = useNext();
  const usageVersion = useHub((s) => s.usageVersion);
  const tick = Math.floor(usageVersion / 3);

  // the range ends now: new usage moves the end, or every reload would leave it out
  const b = useMemo(() => rangeBounds(range, Date.now()), [range, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const tz = new Date().getTimezoneOffset();
  const usage = useLoad(() => api().usage({ from: b.from, to: b.to, tzOffset: tz }), [b.from, b.to]);
  const prev = useLoad(() => api().usage({ from: b.prevFrom, to: b.prevTo, tzOffset: tz }), [b.from]);
  const u = usage.data;
  const empty = !!u && u.totals.calls === 0 && u.totals.costUsd === 0;

  const rangeControl = (
    <Segmented
      label="Range"
      size={mobile ? 'md' : 'sm'}
      full={mobile}
      value={range}
      onChange={(r) => set({ range: r })}
      options={[
        { value: 'today', label: 'Today' },
        { value: '7d', label: '7d' },
        { value: '30d', label: '30d' },
        { value: '90d', label: '90d' },
      ]}
    />
  );

  let rangeBody: ReactNode;
  if (usage.error && !u)
    rangeBody = (
      <Notice tone="fault" action={{ label: 'Retry', onClick: usage.reload }}>
        {`Couldn't load usage. ${usage.error}`}
      </Notice>
    );
  else if (!u) rangeBody = <SpendSkeleton />;
  else
    rangeBody = (
      <>
        <SpendCards u={u} prev={prev.data} />
        {empty ? (
          range === '30d' ? (
            <EmptyState wave={false} action={{ label: 'Start a session', onClick: () => navigate('/') }}>
              Nothing used in the last 30 days. Spend and where it went show up here once a session runs.
            </EmptyState>
          ) : (
            <EmptyState wave={false} action={{ label: 'Show the last 30 days', onClick: () => set({ range: '30d' }) }}>
              Nothing used in this range. Pick a longer one, or start a session and it shows up here.
            </EmptyState>
          )
        ) : (
          <>
            <PerDay u={u} range={range} from={b.from} to={b.to} dim={usage.loading} mobile={mobile} />
            <Breakdown u={u} by={by} onBy={(x) => set({ by: x })} />
            {next && <ModelSpeed range={range} />}
            <ByChat u={u} from={b.from} to={b.to} />
          </>
        )}
      </>
    );

  return (
    <Page width="wide">
      <PageHeader title="Usage" />
      <div className="space-y-9">
        <Limits />
        <section aria-labelledby="usage-spend" className="space-y-6">
          <div>
            <SectionHeading id="usage-spend" right={!mobile && rangeControl}>
              Spend
            </SectionHeading>
            {mobile && <div className="mt-3">{rangeControl}</div>}
          </div>
          {rangeBody}
        </section>
        {u && !empty && <Activity from={b.from} to={b.to} />}
      </div>
    </Page>
  );
}

// ---------------------------------------------------------------------------
// Limits (live, not tied to the range)
// ---------------------------------------------------------------------------

/**
 * The vendor of a provider-level limit state: the readers' ids (core usage/readers) and CLIProxyAPI's credential
 * names (core accounts/vendors.ts, which web cannot import: it pulls in Bun-only code). Android: Limits.looseVendor.
 */
const READER_VENDOR: Record<string, string> = { 'claude-max': 'anthropic', 'claude-code': 'anthropic', claude: 'anthropic', codex: 'openai', google: 'gemini', antigravity: 'gemini', 'gemini-cli': 'gemini', vertex: 'gemini', kimi: 'moonshot', 'kimi-ai': 'moonshot' };
export const looseVendor = (provider: string) => READER_VENDOR[provider.toLowerCase()] ?? provider.toLowerCase();

/** Accounts in route order (vendors in the order the hub lists them), then any the routes leave out. */
export function routeOrder(accounts: AccountDto[], routes: { order: string[]; match?: string }[]): AccountDto[] {
  const ids = [...new Set(routes.filter((r) => !r.match).flatMap((r) => r.order))];
  const rank = (a: AccountDto) => {
    const i = ids.indexOf(a.id);
    return i < 0 ? ids.length + accounts.indexOf(a) : i;
  };
  return [...accounts].sort((x, y) => rank(x) - rank(y));
}

function Limits() {
  const [, navigate] = useLocation();
  const owner = useIsOwner();
  const map = useHub((s) => s.limits);
  const config = useHub((s) => s.config);
  const now = useNow(30_000);
  const { status, error: loadError, reload } = useAccounts();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const refresh = async () => {
    setBusy(true);
    try {
      const list = await api().refreshLimits();
      useHub.setState({ limits: Object.fromEntries(list.map((l) => [limitKey(l), l])) });
      useHub.setState({ accounts: await api().accounts() });
      setFailed(false);
    } catch {
      // the last numbers stay, dimmed by their age; the header says so
      setFailed(true);
    }
    setBusy(false);
  };

  const accounts = status ? routeOrder(status.accounts, status.routes) : [];
  const ids = new Set(accounts.map((a) => a.id));
  const carded = accounts.filter((a) => cardWindows(a).length > 0 || a.kind === 'subscription');
  const bare = accounts.filter((a) => !carded.includes(a));
  // provider-level states no account owns (Z.ai headers, a plan read from CLI logs or the hub's own CLI login).
  // The hub's Claude Code or Codex login is usually one of the signed in plans: shown only when no plan card covers its vendor
  const covered = new Set(carded.filter((a) => a.kind === 'subscription').map((a) => a.vendor));
  const loose = Object.values(map).filter((l) => (!l.account || !ids.has(l.account)) && !accounts.some((a) => a.kind === 'api' && a.provider === l.provider && !l.account) && !covered.has(looseVendor(l.provider)));
  const blockedVendors = (status?.now ?? []).filter((n) => !n.account && status?.accounts.some((a) => a.vendor === n.vendor));
  const newest = Math.max(0, ...accounts.map((a) => a.observedAt ?? 0), ...Object.values(map).map((l) => l.updatedAt ?? 0));
  const route = limitFallbackRoute(config?.models as Parameters<typeof limitFallbackRoute>[0]);
  const fallback = route.kind === 'usage' ? route.models[0] : undefined;
  const stale = failed || (!!loadError && !!status);

  const right = (
    <span className="flex items-center gap-3 text-[12px] text-fg-3">
      {stale ? (
        <>
          <span className="text-warn">Couldn't refresh. Showing last known.</span>
          <TextAction
            label="Retry"
            onClick={() => {
              reload();
              void refresh();
            }}
          />
        </>
      ) : (
        newest > 0 && <span>Updated {ago(newest, now)}</span>
      )}
      <button type="button" aria-label="Refresh limits" disabled={busy} onClick={() => void refresh()} className="grid size-6 place-items-center rounded-[var(--r-1)] text-fg-3 hov:bg-hover hov:text-fg disabled:opacity-50 phone:size-9">
        <RefreshCw className={cn('size-3.5', busy && 'opacity-50')} strokeWidth={1.75} aria-hidden />
        <span className="sr-only">{busy ? 'Refreshing' : ''}</span>
      </button>
    </span>
  );

  const nothing = status && !accounts.length && !loose.length;
  return (
    <section aria-labelledby="usage-limits">
      <SectionHeading id="usage-limits" right={right}>
        Limits
      </SectionHeading>
      {!status && !loadError && !loose.length ? (
        <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-3 phone:grid-cols-1">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[132px]" />
          ))}
        </div>
      ) : nothing ? (
        <EmptyState
          action={
            <Button variant="outline" onClick={() => navigate('/settings/accounts')}>
              Connect one
            </Button>
          }
        >
          No plans or keys connected.
        </EmptyState>
      ) : (
        <div className={cn('mt-3 space-y-3', stale && 'opacity-70')}>
          {blockedVendors.map((n) => (
            <p key={n.vendor} className="m-0 flex flex-wrap items-baseline gap-x-3 text-[13px] text-fault phone:text-[14px]">
              <span>
                No {n.vendorName} plan can take a call{n.until ? ` until ${resetWords(n.until, now)}` : ''}.{' '}
                {fallback ? (
                  <>
                    Calls go to <ModelName model={fallback} logo={false} className="text-fault" />.
                  </>
                ) : (
                  'Calls wait for the reset.'
                )}
              </span>
              {owner && <TextAction label="Pick another model" onClick={() => navigate('/settings/limit-fallback')} />}
            </p>
          ))}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-3 phone:grid-cols-1">
            {carded.map((a) => (
              <AccountLimitCard key={a.id} a={a} now={status?.now.find((n) => n.vendor === a.vendor)} />
            ))}
            {loose.map((l: LimitState) => (
              <div key={limitKey(l)} className="min-w-0 rounded-[var(--r-2)] border border-rule bg-card px-4">
                <LimitGroup limit={l} right={l.updatedAt ? ago(l.updatedAt, now) : undefined} />
              </div>
            ))}
          </div>
          {bare.length > 0 && <p className="m-0 text-[12px] text-fg-3 phone:text-[13px]">Also: {bare.map((a) => a.label).join(', ')} (no limits)</p>}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Spend
// ---------------------------------------------------------------------------

function SpendSkeleton() {
  return (
    <div className="grid grid-cols-3 gap-3 phone:gap-2">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-[86px]" />
      ))}
    </div>
  );
}

function SpendCards({ u, prev }: { u: UsageSummary; prev?: UsageSummary }) {
  const t = u.totals;
  const p = prev?.totals;
  const value = worth(t);
  const est = (t.estimatedUsd ?? 0) >= 0.005;
  const savedUsd = u.savedUsd ?? saved(t);
  return (
    <div className="grid grid-cols-3 gap-3 phone:gap-2">
      <StatCard label="Plan value" value={usd(value)} sub={savedUsd >= 0.005 ? `saved ${usd(savedUsd)} vs API` : 'at API prices'} delta={deltaWords(value, p && worth(p))} title={est ? 'includes estimated prices' : undefined} />
      <StatCard label="Billed" value={`${est ? '\u2248' : ''}${usd(t.costUsd)}`} title={est ? 'includes estimated prices' : undefined} sub={planServed(t) ? 'plans bill $0 per call' : 'API keys'} delta={deltaWords(t.costUsd, p?.costUsd)} />
      <StatCard label="Requests" value={compact(t.calls)} sub={`cache hits ${percent(u.cacheHitRate)}`} delta={deltaWords(t.calls, p?.calls)} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Per day (or hour, or week)
// ---------------------------------------------------------------------------

type Metric = 'value' | 'calls';
type Slot = { key: string; label: string; long: string; b: UsageBucketDto; current?: boolean; future?: boolean };

const add = (a: UsageBucketDto, b: UsageBucketDto): UsageBucketDto => ({
  key: a.key,
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  costUsd: a.costUsd + b.costUsd,
  apiValueUsd: worth(a) + worth(b),
  calls: a.calls + b.calls,
});

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monDay = (t: number) => `${MON[new Date(t).getMonth()]} ${new Date(t).getDate()}`;

/** The chart's slots: 24 hours for Today (byHour), else days, folded into weeks on a phone for 30 and 90 days. */
export function slotsOf(u: UsageSummary, range: Range, from: number, to: number, weeks: boolean): Slot[] {
  // a hub from before byHour: Today is one day column, never 24 made-up empty hours
  if (range === 'today' && u.byHour) {
    const hours = new Map(u.byHour.map((h) => [h.key.slice(-5, -3), h]));
    const nowHour = new Date(to).getHours();
    return Array.from({ length: 24 }, (_, h) => {
      const hh = String(h).padStart(2, '0');
      return { key: hh, label: hh, long: `${hh}:00 to ${String(h + 1).padStart(2, '0')}:00`, b: hours.get(hh) ?? { ...EMPTY, key: hh }, current: h === nowHour, future: h > nowHour };
    });
  }
  const have = new Map(u.byDay.map((d) => [d.key, d]));
  const days: Slot[] = [];
  const today = dayKey(to);
  for (let t = startOfDay(from); t <= to; t += DAY) {
    const key = dayKey(t + DAY / 2);
    if (days.some((d) => d.key === key)) continue;
    const at = keyTime(key);
    days.push({ key, label: range === '7d' ? new Date(at).toLocaleDateString('en-GB', { weekday: 'short' }) : shortDate(at), long: monDay(at), b: have.get(key) ?? { ...EMPTY, key }, current: key === today });
  }
  if (!weeks) return days;
  // weeks counted back from today, so the last column is this week
  const out: Slot[] = [];
  for (let end = days.length; end > 0; end -= 7) {
    const part = days.slice(Math.max(0, end - 7), end);
    const first = keyTime(part[0].key);
    out.unshift({ key: part[0].key, label: shortDate(first), long: `${monDay(first)} to ${monDay(keyTime(part[part.length - 1].key))}`, b: part.reduce((a, d) => add(a, d.b), { ...EMPTY, key: part[0].key }), current: part.some((d) => d.current) });
  }
  return out;
}

function PerDay({ u, range, from, to, dim, mobile }: { u: UsageSummary; range: Range; from: number; to: number; dim: boolean; mobile: boolean }) {
  const [table, setTable] = useState(false);
  const [metric, setMetric] = useState<Metric>('value');
  const weeks = mobile && (range === '30d' || range === '90d');
  const slots = slotsOf(u, range, from, to, weeks);
  const unit = range === 'today' ? 'hour' : weeks ? 'week' : 'day';
  const title = metric === 'value' ? `Value per ${unit}` : `Requests per ${unit}`;
  const data: ColumnDatum[] = slots.map((s) => {
    const { paid, plan } = stackOf(s.b);
    return {
      key: s.key,
      label: s.label,
      long: s.long,
      value: metric === 'value' ? paid + plan : s.b.calls,
      ...(metric === 'value' ? { inner: paid } : {}),
      current: s.current,
      future: s.future,
      detail: (
        <span className="text-fg-3">
          paid {usd(paid, { precise: paid > 0 && paid < 10 })} · plan {usd(plan, { precise: plan > 0 && plan < 10 })} · {compact(s.b.calls)} {s.b.calls === 1 ? 'request' : 'requests'}
        </span>
      ),
    };
  });
  const fmt = (n: number) => (metric === 'value' ? usd(n) : compact(n));
  return (
    <section aria-labelledby="usage-chart">
      <SectionHeading
        id="usage-chart"
        as="h3"
        right={
          <span className="flex items-center gap-3">
            <Segmented
              label="Chart"
              size="sm"
              value={metric}
              onChange={setMetric}
              options={[
                { value: 'value', label: 'Value $' },
                { value: 'calls', label: 'Requests' },
              ]}
            />
            <TextAction label={table ? 'Chart' : 'Table'} onClick={() => setTable((x) => !x)} />
          </span>
        }
      >
        {title}
      </SectionHeading>
      {table ? (
        <div className="max-h-[340px] overflow-y-auto">
          <table className="tbl">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr>
                <th>{capital(unit)}</th>
                <th className="r">Requests</th>
                <th className="r">Paid</th>
                <th className="r">Plan</th>
              </tr>
            </thead>
            <tbody>
              {[...slots]
                .filter((s) => !s.future)
                .reverse()
                .map((s) => {
                  const { paid, plan } = stackOf(s.b);
                  return (
                    <tr key={s.key}>
                      <td className={cn(s.current ? 'text-fg' : 'text-fg-2')}>{s.long}</td>
                      <td className="r text-fg-2">{compact(s.b.calls)}</td>
                      <td className="r text-fg">{usd(paid, { precise: paid > 0 && paid < 10 })}</td>
                      <td className="r text-fg-2">{usd(plan, { precise: plan > 0 && plan < 10 })}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="pt-4">
          <CostColumns data={data} label={`${title}, ${metric === 'value' ? usd(worth(u.totals)) : compact(u.totals.calls)} in total`} dim={dim} format={fmt} axis={metric === 'value' ? undefined : (n) => compact(n)} labelAt={range === 'today' ? (i) => i % 3 === 0 : data.length <= 8 ? () => true : undefined} />
          {metric === 'value' && (
            <p className="m-0 mt-1 flex gap-4 text-[12px] text-fg-3">
              <span className="inline-flex items-center gap-1.5">
                <i aria-hidden className="inline-block size-2 rounded-[1px] bg-meter-on" />
                Paid
              </span>
              <span className="inline-flex items-center gap-1.5">
                <i aria-hidden className="inline-block size-2 rounded-[1px] bg-meter-off" />
                Plan, at API prices
              </span>
            </p>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Breakdown (one table with a switch)
// ---------------------------------------------------------------------------

function mergePurposes(rows: UsageBucketDto[]): UsageBucketDto[] {
  const merged = new Map<string, UsageBucketDto>();
  for (const b of rows) {
    const k = b.key === 'debate' ? 'jury' : b.key || 'turn';
    const cur = merged.get(k);
    merged.set(k, cur ? { ...add(cur, b), key: k, ...(cur.estimatedUsd || b.estimatedUsd ? { estimatedUsd: (cur.estimatedUsd ?? 0) + (b.estimatedUsd ?? 0) } : {}) } : { ...b, key: k });
  }
  return [...merged.values()];
}

function Breakdown({ u, by, onBy }: { u: UsageSummary; by: By; onBy: (b: By) => void }) {
  const wide = useIsWide();
  const mobile = useIsMobile();
  const now = useNow(60_000);
  const { status } = useAccounts();
  const devices = useHub((s) => s.devices);
  const source: Record<By, UsageBucketDto[]> = { model: u.byModel, account: u.byAccount ?? [], source: u.bySource, purpose: mergePurposes(u.byPurpose), device: u.byDevice ?? [] };
  const total = worth(u.totals) || 1;
  const list = topRows(source[by].filter((r) => r.calls > 0 || r.costUsd > 0).sort((a, b) => worth(b) - worth(a) || b.calls - a.calls));
  const nextIds = new Set((status?.now ?? []).map((n) => n.account).filter(Boolean));

  const name = (r: UsageBucketDto & { other?: number }): ReactNode => {
    if (r.other) return <span className="text-fg-2">Other ({r.other})</span>;
    const k = r.key;
    if (by === 'model') return <ModelName model={k} as="model" tone="brand" size={14} />;
    if (by === 'source') return ['claude-code', 'codex', 'gemini-cli', 'opencode'].includes(k) ? <HarnessName harness={k} size={14} /> : (SOURCES[k]?.name ?? capital(k));
    if (by === 'purpose') return k === 'jury' && u.byPurpose.some((b) => b.key === 'debate') ? 'Juries and debates' : (PURPOSES[k] ?? capital(k));
    if (by === 'device') return k ? (devices[k]?.name ?? k) : <span className="text-fg-3">Unknown device</span>;
    if (!k) return <span className="text-fg-3">No account</span>;
    const a = status?.accounts.find((x) => x.id === k);
    if (!a) return k;
    const st = accountStateWord(a, nextIds.has(a.id), now);
    const sub = a.kind === 'api' ? (a.budget ? `budget ${usd(a.budget.spentUsd)} of ${usd(a.budget.usd)}` : 'API key') : `${a.vendorName}${a.plan ? ` ${a.plan}` : ''}`;
    return (
      <span className="block min-w-0">
        <span className="block truncate font-medium text-fg">{a.label}</span>
        <span className="block truncate text-[12px] font-normal text-fg-3">
          {sub} · <span className={cn(st.tone === 'fault' ? 'text-fault' : st.tone === 'warn' ? 'text-warn' : st.tone === 'signal' ? 'text-signal' : '')}>{st.word}</span>
        </span>
      </span>
    );
  };

  const cols: Column<UsageBucketDto & { other?: number }>[] = [
    { key: 'name', header: capital(by), title: true, render: name },
    {
      key: 'share',
      header: 'Share',
      className: 'r',
      width: 120,
      phoneHide: true,
      render: (r) => (
        <span className="inline-flex items-center justify-end gap-2.5 align-middle">
          <span className="block w-14">
            <Meter value={(worth(r) / total) * 100} label={`${r.key || 'none'}, ${Math.round((worth(r) / total) * 100)} percent of value`} />
          </span>
          <span className="num w-9 text-right text-fg-2">{percent(worth(r) / total)}</span>
        </span>
      ),
    },
    { key: 'calls', header: 'Requests', numeric: true, dim: true, width: 92, render: (r) => (mobile ? `${compact(r.calls)} requests` : compact(r.calls)) },
    ...(wide
      ? ([
          { key: 'in', header: 'Tokens in', numeric: true, dim: true, width: 92, render: (r) => compact(tokensIn(r)) },
          { key: 'out', header: 'Tokens out', numeric: true, dim: true, width: 92, render: (r) => compact(r.outputTokens) },
          { key: 'cache', header: 'Cache', numeric: true, dim: true, width: 72, render: (r) => percent(cacheRate(r)) },
        ] as Column<UsageBucketDto & { other?: number }>[])
      : []),
    {
      key: 'worth',
      header: 'Value',
      numeric: true,
      dim: true,
      width: 96,
      render: (r) => (
        <span title={(r.estimatedUsd ?? 0) > 0 ? "Partly priced from today's list prices" : undefined}>
          {usd(worth(r))}
          {(r.estimatedUsd ?? 0) >= 0.005 && <span className="text-fg-3"> est.</span>}
        </span>
      ),
    },
    { key: 'cost', header: 'Billed', numeric: true, width: 84, render: (r) => <span className="text-fg">{usd(r.costUsd)}</span> },
  ];

  return (
    <section aria-labelledby="usage-breakdown">
      <SectionHeading id="usage-breakdown" as="h3" count={list.length}>
        Breakdown
      </SectionHeading>
      <div className="-mx-1 mt-3 overflow-x-auto px-1 pb-1">
        <Segmented
          label="Break down by"
          size={mobile ? 'md' : 'sm'}
          value={by}
          onChange={onBy}
          options={BYS.map((x) => ({ value: x, label: capital(x) }))}
        />
      </div>
      {list.length ? (
        <Table caption={`Usage by ${by}`} columns={cols} rows={list} rowKey={(r) => r.key || '\u0000none'} />
      ) : (
        <p className="m-0 py-3 text-[13px] text-fg-3">{by === 'device' && !u.byDevice ? 'This hub does not report devices yet.' : 'Nothing to break down in this range.'}</p>
      )}
      {by === 'source' && list.length > 0 && (
        <p className="m-0 mt-2 text-[12px] text-fg-3 phone:text-[13px]">
          {list
            .filter((r) => SOURCES[r.key])
            .map((r) => `${SOURCES[r.key].name}: ${SOURCES[r.key].help}`)
            .join('. ')}
          .
        </p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------

function Activity({ from, to }: { from: number; to: number }) {
  const [, navigate] = useLocation();
  return (
    <div className="space-y-9">
      <AutoSwitches from={from} to={to} onOpen={(id) => navigate(`/s/${id}`)} />
      <Recent onOpen={(id) => navigate(`/s/${id}`)} />
    </div>
  );
}

function Recent({ onOpen }: { onOpen: (sessionId: string) => void }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const { status: accounts } = useAccounts();
  const devices = useHub((s) => s.devices);
  const mobile = useIsMobile();
  const recent = useLoad(() => (open ? api().usageRecent(100) : Promise.resolve(undefined)), [open]);
  const list = recent.data ?? [];
  const shown = all ? list : list.slice(0, 25);
  const cols: Column<UsageRecord>[] = [
    { key: 'time', header: 'Time', dim: true, render: (r) => <span className="num">{hhmm(r.ts)}</span> },
    { key: 'model', header: 'Model', title: true, render: (r) => <ModelName model={r.model} as="model" size={14} /> },
    { key: 'source', header: 'Source', dim: true, phoneHide: true, render: (r) => SOURCES[r.source]?.name ?? capital(r.source) },
    { key: 'account', header: 'Account', dim: true, phoneHide: true, render: (r) => (r.account ? (accounts?.accounts.find((a) => a.id === r.account)?.label ?? r.account) : '') },
    { key: 'device', header: 'Device', dim: true, phoneHide: true, render: (r) => (r.device ? (devices[r.device]?.name ?? r.device) : '') },
    { key: 'latency', header: 'Latency', numeric: true, dim: true, phoneHide: true, render: (r) => duration(r.latencyMs) },
    { key: 'worth', header: 'Value', numeric: true, dim: true, phoneHide: true, render: (r) => `${usd(worth(r), { precise: true })}${r.apiValueEstimated ? ' est.' : ''}` },
    { key: 'cost', header: 'Billed', numeric: true, render: (r) => <span className="text-fg">{usd(r.costUsd, { precise: true })}</span> },
  ];
  return (
    <section aria-labelledby="usage-recent">
      <SectionHeading id="usage-recent" count={open && list.length ? list.length : undefined} right={<TextAction label={open ? 'Hide' : 'Show recent requests'} onClick={() => setOpen((o) => !o)} />}>
        Recent requests
      </SectionHeading>
      {open && (
        <div className="anim-fade">
          {recent.error ? (
            <Notice tone="fault" action={{ label: 'Retry', onClick: recent.reload }}>{`Couldn't load requests. ${recent.error}`}</Notice>
          ) : (
            <Table caption="Recent requests" columns={mobile ? cols.filter((c) => c.key !== 'source') : cols} rows={shown} rowKey={(r) => r.id} onRowClick={(r) => r.sessionId && onOpen(r.sessionId)} />
          )}
          {!all && list.length > shown.length && (
            <div className="border-t border-rule pt-2.5">
              <TextAction label={`Show ${list.length}`} onClick={() => setAll(true)} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** One automatic switch the hub recorded (session meta autoSwitches, session/limit-tree.ts recordAutoSwitch). */
interface AutoSwitchRow {
  at: number;
  from: string;
  to: string;
  estimateUsd?: number;
  paid?: boolean;
  harness?: boolean;
  sessionId: string;
}

/** The last five automatic switches in the range: where a limit, a refusal or a dead model moved a task. Not drawn when there are none. */
function AutoSwitches({ from, to, onOpen }: { from: number; to: number; onOpen: (id: string) => void }) {
  const sessions = useHub((s) => s.sessions);
  const rows = useMemo(
    () =>
      Object.values(sessions)
        .flatMap((s) => ((s.meta?.autoSwitches as AutoSwitchRow[] | undefined) ?? []).map((x) => ({ ...x, sessionId: s.id })))
        .filter((x) => x.at >= from && x.at <= to)
        .sort((a, b) => b.at - a.at)
        .slice(0, 5),
    [sessions, from, to],
  );
  if (!rows.length) return null;
  return (
    <Section title="Automatic switches" count={rows.length} rows={false} className="min-w-0">
      <ul className="m-0 list-none space-y-1.5 p-0 pt-2">
        {rows.map((r, i) => (
          <li key={i} className="flex min-w-0 items-baseline justify-between gap-3 text-[13px]">
            <button type="button" className="link min-w-0 truncate text-left" onClick={() => onOpen(r.sessionId)}>
              {r.harness || harnessId(r.to) ? `${modelName(r.to)} (external harness)` : modelName(r.to)} ← {modelName(r.from) || r.from}
            </button>
            <span className="shrink-0 text-fg-3">
              {r.estimateUsd !== undefined ? `about ${usd(r.estimateUsd)}${r.paid ? ', paid' : ''}` : r.paid ? 'paid' : ''} · {ago(r.at, Date.now())}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export { HOUR };
