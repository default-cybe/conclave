/**
 * The Security desk page (/security): the projects, the views across them
 * without opening a session first, and the bundled weakness catalogue, which
 * needs no findings. A sidebar row and a drawer row in Security mode.
 * `?view=` keeps the tab in the URL, so Back returns to it; `?new=1` opens New project.
 */
import { lazy, Suspense } from 'react';
import { useLocation, useSearch } from 'wouter';
import { Button } from '@/components/ui/Button';
import { Page, PageHeader } from '@/components/ui/Page';
import { LoadingRows } from '@/components/ui/EmptyState';
import { Tabs } from '@/components/ui/Tags';
import { ModeOffNote } from '@/features/home/modes';
import { LocalTools } from './LocalTools';
import { NewProject } from './NewProject';
import { ProjectList } from './ProjectList';
import { ProjectViews, VIEW_WORDS, type ProjectView } from './ProjectViews';
import { openFinding } from './projects';

const Weaknesses = lazy(() => import('./ClassificationReference'));

type PageView = 'projects' | ProjectView | 'weaknesses';
const WORDS: Record<PageView, string> = { projects: 'Projects', ...VIEW_WORDS, weaknesses: 'Weaknesses' };
const VIEWS: PageView[] = ['projects', 'inbox', 'assets', 'compare', 'weaknesses'];

export default function SecurityPage() {
  const [, navigate] = useLocation();
  const params = new URLSearchParams(useSearch());
  const q = params.get('view');
  const view: PageView = VIEWS.includes(q as PageView) ? (q as PageView) : 'projects';
  const at = view === 'projects' ? '/security' : `/security?view=${view}`;
  const setMaking = (on: boolean) => navigate(on ? `${at}${at.includes('?') ? '&' : '?'}new=1` : at, { replace: true });
  return (
    <Page>
      <PageHeader title="Security desk" sub="Your targets, and the findings from every Security session. Read from your hub; nothing is scanned." actions={<><LocalTools /><Button size="sm" variant="primary" onClick={() => setMaking(true)}>New project</Button></>} />
      <ModeOffNote mode="security" className="mb-3" />
      <div className="@container">
        <Tabs label="Security desk views" value={view} onChange={(v) => navigate(v === 'projects' ? '/security' : `/security?view=${v}`, { replace: true })} className="flex-wrap gap-y-6 pb-1 phone:gap-x-3" options={VIEWS.map((v) => ({ value: v, label: WORDS[v] }))} />
        {view === 'projects' ? (
          <ProjectList onNew={() => setMaking(true)} />
        ) : view === 'weaknesses' ? (
          <Suspense fallback={<LoadingRows loading rows={4} className="mt-6" />}>
            <Weaknesses />
          </Suspense>
        ) : (
          <ProjectViews view={view} onOpen={(row, where) => openFinding(row, where, navigate)} />
        )}
      </div>
      <NewProject open={params.has('new')} onClose={() => setMaking(false)} />
    </Page>
  );
}
