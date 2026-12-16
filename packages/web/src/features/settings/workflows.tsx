/**
 * Settings > Advanced > Workflows and subagents (#419): Speed (adaptive
 * limits and the live routes), When a model is busy (cross-family overflow),
 * Hub load, and the runaway guards (config workflows.*, core config/schema.ts
 * WORKFLOW_LIMITS). The hub refuses a value out of range, so this checks
 * only to keep Save off.
 */
import { useCallback, useEffect, useState } from 'react';
import { WORKFLOW_LIMITS } from '@conclave/core/config/schema';
import type { RouteDto, WorkflowRoutesDto } from '@conclave/core/client';
import { api } from '@/lib/api';
import { onHubEvent, useHub } from '@/store/store';
import { useIsMobile } from '@/lib/hooks';
import { ChevronDown, ChevronUp, GripVertical } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { cn } from '@/lib/text';
import { Checkbox, Input, OnOff } from '@/components/ui/Field';
import { Table, type Column } from '@/components/ui/Table';
import { errText, Group, NumberSetting, save, SettingRow } from './parts';
import { toast } from '@/store/store';
import { Link } from 'wouter';

type LimitKey = keyof typeof WORKFLOW_LIMITS;

const ROWS: Array<{ key: LimitKey; label: string; help: string }> = [
  { key: 'concurrency', label: 'At once in one run', help: 'Live agents one workflow run keeps going. Blank: no cap, the routes decide. Applies to running runs at once.' },
  { key: 'perProvider', label: 'Most requests per plan or key', help: 'Model requests in flight on one plan or key. A route never learns past this times its ready plans.' },
  { key: 'hubMax', label: 'Most live agents on this hub', help: 'Workflow agents alive at the same time on the whole hub, waiting or working. Applies at once.' },
  { key: 'maxAgents', label: 'Most agents one run can start', help: 'When a run reaches it, its next agent call fails.' },
];

/** Model families overflow may use, in the default order. */
export const FAMILIES: Array<{ id: string; name: string }> = [
  { id: 'anthropic', name: 'Claude' },
  { id: 'openai', name: 'GPT' },
  { id: 'gemini', name: 'Gemini' },
  { id: 'zai', name: 'GLM' },
  { id: 'deepseek', name: 'DeepSeek' },
  { id: 'moonshot', name: 'Kimi' },
  { id: 'qwen', name: 'Qwen' },
  { id: 'minimax', name: 'MiniMax' },
];

const secs = (ms: number) => (ms < 1000 ? `${ms} ms` : `${Math.round(ms / 1000)} s`);
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** "backing off 40 s", "cooling until 14:20", or the state word. */
export function routeState(r: RouteDto, now = Date.now()): string {
  if (r.state === 'backing_off') return `backing off ${Math.max(1, Math.ceil(((r.until ?? now) - now) / 1000))} s`;
  if (r.state === 'cooling') return r.until ? `cooling until ${clock(r.until)}` : 'cooling';
  return r.state;
}

/** GET /api/workflows/routes, read again on each routes.updated event (the hub sends at most one a second). */
export function useRoutes(): { data?: WorkflowRoutesDto; error?: string; reload: () => void } {
  const [data, setData] = useState<WorkflowRoutesDto>();
  const [error, setError] = useState<string>();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    api()
      .workflowRoutes()
      .then((d) => alive && (setData(d), setError(undefined)))
      .catch((e) => alive && setError(errText(e)));
    return () => {
      alive = false;
    };
  }, [tick]);
  useEffect(() => onHubEvent((e) => e.type === 'routes.updated' && setTick((t) => t + 1)), []);
  return { data, error, reload: useCallback(() => setTick((t) => t + 1), []) };
}

/** Ultra's threshold (workflows.autoApproveTokens): its own group, it is not a cap on agents at once. */
const ULTRA_ROW: { key: LimitKey; label: string; help: string } = { key: 'autoApproveTokens', label: 'Start Ultra runs without asking under', help: 'In Ultra, a run estimated under this many tokens starts at once; a bigger one asks first.' };

/** A cap with no default (workflows.concurrency): blank means no cap. */
function defaultOf(key: LimitKey): number | undefined {
  return (WORKFLOW_LIMITS[key] as { default?: number }).default;
}

/** The number typed, when it is a whole number from 1 to the key's max; null for blank on a cap with no default; undefined otherwise. */
export function limitValue(key: LimitKey, raw: string): number | null | undefined {
  const t = raw.trim();
  if (!t && defaultOf(key) === undefined) return null;
  if (!/^\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n >= 1 && n <= WORKFLOW_LIMITS[key].max ? n : undefined;
}

/** Save one cap; null resets it to the default. */
export function saveLimit(key: LimitKey, value: number | null): Promise<boolean> {
  return save({ workflows: { [key]: value } });
}

export function WorkflowsSection() {
  const wf = (useHub((s) => s.config?.workflows) ?? {}) as Partial<Record<LimitKey, number | null>> & { adaptive?: boolean };
  const overflow = useHub((s) => (s.config?.models as { overflow?: OverflowCfg } | undefined)?.overflow) ?? {};
  const routes = useRoutes();
  return (
    <div className="space-y-9">
      <MigrationBanner data={routes.data} reload={routes.reload} />
      <SpeedGroup adaptive={wf.adaptive !== false} data={routes.data} error={routes.error} reload={routes.reload} />
      <BusyGroup cfg={overflow} off={wf.adaptive === false} />
      <HubLoadGroup data={routes.data} />
      <WorkflowsBody values={wf} />
      <Group title="Ultra">
        <LimitRow key={`${ULTRA_ROW.key}:${wf[ULTRA_ROW.key] ?? 'default'}`} row={ULTRA_ROW} saved={wf[ULTRA_ROW.key] ?? undefined} />
      </Group>
      {/* limits.maxSteps and limits.subagentMaxSteps (core session/runner.ts): "Stopped after N steps." */}
      <Group title="Model calls per turn" help="A turn that reaches its number wraps up with a final reply and no more tools. An agent's own maxSteps wins over both.">
        <NumberSetting path="limits.maxSteps" label="In a chat or session" unit="calls" help="Model calls in one of your turns." />
        <NumberSetting path="limits.subagentMaxSteps" label="In a subagent" unit="calls" help="Model calls in one subagent's turn." />
      </Group>
      {/* server.uploadMaxMb: here, not in This computer, which only the desktop app shows */}
      <Group title="This hub">
        <NumberSetting path="server.uploadMaxMb" label="Largest upload" unit="MB" help="One file you attach. Over about 127 MB takes effect after the hub restarts." />
      </Group>
    </div>
  );
}

/** Runaway guards: collapsed until opened, or open when one is set. */
export function WorkflowsBody({ values, open: openAt }: { values: Partial<Record<LimitKey, number | null>>; open?: boolean }) {
  const set = ROWS.some((r) => values[r.key] !== undefined && values[r.key] !== null);
  const [open, setOpen] = useState(openAt ?? set);
  return (
    <Group
      title="Runaway guards"
      right={
        <Button variant="quiet" size="sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? 'Hide' : 'Show'}
        </Button>
      }
      help="Hard ceilings for a run that goes wrong. Speed comes from the routes above; these only stop runaways. Extra calls wait in a queue and still finish. A Task subagent started from a chat is not held by these caps."
    >
      {open &&
        ROWS.map((r) => (
          // keyed on the saved value: a config that loads late or changes elsewhere replaces what the field shows
          <LimitRow key={`${r.key}:${values[r.key] ?? 'default'}`} row={r} saved={values[r.key] ?? undefined} />
        ))}
    </Group>
  );
}

interface OverflowCfg {
  mode?: 'tier' | 'off';
  metered?: boolean;
  waitSec?: number;
  order?: string[];
  exclude?: string[];
}

function SpeedGroup({ adaptive, data, error, reload }: { adaptive: boolean; data?: WorkflowRoutesDto; error?: string; reload: () => void }) {
  const mobile = useIsMobile();
  const [busy, setBusy] = useState<string>();
  const reset = async (key: string) => {
    setBusy(key);
    try {
      await api().resetWorkflowRoute(key);
      reload();
    } catch (e) {
      toast({ title: `Could not reset. ${errText(e)}`, level: 'error' });
    }
    setBusy(undefined);
  };
  const cols: Column<RouteDto>[] = [
    { key: 'label', header: 'Route', title: true },
    { key: 'limit', header: 'Limit', numeric: true, render: (r) => `${r.limit} / ${r.ceiling}` },
    { key: 'inFlight', header: 'In flight', numeric: true },
    { key: 'queued', header: 'Waiting', numeric: true },
    { key: 'p50', header: 'Time p50', numeric: true, phoneHide: true, render: (r) => secs(r.p50Ms) },
    { key: 'state', header: 'State', dim: true, render: (r) => routeState(r) },
    { key: 'hour', header: '429s / overflows, 1 h', numeric: true, phoneHide: true, render: (r) => `${r.rateLimitsHour} / ${r.overflowsHour}` },
    {
      key: 'reset',
      header: '',
      render: (r) => (
        <Button variant="quiet" size={mobile ? 'touch' : 'sm'} disabled={!!busy} busy={busy === r.key ? 'Resetting' : false} onClick={() => void reset(r.key)} aria-label={`Reset ${r.label}`}>
          Reset
        </Button>
      ),
    },
  ];
  return (
    <Group title="Speed" help="Each plan pool or key learns how many requests it takes at once: up while it answers, down on a rate limit. Chats always go first.">
      <SettingRow label="Adaptive limits" help={adaptive ? 'Limits learned per route, with the hub load guard and overflow.' : 'Fixed limits, as in 0.4.116: your old caps, else 8 per run, 6 per provider, 16 on the hub.'}>
        <OnOff checked={adaptive} onChange={(v) => void save({ workflows: { adaptive: v } })} label="Adaptive limits" size={mobile ? 'md' : 'sm'} />
      </SettingRow>
      {adaptive && (
        <div className="py-3">
          {error ? (
            <p className="text-[12px] text-fg-3">Could not read the routes. {error}</p>
          ) : (
            <Table columns={cols} rows={data?.routes ?? []} rowKey={(r) => r.key} caption="Routes" empty={<p className="text-[12px] text-fg-3 phone:text-[13px]">No model requests since the hub started.</p>} />
          )}
        </div>
      )}
    </Group>
  );
}

/** The family ids with one moved from `from` to `to` (a drag or an arrow). */
export function moveFamily(ids: string[], from: number, to: number): string[] {
  const next = ids.slice();
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}

/** Families in the owner's order, then the rest in the default order. */
export function familyOrder(order: string[] | undefined): Array<{ id: string; name: string }> {
  const byId = new Map(FAMILIES.map((f) => [f.id, f]));
  const first = (order ?? []).map((id) => byId.get(id)).filter((f): f is { id: string; name: string } => !!f);
  return [...first, ...FAMILIES.filter((f) => !first.includes(f))];
}

function BusyGroup({ cfg, off }: { cfg: OverflowCfg; off: boolean }) {
  const mobile = useIsMobile();
  const on = cfg.mode !== 'off';
  const list = familyOrder(cfg.order);
  const excluded = new Set(cfg.exclude ?? []);
  // the refusal order's drag rows (settings/refusal.tsx): a grip on a computer, arrows everywhere
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= list.length || from === to) return;
    void save({ models: { overflow: { order: moveFamily(list.map((f) => f.id), from, to) } } });
  };
  const never = (id: string, v: boolean) => void save({ models: { overflow: { exclude: v ? [...excluded, id] : [...excluded].filter((x) => x !== id) } } });
  return (
    <Group title="When a model is busy" help="Never applies to a model you named or to Same model for all work.">
      <SettingRow label="Run tier agents on another family when one is full or out" help={off ? 'Off while adaptive limits are off.' : 'An agent asked for fast, smart or deep starts on the same tier elsewhere, never a lower one, and goes back after the reset.'}>
        <OnOff checked={on && !off} disabled={off} onChange={(v) => void save({ models: { overflow: { mode: v ? 'tier' : 'off' } } })} label="Other families when busy" size={mobile ? 'md' : 'sm'} />
      </SettingRow>
      {on && !off && (
        <>
          <SettingRow label="Family order" help="Tried top first. Drag a row or use the arrows. Never use leaves a family out." stack>
            <ol className="m-0 list-none p-0">
              {list.map((f, i) => (
                <li
                  key={f.id}
                  className={cn('flex items-center gap-3 py-1', dragging === i && 'opacity-50', over === i && dragging !== null && dragging !== i && 'shadow-[inset_0_2px_0_var(--signal)]')}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOver(i);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragging !== null) move(dragging, i);
                    setDragging(null);
                    setOver(null);
                  }}
                >
                  <span className="num w-4 shrink-0 text-right text-[12.5px] text-fg-3" aria-label={`Step ${i + 1}`}>
                    {i + 1}
                  </span>
                  {!mobile && (
                    <span
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = 'move';
                        setDragging(i);
                      }}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                      className="-ml-1 cursor-grab text-fg-4 hover:text-fg-2"
                      aria-hidden
                    >
                      <GripVertical className="size-4" strokeWidth={1.75} />
                    </span>
                  )}
                  <span className={cn('min-w-0 flex-1 text-[13.5px] phone:text-[15px]', excluded.has(f.id) && 'text-fg-3 line-through')}>{f.name}</span>
                  <Checkbox checked={excluded.has(f.id)} onChange={(v) => never(f.id, v)} label="Never use" />
                  <span className="flex shrink-0 items-center gap-0.5">
                    <IconButton label={`Move ${f.name} up`} size={mobile ? 'touch' : 'sm'} disabled={i === 0} onClick={() => move(i, i - 1)}>
                      <ChevronUp />
                    </IconButton>
                    <IconButton label={`Move ${f.name} down`} size={mobile ? 'touch' : 'sm'} disabled={i === list.length - 1} onClick={() => move(i, i + 1)}>
                      <ChevronDown />
                    </IconButton>
                  </span>
                </li>
              ))}
            </ol>
          </SettingRow>
          <SettingRow label="Also use pay-per-token keys" help="Off: only plans take overflow. On: an API key may too, within its spend limits.">
            <OnOff checked={cfg.metered === true} onChange={(v) => void save({ models: { overflow: { metered: v } } })} label="Pay-per-token keys" size={mobile ? 'md' : 'sm'} />
          </SettingRow>
          <NumberSetting path="models.overflow.waitSec" label="Wait before switching" unit="s" help="A home route with a shorter expected wait keeps the agent." zero="switches at once" />
        </>
      )}
    </Group>
  );
}

function HubLoadGroup({ data }: { data?: WorkflowRoutesDto }) {
  const h = data?.host;
  const gb = (b: number) => `${(b / 1024 ** 3).toFixed(1)} GB`;
  return (
    <Group title="Hub load" help="New agents wait while the hub is busy; your own turn never does. Paired computers are never held.">
      {h && (
        <SettingRow label="Now" help={h.admission.busy ? `Busy: ${h.admission.waiting} new agents waiting.` : undefined}>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-[12.5px] tabular-nums phone:text-[14px]">
            <dt className="text-fg-3">Load</dt>
            <dd>
              {h.load1.toFixed(1)} / {h.cores} cores
            </dd>
            <dt className="text-fg-3">Free memory</dt>
            <dd>
              {gb(h.memAvailable)} of {gb(h.memTotal)}
            </dd>
            <dt className="text-fg-3">Commands</dt>
            <dd>
              {h.commands.running} / {h.commands.cap || 'no cap'}
              {h.commands.waiting ? `, ${h.commands.waiting} waiting` : ''}
            </dd>
            {!!h.background?.length && (
              <>
                <dt className="text-fg-3">Left running</dt>
                <dd className="min-w-0">
                  {h.background.map((b) => (
                    <div key={`${b.sessionId}/${b.id}`} className="truncate" title={b.command}>
                      <Link href={`/s/${b.sessionId}`} className="underline decoration-rule-2 underline-offset-[3px] hover:text-fg">
                        {b.command}
                      </Link>{' '}
                      <span className="text-fg-3">{Math.max(1, Math.round((Date.now() - b.startedAt) / 60_000))} min</span>
                    </div>
                  ))}
                </dd>
              </>
            )}
            <dt className="text-fg-3">Live agents</dt>
            <dd>
              {data!.liveAgents} / {data!.hubMax}
            </dd>
          </dl>
        </SettingRow>
      )}
      <NumberSetting path="server.agentCommands" label="Agent commands at once on this hub" help="Commands agents run on the hub itself at the same time; more wait in line. Default cores x 2." zero="turns the line off" />
      <NumberSetting path="server.heavyCommands" label="Test runs and builds at once" help="Whole test suites and builds agents run on the hub itself at the same time; more wait in line." zero="turns the line off" />
    </Group>
  );
}

/** The one-time #419 change (spec 6.2): what it cleared, Undo, or keep. */
function MigrationBanner({ data, reload }: { data?: WorkflowRoutesDto; reload: () => void }) {
  const prev = data?.migration.prev;
  if (!prev) return null;
  const what = [prev.concurrency !== undefined && `${prev.concurrency} agents at once per run`, prev.hubMax !== undefined && `${prev.hubMax} on the hub`].filter(Boolean).join(' and ');
  const now = [prev.concurrency !== undefined && 'no per-run cap', prev.hubMax !== undefined && 'up to 128 live agents'].filter(Boolean).join(' and ');
  const act = async (undo: boolean) => {
    try {
      await (undo ? api().undoLimitsMigration() : api().dismissLimitsMigration());
      reload();
    } catch (e) {
      toast({ title: `Could not save. ${errText(e)}`, level: 'error' });
    }
  };
  return (
    <div role="status" className="rounded-md border border-rule px-4 py-3 text-[13px] phone:text-[14px]">
      <p>
        Limits are adaptive now. Your old caps of {what} were the old maximums, so they were cleared: {now}. Undo puts them back.
      </p>
      <div className="mt-2 flex gap-2">
        <Button variant="quiet" size="sm" onClick={() => void act(true)}>
          Undo
        </Button>
        <Button variant="quiet" size="sm" onClick={() => void act(false)}>
          Keep
        </Button>
      </div>
    </div>
  );
}

function LimitRow({ row, saved }: { row: (typeof ROWS)[number]; saved?: number }) {
  const mobile = useIsMobile();
  const size = mobile ? 'touch' : 'sm';
  const { max } = WORKFLOW_LIMITS[row.key];
  const def = defaultOf(row.key);
  const current = saved ?? def;
  const [text, setText] = useState(current === undefined ? '' : String(current));
  const [busy, setBusy] = useState(false);
  const value = limitValue(row.key, text);
  const dirty = text.trim() !== (current === undefined ? '' : String(current));
  const run = async (v: number | null) => {
    setBusy(true);
    const ok = await saveLimit(row.key, v);
    setBusy(false);
    if (ok) setText(v === null ? (def === undefined ? '' : String(def)) : String(v));
  };
  return (
    <SettingRow label={row.label} help={`${row.help} 1 to ${max.toLocaleString('en-US')}.`} top>
      <div className="flex flex-wrap items-center gap-2 md:justify-end">
        <span className="text-[12px] text-fg-3 phone:text-[13px]">{def === undefined ? 'Blank: no cap' : `Default ${def.toLocaleString('en-US')}`}</span>
        {saved !== undefined && !dirty && (
          <Button variant="quiet" size={size} disabled={busy} onClick={() => void run(null)}>
            Reset
          </Button>
        )}
        <Input mono inputMode="numeric" value={text} placeholder={def === undefined ? 'No cap' : undefined} onChange={(e) => setText(e.target.value)} aria-label={row.label} className="w-[88px]!" size="sm" invalid={value === undefined} />
        {dirty && (
          <Button variant="solid" size={size} disabled={value === undefined} busy={busy ? 'Saving' : false} onClick={() => value !== undefined && void run(value)}>
            Save
          </Button>
        )}
      </div>
    </SettingRow>
  );
}
