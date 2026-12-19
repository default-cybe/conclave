/**
 * The Next look's right panel (r7 DESIGN.md 4.1): one column with tabs
 * Artifact (only while one is open; opening one selects it), Details,
 * Files and Findings (only when a run of this session has findings).
 * ContextPanel.tsx renders it under Next and passes its Details and Files;
 * the pages dock it wider while the artifact tab shows (useArtifactDock).
 */
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { WorkflowRunDetail } from '@conclave/core/client';
import type { Session } from '@conclave/core/types';
import { api } from '@/lib/api';
import { useLoad } from '@/lib/hooks';
import { cn } from '@/lib/text';
import { useUi } from '@/store/ui';
import { IconButton } from '@/components/ui/Button';
import { Slot, useNext } from '@/lib/next';
import { shownPack, useSlot, useThemeStore } from '@/lib/next/theme';
import { CustomPanel } from '@/lib/next/theme/CustomPanel';
import { closePreview, useChatUi, usePreviewHost } from '@/features/conversation/state';
import { useSessionRuns } from '@/features/workflows/data';
import { isLive } from '@/features/workflows/words';
import { Findings } from '@/features/workflows/Findings';
import { ArtifactIcon, ArtifactView, artifactTitle } from './ArtifactView';

import { PanelSurfaces, usePanelControls } from '../surface/shell/SurfaceHost';

type Tab = 'artifact' | 'details' | 'files' | 'findings' | 'controls';

/** Width share of the window while an artifact shows: 340 px up to 72% (DESIGN 4.1). */
const MIN_W = 340;
const MAX_SHARE = 0.72;

const subscribeResize = (fn: () => void) => {
  window.addEventListener('resize', fn);
  return () => window.removeEventListener('resize', fn);
};
const windowW = () => window.innerWidth;

/**
 * How a page docks the panel. on: the Next look on a wide screen, where the
 * panel hosts artifacts (no preview sheet or column). open: an artifact is
 * open, so the panel shows even when Details is closed. width: px, wider
 * while the artifact tab shows.
 */
export function useArtifactDock(wide: boolean, base: number): { on: boolean; open: boolean; width: number } {
  const on = useNext() && wide;
  const open = useChatUi((s) => !!s.preview) && on;
  const art = useUi((s) => s.panelTab === 'artifact') && open;
  const share = useUi((s) => s.nxPanelW);
  const w = useSyncExternalStore(subscribeResize, windowW, () => 1440);
  usePreviewHost(on);
  return { on, open, width: art ? Math.round(Math.min(w * MAX_SHARE, Math.max(MIN_W, w * share))) : base };
}

/** A run's findings, for the Findings tab: the session's last few finished runs, asked once each. */
function useSessionFindings(sessionId: string): WorkflowRunDetail[] {
  const runs = useSessionRuns(sessionId);
  const ids = runs.filter((r) => !r.parentRunId && !isLive(r.status)).slice(0, 4).map((r) => r.id);
  const load = useLoad(() => Promise.all(ids.map((id) => api().workflowRun(id).catch(() => undefined))), [ids.join(',')]);
  return (load.data ?? []).filter((d): d is WorkflowRunDetail => !!d && d.findings.length > 0);
}

export function RightPanel({ session, details, files, onClose }: { session: Session; details: ReactNode; files: ReactNode; onClose?: () => void }) {
  const doc = useChatUi((s) => s.preview);
  const raw = useUi((s) => s.panelTab);
  const finds = useSessionFindings(session.id);
  const [patch, setPatch] = useState<Record<string, WorkflowRunDetail['findings'][number]>>({});
  // theme pack: the tab order from rightpanel.tabs; a pack panel is a tab panel:<id> (kept here, not in the ui store)
  const pack = useThemeStore(shownPack);
  const order = useSlot('rightpanel.tabs', { surface: 'panel', phone: false, sessionId: session.id });
  const panels = (pack?.panels ?? []).filter((p) => p.place === 'rightpanel');
  const ids = pack?.slots?.['rightpanel.tabs'] ? order : [...order, ...panels.map((p) => `panel:${p.id}`)];
  const [own, setOwn] = useState<string>();
  const ownPanel = own ? panels.find((p) => `panel:${p.id}` === own && ids.includes(own)) : undefined;
  const controls = usePanelControls();
  const tab: Tab = (raw === 'artifact' && !doc) || (raw === 'controls' && !controls) ? 'details' : raw;
  useEffect(() => { if (raw === 'controls') setOwn(undefined); }, [raw]);
  const setTab = (t: Tab) => {
    setOwn(undefined);
    useUi.getState().set({ panelTab: t });
  };
  const open = finds.reduce((n, d) => n + d.findings.filter((f) => !(patch[f.id] ?? f).verdict).length, 0);

  // Esc closes the artifact, unless a menu or dialog is above it
  useEffect(() => {
    if (tab !== 'artifact') return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role=dialog][aria-modal=true], [role=menu]')) return;
      e.preventDefault();
      closePreview();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab]);

  const builtIn: Record<Tab, { id: Tab; label: ReactNode; count?: number } | null> = {
    artifact: doc ? { id: 'artifact', label: <><ArtifactIcon lang={doc.lang} className="size-3.5 shrink-0" /><span className="truncate">{artifactTitle(doc)}</span></> } : null,
    controls: controls ? { id: 'controls', label: 'Controls' } : null,
    details: { id: 'details', label: 'Details' },
    files: { id: 'files', label: 'Files' },
    findings: finds.length ? { id: 'findings', label: 'Findings', count: open } : null,
  };
  // a pack list without details still gets it: placeAll puts the essential back
  const tabs = (controls ? ['controls', ...ids] : ids).flatMap((id) => {
    if (id in builtIn) return builtIn[id as Tab] ? [{ ...builtIn[id as Tab]!, key: id }] : [];
    const p = panels.find((x) => `panel:${x.id}` === id);
    return p ? [{ id: 'details' as Tab, label: p.title, key: id }] : [];
  });

  return (
    <aside className="nx-rp" aria-label="Session details" data-tab={tab}>
      {tab === 'artifact' && <Grip />}
      <div className="nx-rp-tabs" role="tablist" aria-label="Panel">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={ownPanel ? t.key === own : tab === t.key}
            onClick={() => (t.key.startsWith('panel:') ? setOwn(t.key) : setTab(t.id))}
            className={cn('nx-rp-tab', t.id === 'artifact' && 'is-art')}
          >
            {t.label}
            {!!t.count && <span className="nx-rp-count num">{t.count}</span>}
          </button>
        ))}
        <span className="flex-1" />
        {onClose && (
          <IconButton label="Close details" onClick={onClose}>
            <X />
          </IconButton>
        )}
      </div>
      {ownPanel ? (
        <div role="tabpanel" className="min-h-0 flex-1">
          <CustomPanel panel={ownPanel} pack={pack!.id} session={session} />
        </div>
      ) : tab === 'controls' ? (
        <div role="tabpanel" className="nx-rp-body"><PanelSurfaces /></div>
      ) : tab === 'artifact' && doc ? (
        <div className="min-h-0 flex-1">
          <ArtifactView doc={doc} onClose={closePreview} />
        </div>
      ) : (
        <div role="tabpanel" className="nx-rp-body">
          {tab === 'details' && <Slot name="rightpanel.details.top" session={session} />}
          {tab === 'files' ? files : tab === 'findings' ? finds.map((d) => <Findings key={d.run.id} runId={d.run.id} findings={d.findings.map((f) => patch[f.id] ?? f)} refutedRate={d.refutedRate} onChange={(f) => setPatch((p) => ({ ...p, [f.id]: f }))} />) : details}
        </div>
      )}
    </aside>
  );
}

/** The resize grip at the panel's left edge: drag, or arrow keys by 4%. */
function Grip() {
  const share = useUi((s) => s.nxPanelW);
  const drag = useRef(false);
  const set = (v: number) => useUi.getState().set({ nxPanelW: Math.min(MAX_SHARE, Math.max(0.28, Math.round(v * 100) / 100)) });
  const move = (e: PointerEvent) => drag.current && set((window.innerWidth - e.clientX) / window.innerWidth);
  const key = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowLeft' ? 0.04 : e.key === 'ArrowRight' ? -0.04 : 0;
    if (!d) return;
    e.preventDefault();
    set(share + d);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Panel width"
      aria-valuenow={Math.round(share * 100)}
      aria-valuemin={28}
      aria-valuemax={72}
      tabIndex={0}
      className="nx-rp-grip"
      onPointerDown={(e) => {
        drag.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={() => (drag.current = false)}
      onPointerCancel={() => (drag.current = false)}
      onKeyDown={key}
    >
      <span aria-hidden />
    </div>
  );
}
