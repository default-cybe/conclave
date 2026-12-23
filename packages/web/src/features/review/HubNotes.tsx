/**
 * Notes and remediation of one hub finding row, saved on the hub with the
 * revision they were typed over. A save over a newer revision gets a 409:
 * the latest is read and shown next to what you typed, and nothing is
 * overwritten until you choose. A newer save from elsewhere replaces the
 * fields only while nothing is typed. Unsaved text stays in this tab when
 * you switch views (hubRows.ts drafts).
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Field, Textarea } from '@/components/ui/Field';
import { Part } from './Evidence';
import { draftFrom, draftOf, isDirty, keepDraft, NOTE_MAX, saveHubNote, useReviewRows, type Draft, type ReviewRow } from './hubRows';

type Status = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; error: string };

const PRE = 'mono mt-1 max-h-40 overflow-auto rounded-[var(--r-1)] border border-rule bg-sunk p-2 text-[12px] leading-[1.55] whitespace-pre-wrap text-fg-2 [overflow-wrap:anywhere]';

export function HubNotes({ row }: { row: ReviewRow }) {
  const live = useReviewRows((s) => s.byId[row.id]) ?? row;
  const [d, setD] = useState<Draft>(() => draftOf(row.id) ?? draftFrom(live));
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const typed = useRef(d);
  typed.current = d;
  const dirty = isDirty(d);
  const newer = live.revision > d.rev;
  // a status change saves a new revision with the same text: nothing to choose between
  const sameText = live.note === d.from.note && live.fix === d.from.fix;
  const conflict = newer && dirty && !sameText;

  useEffect(() => keepDraft(row.id, d), [row.id, d]);
  // a newer save from elsewhere: taken while nothing is typed, else shown as a conflict
  useEffect(() => {
    if (live.revision <= typed.current.rev) return;
    if (sameText) setD((cur) => ({ ...cur, rev: live.revision }));
    else if (!isDirty(typed.current)) setD(draftFrom(live));
  }, [live.revision]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (over?: Draft) => {
    const sent = over ?? typed.current;
    if (status.kind === 'saving' || !isDirty(sent)) return;
    setStatus({ kind: 'saving' });
    const r = await saveHubNote(live, sent);
    if (r.ok) {
      // text typed while the save was on the way stays, over the new revision
      setD((cur) => ({ note: cur.note, fix: cur.fix, rev: r.row.revision, from: { note: r.row.note, fix: r.row.fix } }));
      setStatus({ kind: 'saved' });
    } else if ('conflict' in r) {
      setStatus((useReviewRows.getState().byId[row.id]?.revision ?? 0) > sent.rev ? { kind: 'idle' } : { kind: 'error', error: 'Someone saved first, and the latest version could not be read. Try again in a moment.' });
    } else setStatus({ kind: 'error', error: r.error });
  };
  const keepMine = () => {
    const next = { ...typed.current, rev: live.revision, from: { note: live.note, fix: live.fix } };
    setD(next);
    void save(next);
  };
  const edit = (patch: Partial<Pick<Draft, 'note' | 'fix'>>) => {
    setD((cur) => ({ ...cur, ...patch }));
    if (status.kind !== 'saving') setStatus({ kind: 'idle' });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (!conflict) void save();
    }
  };
  const count = (v: string) => (v.length > NOTE_MAX - 500 ? `${v.length} of ${NOTE_MAX} characters.` : undefined);
  const word = status.kind === 'saving' ? 'Saving…' : status.kind === 'error' ? status.error : conflict ? 'Saved elsewhere while you typed.' : dirty ? 'Not saved yet.' : status.kind === 'saved' ? 'Saved on the hub.' : live.revision ? 'Saved on the hub.' : '';

  return (
    <div className="mt-6 grid gap-4" data-hub-notes>
      <Field label="Notes" help={count(d.note) ?? 'Saved on your hub with this finding. Every device of yours sees it.'}>
        <Textarea minRows={2} maxRows={8} maxLength={NOTE_MAX} value={d.note} onChange={(e) => edit({ note: e.target.value })} onKeyDown={onKey} />
      </Field>
      <Field label="Remediation" help={count(d.fix)}>
        <Textarea minRows={2} maxRows={8} maxLength={NOTE_MAX} value={d.fix} onChange={(e) => edit({ fix: e.target.value })} onKeyDown={onKey} />
      </Field>
      {conflict ? (
        <div role="alert" className="rounded-[var(--r-1)] border border-rule p-3">
          <p className="m-0 text-[13px] text-warn phone:text-[14px]">These notes were saved elsewhere while you typed. Nothing was overwritten.</p>
          <Part title="Saved version" meta={`revision ${live.revision}`}>
            <p className="m-0 mt-2 text-[12px] text-fg-3">Notes</p>
            <pre className={PRE}>{live.note || 'Empty'}</pre>
            <p className="m-0 mt-2 text-[12px] text-fg-3">Remediation</p>
            <pre className={PRE}>{live.fix || 'Empty'}</pre>
          </Part>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={keepMine} disabled={status.kind === 'saving'}>
              Keep mine and save
            </Button>
            <Button size="sm" variant="quiet" onClick={() => (setD(draftFrom(live)), setStatus({ kind: 'idle' }))}>
              Use the saved version
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={() => void save()} disabled={!dirty || status.kind === 'saving'}>
            Save notes
          </Button>
          {dirty && status.kind !== 'saving' && (
            <Button size="sm" variant="quiet" onClick={() => (setD(draftFrom(live)), setStatus({ kind: 'idle' }))}>
              Discard changes
            </Button>
          )}
          <span role="status" aria-live="polite" className={status.kind === 'error' ? 'text-[12px] text-fault phone:text-[13px]' : 'text-[12px] text-fg-3 phone:text-[13px]'}>
            {word}
          </span>
        </div>
      )}
    </div>
  );
}
