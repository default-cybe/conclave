/**
 * The Security desk page (/security): the views across projects without
 * opening a session first, and the bundled weakness catalogue, which needs
 * no findings. A sidebar row and a drawer row in Security mode.
 * `?view=` keeps the tab in the URL, so Back returns to it.
 */
import { lazy, Suspense } from 'react';
import { useLocation, useSearch } from 'wouter';
import { hrefOf } from '@/lib/recents';
import { useHub } from '@/store/store';
import { Button } from '@/components/ui/Button';
import { Page, PageHeader } from '@/components/ui/Page';
import { LoadingRows } from '@/components/ui/EmptyState';
import { Tabs } from '@/components/ui/Tags';
import { openNew } from '@/features/home/ModeSwitch';
import { ModeOffNote } from '@/features/home/modes';
import { LocalTools } from './LocalTools';
import { ProjectViews, VIEW_WORDS, type ProjectView } from './ProjectViews';
import { setFocus } from './hubRows';

const Weaknesses = lazy(() => import('./ClassificationReference'));

type PageView = ProjectView | 'weaknesses';
const VIEWS: PageView[] = ['inbox', 'assets', 'compare', 'graph', 'weaknesses'];

export default function SecurityPage() {
  const [, navigate] = useLocation();
  const q = new URLSearchParams(useSearch()).get('view');
  const view: PageView = VIEWS.includes(q as PageView) ? (q as PageView) : 'inbox';
  return (
    <Page>
      <PageHeader title="Security desk" sub="Findings from every Security session, by project. Read from your hub; nothing is scanned." actions={<><LocalTools /><Button size="sm" onClick={() => openNew('security', navigate)}>New hunt</Button></>} />
      <ModeOffNote mode="security" className="mb-3" />
      <div className="@container">
        <Tabs label="Security desk views" value={view} onChange={(v) => navigate(`/security?view=${v}`, { replace: true })} className="flex-wrap gap-y-6 pb-1 phone:gap-x-3" options={VIEWS.map((v) => ({ value: v, label: v === 'weaknesses' ? 'Weaknesses' : VIEW_WORDS[v] }))} />
        {view === 'weaknesses' ? (
          <Suspense fallback={<LoadingRows loading rows={4} className="mt-6" />}>
            <Weaknesses />
          </Suspense>
        ) : (
          <ProjectViews
            view={view}
            onOpen={(row, where) => {
              setFocus(row.sessionId, row.id, where);
              const s = useHub.getState().sessions[row.sessionId];
              navigate(s ? hrefOf(s) : `/s/${row.sessionId}`);
            }}
          />
        )}
      </div>
    </Page>
  );
}
