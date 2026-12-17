/**
 * Pinned on Home (r8 DESIGN.md §1.1 H9): one pinned item shows, then "All
 * pinned (N)". Home ⋯ > Customize Home opens the whole list with Add, Move
 * and Unpin. A first visit has the Focus boat, as one 48px line that expands
 * to its lake strip. Tiles: the Focus boat (a local timer), Usage this week
 * (the /usage endpoint), a routine (next run and Run now), and Today.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Link } from 'wouter';
import { CalendarClock, CalendarDays, ChartNoAxesColumn, Ellipsis, Plus, Sailboat } from 'lucide-react';
import { api } from '@/lib/api';
import { useLoad, useNow } from '@/lib/hooks';
import { compact } from '@/lib/format';
import { modelName } from '@/lib/models';
import { attempt, useHub } from '@/store/store';
import { Menu, type MenuItem } from '@/components/ui/Overlay';
import { useToday } from '@/features/home/today';
import { nextEventLine } from '@/features/home/proposalWords';
import { sceneSrc } from './scene';
import { useSceneLook } from './Hero';

// shortcut: pins live in localStorage until area F lands NextPrefs.homePins; then read and write it through setNext
const PINS_KEY = 'conclave.next.homePins';
const FOCUS_KEY = 'conclave.next.focus';
const MAX_PINS = 6;
const pinListeners = new Set<() => void>();

function readPins(): string[] {
  try {
    // never pinned anything: Home starts with the Focus boat, not an empty tile (unpinning it saves [])
    const v = JSON.parse(localStorage.getItem(PINS_KEY) ?? '["focus"]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, MAX_PINS) : [];
  } catch {
    return [];
  }
}
let pinCache = readPins();
function writePins(p: string[]) {
  pinCache = p.slice(0, MAX_PINS);
  localStorage.setItem(PINS_KEY, JSON.stringify(pinCache));
  pinListeners.forEach((l) => l());
}
export const usePins = () =>
  useSyncExternalStore(
    (l) => (pinListeners.add(l), () => void pinListeners.delete(l)),
    () => pinCache,
  );

/** Move a pin by one place; out of range leaves the list as it is. */
export function movePin(pins: string[], id: string, by: -1 | 1): string[] {
  const i = pins.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= pins.length) return pins;
  const out = [...pins];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

// ---------------------------------------------------------------------------

function tileMenu(id: string, pins: string[]): MenuItem[] {
  return [
    { label: 'Move up', disabled: pins[0] === id, onSelect: () => writePins(movePin(pins, id, -1)) },
    { label: 'Move down', disabled: pins[pins.length - 1] === id, onSelect: () => writePins(movePin(pins, id, 1)) },
    { separator: true, label: '' },
    { label: 'Unpin', onSelect: () => writePins(pins.filter((p) => p !== id)) },
  ];
}

function TileMenu({ id, name, pins }: { id: string; name: string; pins: string[] }) {
  return (
    <Menu
      label={`${name} actions`}
      width={180}
      items={tileMenu(id, pins)}
      trigger={({ ref, props }) => (
        <button ref={ref} type="button" aria-label={`${name} actions`} {...props} className="nxw-menu">
          <Ellipsis className="size-4" strokeWidth={2} aria-hidden />
        </button>
      )}
    />
  );
}

function Tile({ id, Icon, name, pins, children }: { id: string; Icon: typeof Sailboat; name: string; pins: string[]; children: React.ReactNode }) {
  return (
    <li className="nxw-tile">
      <div className="nxw-head">
        <Icon className="size-4" strokeWidth={1.75} aria-hidden />
        <h3>{name}</h3>
        <TileMenu id={id} name={name} pins={pins} />
      </div>
      {children}
    </li>
  );
}

// ---- Focus boat -------------------------------------------------------------

type Focus = { endsAt?: number; pausedLeft?: number; total: number };
const readFocus = (): Focus => {
  try {
    return { total: 25 * 60_000, ...JSON.parse(localStorage.getItem(FOCUS_KEY) ?? '{}') };
  } catch {
    return { total: 25 * 60_000 };
  }
};

/** "25:00" from milliseconds left. */
export function clockOf(left: number): string {
  const ms = Math.max(0, left);
  return `${String(Math.floor(ms / 60_000)).padStart(2, '0')}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`;
}

function FocusBoat({ pins }: { pins: string[] }) {
  const [wide, setWide] = useState(false);
  const [f, setF] = useState(readFocus);
  const [now, setNow] = useState(Date.now);
  const look = useSceneLook();
  const save = (n: Focus) => (setF(n), localStorage.setItem(FOCUS_KEY, JSON.stringify(n)));
  const running = !!f.endsAt && f.endsAt > now;
  const left = running ? f.endsAt! - now : (f.pausedLeft ?? f.total);
  useEffect(() => {
    if (!f.endsAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [f.endsAt]);
  useEffect(() => {
    if (!f.endsAt || f.endsAt > now) return;
    save({ total: f.total });
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification('Focus done', { body: 'Time for a break.' });
  }, [now, f.endsAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const progress = 1 - left / f.total;
  const nudge = (by: number) => {
    const total = Math.max(5 * 60_000, Math.min(120 * 60_000, f.total + by));
    save(running ? { ...f, total, endsAt: f.endsAt! + by } : { total, pausedLeft: f.pausedLeft === undefined ? undefined : Math.max(60_000, f.pausedLeft + by) });
  };
  return (
    <li className="nxw-line">
      {wide && (
        <div className="nxw-lane">
          <img src={sceneSrc('focus', look)} alt="" />
          <svg viewBox="0 0 70 72" aria-hidden className="nxw-sail" style={{ left: `calc(${Math.max(0, Math.min(1, progress)) * 100}% * 0.86)` }}>
            <path d="M34 6v46" stroke="#17303a" strokeWidth="2.6" />
            <path d="M37 9q20 16 21 38q-11 3-21 1z" fill="#fff6ee" />
            <path d="M31 14q-3 19-19 33q10 3 19 1z" fill="#fff6ee" opacity=".82" />
            <path d="M5 52h60q-4 11-13 13H19Q9 63 5 52z" fill="#17303a" />
          </svg>
        </div>
      )}
      <div className="nxw-focus">
        <button type="button" className="nxw-name" aria-expanded={wide} onClick={() => setWide((w) => !w)}>
          <Sailboat className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
          Focus
        </button>
        <span className="nxw-clock nx-num" role="timer" aria-live="off">
          {clockOf(left)}
        </span>
        <div className="nxw-ctl">
          <button type="button" onClick={() => nudge(-5 * 60_000)} aria-label="5 minutes less">
            −5
          </button>
          <button type="button" onClick={() => nudge(5 * 60_000)} aria-label="5 minutes more">
            +5
          </button>
          <button type="button" className="nxw-go" onClick={() => save(running ? { total: f.total, pausedLeft: left } : { total: f.total, endsAt: Date.now() + left })}>
            {running ? 'Pause' : f.pausedLeft !== undefined ? 'Resume' : 'Start'}
          </button>
          <TileMenu id="focus" name="Focus" pins={pins} />
        </div>
      </div>
    </li>
  );
}

// ---- Usage this week --------------------------------------------------------

function UsageWeek() {
  const version = useHub((s) => Math.floor(s.usageVersion / 3));
  const u = useLoad(() => api().usage({ from: Date.now() - 7 * 86_400_000, to: Date.now(), tzOffset: new Date().getTimezoneOffset() }), [version]);
  if (u.error) return <p className="nxw-dim">Usage is not available.</p>;
  if (!u.data) return <p className="nxw-dim">Loading…</p>;
  const tok = (b: { inputTokens: number; outputTokens: number }) => b.inputTokens + b.outputTokens;
  const models = [...u.data.byModel].sort((a, b) => tok(b) - tok(a)).slice(0, 3);
  const top = Math.max(1, ...models.map(tok));
  return (
    <>
      <p className="nxw-big">
        {compact(tok(u.data.totals))} <span className="nxw-dim">tokens · {u.data.totals.calls} calls</span>
      </p>
      <ul className="nxw-bars">
        {models.map((m) => (
          <li key={m.key}>
            <span className="nxw-bar-name">{modelName(m.key)}</span>
            <span className="nxw-bar">
              <span style={{ width: `${(tok(m) / top) * 100}%` }} />
            </span>
            <span className="nxw-bar-n">{compact(tok(m))}</span>
          </li>
        ))}
      </ul>
      <Link href="/usage" className="nxw-link">
        Usage
      </Link>
    </>
  );
}

// ---- Routine and Today ------------------------------------------------------

function RoutineTile({ id }: { id: string }) {
  const r = useHub((s) => s.routines[id]);
  const now = useNow(60_000);
  const [busy, setBusy] = useState(false);
  if (!r) return <p className="nxw-dim">This routine is gone.</p>;
  const when = r.nextRunAt && r.enabled ? new Date(r.nextRunAt).toLocaleString(undefined, { weekday: r.nextRunAt - now > 86_400_000 ? 'short' : undefined, hour: '2-digit', minute: '2-digit' }) : undefined;
  return (
    <div className="nxw-focus">
      <span className="nxw-dim">{when ? `Next run ${when}` : r.enabled ? 'No run scheduled' : 'Paused'}</span>
      <button
        type="button"
        className="nxw-go"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await attempt(() => api().runRoutine(r.id));
          setBusy(false);
        }}
      >
        {busy ? 'Starting' : 'Run now'}
      </button>
    </div>
  );
}

function TodayTile() {
  const { data } = useToday();
  const now = useNow(60_000);
  const line = data?.events?.length ? nextEventLine(data.events, now, data.timezone) : undefined;
  const proposals = data?.proposals?.length ?? 0;
  return (
    <>
      <p className="nxw-dim">{line ?? (data ? 'Nothing else on the calendar today.' : 'Loading…')}</p>
      {proposals > 0 && <p className="nxw-need">{proposals === 1 ? '1 proposal waits' : `${proposals} proposals wait`}</p>}
      <Link href="/today" className="nxw-link">
        Today
      </Link>
    </>
  );
}

// ---------------------------------------------------------------------------

export function Widgets({ open, onOpen }: { open: boolean; onOpen: (open: boolean) => void }) {
  const pins = usePins();
  const routines = useHub((s) => s.routines);
  const add: MenuItem[] = useMemo(() => {
    const pin = (id: string) => () => writePins([...pinCache.filter((p) => p !== id), id]);
    const list: MenuItem[] = [
      { label: 'Focus boat', disabled: pins.includes('focus'), onSelect: pin('focus') },
      { label: 'Usage this week', disabled: pins.includes('usage'), onSelect: pin('usage') },
      { label: 'Today', disabled: pins.includes('today'), onSelect: pin('today') },
    ];
    const rs = Object.values(routines).filter((r) => r.enabled);
    if (rs.length) list.push({ separator: true, label: '' }, { group: true, label: 'A routine' }, ...rs.slice(0, 8).map((r) => ({ label: r.name, disabled: pins.includes(`routine:${r.id}`), onSelect: pin(`routine:${r.id}`) })));
    return list;
  }, [pins, routines]);
  if (!pins.length && !open) return null;
  const shown = open ? pins : pins.slice(0, 1);
  return (
    <section className="nxh-block" aria-label="Pinned">
      <ul className="nxw-list">
        {shown.map((id) =>
          id === 'focus' ? (
            <FocusBoat key={id} pins={pins} />
          ) : id === 'usage' ? (
            <Tile key={id} id={id} Icon={ChartNoAxesColumn} name="Usage this week" pins={pins}>
              <UsageWeek />
            </Tile>
          ) : id === 'today' ? (
            <Tile key={id} id={id} Icon={CalendarDays} name="Today" pins={pins}>
              <TodayTile />
            </Tile>
          ) : id.startsWith('routine:') ? (
            <Tile key={id} id={id} Icon={CalendarClock} name={routines[id.slice(8)]?.name ?? 'Routine'} pins={pins}>
              <RoutineTile id={id.slice(8)} />
            </Tile>
          ) : null,
        )}
      </ul>
      <div className="nxw-foot">
        {!open && pins.length > 1 && (
          <button type="button" className="nxw-add" onClick={() => onOpen(true)}>
            All pinned (<span className="nx-num">{pins.length}</span>)
          </button>
        )}
        {open && pins.length < MAX_PINS && (
          <Menu
            label="Add to Home"
            width={220}
            placement="bottom-start"
            items={add}
            trigger={({ ref, props }) => (
              <button ref={ref} type="button" {...props} className="nxw-add">
                <Plus className="size-4" strokeWidth={2} aria-hidden />
                Add to Home
              </button>
            )}
          />
        )}
        {open && (
          <button type="button" className="nxw-add" onClick={() => onOpen(false)}>
            Done
          </button>
        )}
      </div>
    </section>
  );
}
