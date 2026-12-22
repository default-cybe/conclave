/**
 * The Map tab of one hunt's desk (ReviewDesk.tsx): the entry points this
 * session mapped and the findings it recorded, never another session's.
 * Rows come from the hub, so an incognito session has no map.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@conclave/core/types';
import { useHub } from '@/store/store';
import { cn } from '@/lib/text';
import { EmptyState, LoadingRows } from '@/components/ui/EmptyState';
import { EvidenceGraph } from './EvidenceGraph';
import { RowDetail } from './ProjectViews';
import { loadSession, useReviewRows, type FocusWhere, type ReviewRow } from './hubRows';

export function HuntMap({ session, onOpen }: { session: Session; onOpen: (row: ReviewRow, where: FocusWhere) => void }) {
  const load = useReviewRows((s) => s.sessions[session.id]);
  const byId = useReviewRows((s) => s.byId);
  // what the running hunt has posted so far: read again when it posts more
  const posted = useHub((s) => (s.messages[session.id] ?? []).filter((m) => m.kind === 'notice' && (m.meta?.type === 'finding' || m.meta?.type === 'surface')).length);
  const [picked, setPicked] = useState<string>();
  const detailRef = useRef<HTMLElement>(null);
  const rows = useMemo(() => (load?.ids ?? []).map((id) => byId[id]).filter(Boolean), [load?.ids, byId]);
  const chosen = picked ? byId[picked] : undefined;

  useEffect(() => {
    if (session.incognito) return;
    // a hunt posts its findings in one burst: wait for the end of it
    const t = setTimeout(() => void loadSession(session.id, true), load ? 400 : 0);
    return () => clearTimeout(t);
  }, [session.id, session.incognito, posted]); // eslint-disable-line react-hooks/exhaustive-deps

  if (session.incognito) return <Empty>An incognito session is not kept on the hub, so it has no map.</Empty>;
  if (load?.status === 'unavailable') return <Empty>This hub cannot map a hunt yet. Update the hub.</Empty>;
  if (load?.status === 'error')
    return (
      <p role="alert" className="mt-6 text-[13px] text-fault phone:text-[14px]">
        The findings could not be read: {load.error}.{' '}
        <button type="button" className="link" onClick={() => void loadSession(session.id, true)}>
          Try again
        </button>
      </p>
    );
  // a later read keeps the map on screen
  if (!load || (load.status === 'loading' && !rows.length && !load.surface.length)) return <LoadingRows loading rows={4} className="mt-6" />;

  const pick = (r: ReviewRow) => {
    setPicked(r.id);
    requestAnimationFrame(() => {
      const panel = detailRef.current;
      const map = panel?.previousElementSibling;
      if (panel && map && panel.getBoundingClientRect().top >= map.getBoundingClientRect().bottom) panel.scrollIntoView?.({ block: 'start' });
    });
  };
  return (
    <div data-graph-frame className={cn('mt-4 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4', chosen && '@4xl:grid-cols-[minmax(0,1fr)_minmax(280px,30%)]')}>
      <EvidenceGraph rows={rows} surface={load.surface} onSelect={pick} onClear={() => setPicked(undefined)} />
      {chosen && (
        <aside ref={detailRef} aria-label="Selected evidence" className="min-w-0 scroll-mt-4 border-t border-rule pt-4 @4xl:max-h-[76vh] @4xl:overflow-y-auto @4xl:border-t-0 @4xl:border-l @4xl:pt-0 @4xl:pl-4">
          <button type="button" className="link mb-3 text-[13px] phone:text-[14px]" onClick={() => setPicked(undefined)}>
            Close
          </button>
          <RowDetail key={chosen.id} row={chosen} onOpen={onOpen} />
        </aside>
      )}
    </div>
  );
}

const Empty = ({ children }: { children: string }) => (
  <div className="mt-8 max-w-[640px]">
    <EmptyState>{children}</EmptyState>
  </div>
);
