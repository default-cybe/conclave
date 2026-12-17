/**
 * Home's calm header (r8 DESIGN.md §1.1 H1-H5): the greeting at 20px on the
 * left, then "5 devices" (one disclosure, waiting devices first) and Home ⋯
 * (Pick up, Customize Home, Show the lake) on the right. No hero, no live
 * line: the requests section carries the count once.
 */
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { ChevronDown, Ellipsis } from 'lucide-react';
import { useHub } from '@/store/store';
import { useNow } from '@/lib/hooks';
import { hrefOf } from '@/lib/recents';
import { Menu, Popover, type MenuItem } from '@/components/ui/Overlay';
import { useOwnerName } from '@/features/conversation/Greeting';
import { openNew } from '@/features/home/ModeSwitch';
import type { StartMode } from '@/features/home/start';
import { useDeviceStates } from './Hero';
import { heroGreeting, type DeviceState } from './liveLine';
import { PickUp } from './PickUp';
import { useLake } from './lake';
import { HOME_EVENT } from './home.actions';
import { actionOf, SlotActions, useOverflow, useSlot, type SlotCtx } from '@/lib/next/theme';

export { useLake } from './lake';

/** One device row's state in words: what waits, what runs, or offline. */
export function deviceWords(d: Pick<DeviceState, 'needs' | 'running' | 'online'>): string {
  const parts: string[] = [];
  if (d.needs) parts.push(d.needs === 1 ? '1 request' : `${d.needs} requests`);
  if (d.running) parts.push(`${d.running} running`);
  if (!d.online) parts.push('Offline');
  return parts.join(' · ') || 'Idle';
}

function Devices({ states }: { states: DeviceState[] }) {
  const [, navigate] = useLocation();
  const sessions = useHub((s) => s.sessions);
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const go = (d: DeviceState) => {
    setOpen(false);
    const ask = d.askSession && sessions[d.askSession];
    if (d.needs && ask) return navigate(hrefOf(ask));
    if (d.needs) return navigate('/approvals');
    if (!d.online) return navigate('/devices');
    if (d.running) return navigate(`/dashboard?device=${encodeURIComponent(d.id)}`);
    openNew('code', navigate, { device: d.id });
  };
  return (
    <>
      <button ref={ref} type="button" className="nxh-hbtn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="nx-num">{states.length}</span> {states.length === 1 ? 'device' : 'devices'}
        <ChevronDown className="size-4" strokeWidth={1.75} aria-hidden />
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} placement="bottom-end" width={300} label="Your devices" sheetTitle="Your devices">
        <ul className="nxh-devs">
          {states.map((d) => (
            <li key={d.id}>
              <button type="button" onClick={() => go(d)} className="nxh-dev">
                <span className="nxh-dev-name">{d.name}</span>
                <span className="nxh-dev-state" data-need={d.needs ? '' : undefined}>
                  {deviceWords(d)}
                </span>
              </button>
            </li>
          ))}
          <li>
            <button type="button" onClick={() => (setOpen(false), navigate('/dashboard'))} className="nxh-dev nxh-dev-all">
              All agents
            </button>
          </li>
        </ul>
      </Popover>
    </>
  );
}

export function HomeHeader({ mode, phone }: { mode: StartMode; phone?: boolean }) {
  const name = useOwnerName();
  const now = useNow(60_000);
  const lake = useLake();
  const { states } = useDeviceStates();
  const pickRef = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState(false);
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<{ id: string }>).detail.id === 'pickup.open' && setPick(true);
    window.addEventListener(HOME_EVENT, on);
    return () => window.removeEventListener(HOME_EVENT, on);
  }, []);
  // r8 4.6: the header's parts and the Home ⋯ menu come from the theme pack (home.header, home.more)
  const ctx: SlotCtx = { surface: 'home', phone: !!phone };
  const head = useSlot('home.header', ctx);
  const more = [...useSlot('home.more', ctx), ...useOverflow('home.more', ctx).filter((a) => a.home === 'home.more').map((a) => a.id)];
  const items: MenuItem[] = more.flatMap((id) => {
    const a = actionOf(id);
    if (!a) return [];
    return [id === 'lake.toggle' ? { label: a.label, checked: lake, keep: true, onSelect: () => a.run(ctx) } : { label: a.label, onSelect: () => a.run(ctx) }];
  });
  const right = head.filter((id) => id !== 'greeting');
  return (
    <header className="nxh-header">
      {head.includes('greeting') ? <h1 className="nxh-hello">{heroGreeting(new Date(now).getHours(), name)}</h1> : <span />}
      <div ref={pickRef} className="nxh-hright">
        {right.map((id) => (id === 'devices' ? states.length > 0 && <Devices key={id} states={states} /> : <SlotActions key={id} slot="home.header" ctx={ctx} as="bar" ids={[id]} itemClass="nxh-hbtn nxh-icon" />))}
        <Menu
          label="Home"
          width={240}
          items={items}
          trigger={({ ref, props }) => (
            <button ref={ref} type="button" aria-label="Home options" title="Home options" {...props} className="nxh-hbtn nxh-icon">
              <Ellipsis className="size-4" strokeWidth={2} aria-hidden />
            </button>
          )}
        />
        <Popover anchor={pickRef} open={pick} onClose={() => setPick(false)} placement="bottom-end" width={380} label="Pick up where you left off" sheetTitle="Pick up where you left off">
          <div className="p-2">
            <PickUp mode={mode} />
          </div>
        </Popover>
      </div>
    </header>
  );
}
