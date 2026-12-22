/**
 * New project (SecurityPage.tsx): a target's name, folder and hosts, and what
 * every chat of it is told. The hub makes the folder and its scope.yaml when
 * they are missing. A folder that is a project already offers that project.
 */
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { ApiError } from '@conclave/core/client';
import { PROJECT_HOSTS_MAX, PROJECT_TEXT_MAX } from '@conclave/core/client/security-projects';
import { api } from '@/lib/api';
import { memberNow, toast, useHub } from '@/store/store';
import { Button } from '@/components/ui/Button';
import { Field, Help, Input, Textarea } from '@/components/ui/Field';
import { Dialog } from '@/components/ui/Overlay';
import { DeviceFolderPicker } from '@/features/chat/pickers';
import { placeName, readPicks } from '@/features/home/start';
import { computerList } from '@/features/home/Where';
import { isUnavailable } from './hubRows';
import { hostsOf, loadProjects, projectHref, samePlace, useProjectStore } from './projects';

type Problem = { on: 'name' | 'cwd' | 'inScope' | 'outOfScope' | 'hub'; text: string; open?: string };

/** Where the last hunt was set to start, else the hub; a member's code never runs on the hub. */
function firstPlace(): { device: string; cwd: string } {
  const picks = readPicks('security');
  const list = computerList(useHub.getState().devices).filter((d) => d.id !== 'local' || !memberNow());
  const device = list.find((d) => d.id === picks.device)?.id ?? list[0]?.id ?? 'local';
  return { device, cwd: picks.cwdDevice === device && picks.cwd !== '~' ? (picks.cwd ?? '') : '' };
}

export function NewProject({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <Form onClose={onClose} /> : null;
}

function Form({ onClose }: { onClose: () => void }) {
  const [, navigate] = useLocation();
  const [name, setName] = useState('');
  const [place, setPlace] = useState(firstPlace);
  const [inside, setInside] = useState('');
  const [outside, setOutside] = useState('');
  const [brief, setBrief] = useState('');
  const [problem, setProblem] = useState<Problem>();
  const [busy, setBusy] = useState(false);
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => void (shown.current = false);
  }, []);
  const device = useHub((s) => s.devices[place.device]);

  const wrong = (): Problem | undefined => {
    if (!name.trim()) return { on: 'name', text: 'Give the project a name.' };
    if (!place.cwd.trim()) return { on: 'cwd', text: 'Pick a folder for the project.' };
    for (const [on, text] of [['inScope', inside], ['outOfScope', outside]] as const) {
      const hosts = hostsOf(text);
      const long = hosts.find((h) => h.length > PROJECT_TEXT_MAX.host);
      if (hosts.length > PROJECT_HOSTS_MAX) return { on, text: `At most ${PROJECT_HOSTS_MAX} hosts. This list has ${hosts.length}.` };
      if (long) return { on, text: `${long.slice(0, 40)}… is too long for a host name.` };
    }
    return undefined;
  };
  const create = async () => {
    const bad = wrong();
    setProblem(bad);
    if (bad || busy) return;
    setBusy(true);
    try {
      const made = await api().createSecurityProject({ name: name.trim(), device: place.device, cwd: place.cwd.trim(), brief: brief.trim() || undefined, inScope: hostsOf(inside), outOfScope: hostsOf(outside) });
      void loadProjects();
      // closed while the hub was still making it: say it is there, and do not pull the owner to it
      if (!shown.current) return toast({ title: `Created ${made.name}`, level: 'success' });
      // Back goes to the desk, not to an empty form
      navigate(projectHref(made.id), { replace: true });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // the folder is a project already: the list says which
        await loadProjects();
        const held = useProjectStore.getState().list.items.find((p) => samePlace(p, place) || e.message.includes(p.id));
        setProblem({ on: 'hub', text: held ? `This folder is the project ${held.name} already${held.archived ? ', in Archived' : ''}.` : e.message, open: held?.id });
      } else setProblem({ on: 'hub', text: isUnavailable(e) ? 'This hub does not keep Security projects yet. Update the hub.' : e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };
  const errorOn = (on: Problem['on']) => (problem?.on === on ? problem.text : undefined);

  return (
    <Dialog
      open
      onClose={onClose}
      title="New project"
      width={560}
      top="8vh"
      className="md:max-h-[84vh]"
      footerRule
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy ? 'Creating' : undefined} onClick={() => void create()}>
            Create project
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4 pt-1"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <Field label="Name" error={errorOn('name')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={PROJECT_TEXT_MAX.name} placeholder="Acme Invoices" autoComplete="off" />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-fg-2 phone:text-[13px]">Device and folder</span>
          <DeviceFolderPicker look="field" emptyCwd="pick a folder" device={place.device} cwd={place.cwd} onDevice={(id) => setPlace({ device: id, cwd: '' })} onCwd={(cwd) => setPlace((p) => ({ ...p, cwd }))} />
          {errorOn('cwd') ? (
            <Help error>{errorOn('cwd')}</Help>
          ) : (
            <Help>{device && !device.online ? `${placeName(device)} is offline. Its folder cannot be read or made until it is back.` : 'Every Security chat in this folder belongs to the project.'}</Help>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="In scope" optional error={errorOn('inScope')}>
            <Textarea mono rows={3} value={inside} onChange={(e) => setInside(e.target.value)} placeholder={'app.acme.test\n*.api.acme.test'} spellCheck={false} autoCapitalize="off" />
          </Field>
          <Field label="Out of scope" optional error={errorOn('outOfScope')}>
            <Textarea mono rows={3} value={outside} onChange={(e) => setOutside(e.target.value)} placeholder="pay.acme.test" spellCheck={false} autoCapitalize="off" />
          </Field>
          <Help className="sm:col-span-2 -mt-2">One host per line. A host that is not listed is asked about before any call, and a scope.yaml already in the folder is kept as it is.</Help>
        </div>
        <Field label="What every chat of this project is told" optional>
          <Textarea rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} maxLength={PROJECT_TEXT_MAX.brief} placeholder="The goal, the test accounts to use, what to leave alone." />
        </Field>
        {problem?.on === 'hub' && (
          <p role="alert" className="m-0 text-[13px] leading-[1.45] text-fault [overflow-wrap:anywhere] phone:text-[14px]">
            {problem.text}{' '}
            {problem.open && (
              <button type="button" className="link" onClick={() => navigate(projectHref(problem.open!), { replace: true })}>
                Open it
              </button>
            )}
          </p>
        )}
        {/* Enter in the name field sends the form; the button people see is in the footer */}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
