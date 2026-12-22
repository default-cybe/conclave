/**
 * The Security desk page (/security): the views across projects without
 * opening a session first. A sidebar row and a drawer row in Security mode.
 * `?view=` keeps the tab in the URL, so Back returns to it.
 */
import { useLocation, useSearch } from 'wouter';
import { hrefOf } from '@/lib/recents';
import { useHub } from '@/store/store';
import { Page, PageHeader } from '@/components/ui/Page';
import { Tabs } from '@/components/ui/Tags';
import { ModeOffNote } from '@/features/home/modes';
import { LocalTools } from './LocalTools';
import { ProjectViews, VIEW_WORDS, type ProjectView } from './ProjectViews';
import { setFocus } from './hubRows';

const VIEWS: ProjectView[] = ['inbox', 'assets', 'compare', 'graph'];

export default function SecurityPage() {
  const [, navigate] = useLocation();
  const q = new URLSearchParams(useSearch()).get('view');
  const view: ProjectView = VIEWS.includes(q as ProjectView) ? (q as ProjectView) : 'inbox';
  return (
    <Page>
      <PageHeader title="Security desk" sub="Findings from every Security session, by project. Read from your hub; nothing is scanned." actions={<LocalTools />} />
      <ModeOffNote mode="security" className="mb-3" />
      <div className="@container">
        <Tabs label="Security desk views" value={view} onChange={(v) => navigate(`/security?view=${v}`, { replace: true })} className="flex-wrap gap-y-6 pb-1 phone:gap-x-3" options={VIEWS.map((v) => ({ value: v, label: VIEW_WORDS[v] }))} />
        <ProjectViews
          view={view}
          onOpen={(row, where) => {
            setFocus(row.sessionId, row.id, where);
            const s = useHub.getState().sessions[row.sessionId];
            navigate(s ? hrefOf(s) : `/s/${row.sessionId}`);
          }}
        />
      </div>
    </Page>
  );
}
