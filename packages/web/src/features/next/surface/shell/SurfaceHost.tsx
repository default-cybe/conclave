import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useStore } from 'zustand';
import type { Session } from '@conclave/core/types';
import { validId } from '@conclave/core/surface/spec';
import { Button } from '@/components/ui/Button';
import { useParticipants } from '@/features/chat/shared';
import { patchChat } from '@/features/conversation/actions';
import { putBack } from '@/features/conversation/state';
import { api } from '@/lib/api';
import { useIsWide } from '@/lib/hooks';
import { useNext } from '@/lib/next/prefs';
import { onHubEvent, useHub } from '@/store/store';
import { useUi } from '@/store/ui';
import { surfaceSession, type SurfaceSession } from './session';
import { SurfaceCard } from './SurfaceCard';

const Host = createContext<{ option?: { on: boolean; toggle(): void }; controls?: SurfaceSession; panel: boolean }>({ panel: false });
export const useAdaptiveOption = () => useContext(Host).option;
export const usePanelControls = () => useContext(Host).panel;
const noop = () => () => {};
const none = () => undefined;

/** Keep the provider mounted even when off: changing a preference must not reset the composer. */
export function SurfaceHost({ session, children }: { session?: Session; children: ReactNode }) {
  const next = useNext();
  const owner = useHub(s => s.me?.role === 'owner' && s.hub?.features?.includes('generative-ui') && !(session && s.sharedChats[session.id]));
  const global = useUi(s => s.next.adaptiveUi);
  const wide = useIsWide();
  const connected = useHub(s => s.conn === 'open');
  const eligible = next && owner && session && (!session.accountId || session.accountId === 'owner') && !session.incognito && !session.archived && !session.parentId && !session.routineId && !session.meta?.friendShare && !session.meta?.workflow && !session.meta?.seat && !session.meta?.harness && !session.meta?.subagent && session.kind !== 'meeting' && !['loop', 'debate', 'jury'].includes(session.mode) && !session.tags?.some(tag => ['workflow', 'cli-run', 'routine'].includes(tag));
  const { rows } = useParticipants(session?.id ?? '', !!eligible && session?.kind === 'chat');
  const allowed = eligible && (session.kind !== 'chat' || (rows && !rows.some(r => r.state === 'active' || r.state === 'invited')));
  const on = (session?.chat?.adaptiveUi ?? global) === true;
  const id = allowed && on ? session.id : undefined;
  const client = id ? api() : undefined;
  const [current, setCurrent] = useState<SurfaceSession>();
  useEffect(() => {
    if (!client || !id) return;
    const controls = surfaceSession(client, id);
    setCurrent(controls);
    const unsubscribe = onHubEvent(e => {
      if (e.type === 'surface.updated' && e.sessionId === id) controls.invalidate();
    });
    return () => { unsubscribe(); controls.dispose(); };
  }, [client, id]);
  const controls = current && current.id === id ? current : undefined;
  useEffect(() => {
    if (!controls) return;
    void controls.refresh().then(() => {
      if (!controls.store.getState().unavailable) void controls.loadTemplates();
    });
  }, [controls, connected]);
  const state = useSyncExternalStore(controls?.store.subscribe ?? noop, controls?.store.getState ?? none, none);
  const option = allowed && !state?.unavailable ? { on, toggle: () => void patchChat(session.id, { chat: { adaptiveUi: !on } }) } : undefined;
  const panel = wide && !!state?.surfaces.some(s => s.spec.placement === 'panel');
  return <Host.Provider value={{ option, controls: option ? controls : undefined, panel }}>{children}</Host.Provider>;
}

export function InlineSurfaces() {
  const { controls, panel } = useContext(Host);
  return controls ? <Transcript key={controls.id} controls={controls} panel={panel} /> : null;
}

function Transcript({ controls, panel }: { controls: SurfaceSession; panel: boolean }) {
  const { offers, accepted, dismissedOffer, offerRevision, surfaces, templates, error, busy } = useStore(controls.store);
  const open = () => {
    const ui = useUi.getState();
    ui.set({ panelTab: 'controls', ...(ui.onChat ? { chatContextOpen: true } : { contextOpen: true }) });
  };
  if (!offers.length && !accepted && !dismissedOffer && !surfaces.length && !templates.length && !error) return null;
  return <div data-surface-transcript>
    {dismissedOffer && <Button variant="quiet" className="max-w-full" disabled={busy} onClick={() => void controls.reopen(dismissedOffer.offerId, offerRevision!)}>
      <span className="truncate">Reopen suggestion: {dismissedOffer.title}</span>
    </Button>}
    {accepted && <section className="my-3 flex flex-wrap items-center gap-2 text-sm">
      <span>Waiting for controls: {accepted.title}</span>
      <Button variant="quiet" disabled={busy} onClick={() => void controls.decide(accepted.offerId, false, offerRevision!)}>Cancel request</Button>
    </section>}
    {offers.map(o => <section key={o.offerId} aria-label="Suggested controls" className="my-3 rounded-[var(--r-2)] border border-rule bg-surface-2 p-4 text-sm break-words">
      <h3 className="font-medium">{o.title}</h3>
      <p className="mt-1 text-fg-2">{o.brief}</p>
      <p className="mt-1 text-fg-3">{o.because}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="solid" disabled={busy} onClick={() => void controls.decide(o.offerId, true, offerRevision!)}>Accept controls</Button>
        <Button variant="quiet" disabled={busy} onClick={() => void controls.decide(o.offerId, false, offerRevision!)}>Dismiss</Button>
      </div>
    </section>)}
    {surfaces.map(s => panel && s.spec.placement === 'panel'
      ? <div key={s.spec.surfaceId} className="my-2"><Button onClick={open} className="max-w-full"><span className="truncate">Open controls: {s.spec.title}</span></Button></div>
      : <SurfaceCard key={s.spec.surfaceId} controls={controls} state={s} />)}
    {error && <p role="alert" className="my-2 text-sm text-fault">{error} <Button onClick={() => void controls.retry()}>Refresh controls</Button></p>}
    {!!templates.length && <details className="my-2 text-sm text-fg-2">
      <summary className="cursor-pointer py-2">Saved controls ({templates.length})</summary>
      <p className="mb-2 text-fg-3">The agent can reuse pinned controls across eligible sessions until you unpin them. Reuse adds a request to your draft.</p>
      {templates.map(t => <div key={t.id} className="flex flex-wrap items-center gap-2 border-t border-rule py-2">
        <span className="min-w-0 flex-1 truncate" title={t.name}>{t.name}</span>
        {t.pinned && !!t.revision && validId(t.id) && <Button onClick={() => putBack(controls.id, `Reuse pinned controls ${t.id} for this task. Ask me for any missing inputs.`, [])}>Reuse</Button>}
        <Button variant="quiet" disabled={busy} onClick={() => { if (t.pinned || window.confirm('Allow the agent to reuse this saved structure across eligible sessions without asking again until you unpin it? This does not authorize actions.')) void controls.changeTemplate(t, { pinned: !t.pinned }); }}>{t.pinned ? 'Unpin' : 'Pin'}</Button>
        <Button variant="quiet-fault" disabled={busy} onClick={() => { if (window.confirm(`Delete saved controls “${t.name}”?`)) void controls.changeTemplate(t); }}>Delete</Button>
      </div>)}
    </details>}
  </div>;
}

export function PanelSurfaces() {
  const { controls } = useContext(Host);
  const state = useSyncExternalStore(controls?.store.subscribe ?? noop, controls?.store.getState ?? none, none);
  return controls && state ? <>
    {state.surfaces.filter(s => s.spec.placement === 'panel').map(s => <SurfaceCard key={`${controls.id}:${s.spec.surfaceId}`} controls={controls} state={s} />)}
    {state.error && <p role="alert" className="text-sm text-fault">{state.error} <Button onClick={() => void controls.retry()}>Refresh controls</Button></p>}
  </> : null;
}
