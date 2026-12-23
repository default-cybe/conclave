/**
 * Whether a finding is still open: the owner marks it fixed, dismisses it with
 * a reason, or opens it again. This is not the hunt's verdict (confirmed,
 * partial, refuted), which stays as it is. Also the history of its retests.
 */
import { useRef, useState } from 'react';
import type { ReviewNoteInput } from '@conclave/core/client/review';
import { REVIEW_REASON_MAX } from '@conclave/core/client/review';
import type { SecurityRetest } from '@conclave/core/client/security-projects';
import { cn } from '@/lib/text';
import { relTime } from '@/lib/format';
import { Button } from '@/components/ui/Button';
import { Field, Textarea } from '@/components/ui/Field';
import { StateWord, type StateTone } from '@/components/ui/List';
import { Dialog } from '@/components/ui/Overlay';
import { draftFrom, saveHubNote, useReviewRows, type ReviewRow } from './hubRows';

const T13 = 'text-[13px] phone:text-[14px]';

export function FindingStatus({ row }: { row: ReviewRow }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const save = async (status: NonNullable<ReviewNoteInput['status']>, statusReason?: string) => {
    if (busy) return;
    setError(undefined);
    setBusy(true);
    // the saved notes go along unchanged: text typed below stays a draft
    const live = useReviewRows.getState().byId[row.id] ?? row;
    const r = await saveHubNote(live, draftFrom(live), { status, ...(statusReason ? { statusReason } : {}) });
    setBusy(false);
    if (!r.ok) {
      if (!('conflict' in r)) return setError(r.error);
      const read = (useReviewRows.getState().byId[row.id]?.revision ?? 0) > live.revision;
      return setError(read ? 'This finding was saved elsewhere first. The latest version is shown now. Try again to change it.' : 'Someone saved first, and the latest version could not be read. Try again in a moment.');
    }
    setAsking(false);
    setReason('');
    // the button that was pressed is gone, and the dialog has given focus back by the next frame
    requestAnimationFrame(() => box.current?.querySelector('button')?.focus());
  };
  const dismiss = () => {
    if (!reason.trim()) return setError('Say why, so no chat reports it again.');
    void save('dismissed', reason.trim());
  };
  const alert = error && (
    <p role="alert" className={cn('m-0 mt-2 text-fault', T13)}>
      {error}
    </p>
  );

  return (
    <div ref={box} className="mt-4 border-y border-rule py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <p role="status" className={cn('m-0 min-w-0 flex-1 text-fg-3', T13)}>
          Status: <span className="text-fg">{row.status ?? 'open'}</span>
        </p>
        {row.status ? (
          <Button size="sm" variant="quiet" disabled={busy} onClick={() => void save('open')}>
            Reopen
          </Button>
        ) : (
          <>
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => void save('fixed')}>
              Mark fixed
            </Button>
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => (setError(undefined), setAsking(true))}>
              Dismiss
            </Button>
          </>
        )}
      </div>
      {row.status && row.statusReason && <p className={cn('m-0 mt-1 leading-[1.5] whitespace-pre-wrap text-fg-2 [overflow-wrap:anywhere]', T13)}>{row.statusReason}</p>}
      {!asking && alert}
      <Dialog
        open={asking}
        onClose={() => (setAsking(false), setError(undefined))}
        title="Dismiss finding"
        footer={
          <>
            <Button onClick={() => (setAsking(false), setError(undefined))}>Cancel</Button>
            <Button variant="primary" busy={busy ? 'Saving' : undefined} onClick={dismiss}>
              Dismiss
            </Button>
          </>
        }
      >
        <Field label="Reason" error={error && <span role="alert">{error}</span>} help="Chats of this project read it, so they do not report the finding again.">
          <Textarea rows={4} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REVIEW_REASON_MAX} placeholder="Intended behaviour, out of scope, a duplicate." />
        </Field>
      </Dialog>
    </div>
  );
}

const RETEST: Record<SecurityRetest['result'], { word: string; tone: StateTone }> = {
  still: { word: 'still there', tone: 'fault' },
  fixed: { word: 'fixed', tone: 'ok' },
  unclear: { word: 'unclear', tone: 'dim' },
};
export const retestWord = (r: SecurityRetest) => RETEST[r.result]?.word ?? 'unclear';

/** Newest first, as given. */
export function RetestList({ list }: { list: SecurityRetest[] }) {
  return (
    <ul className="rows" aria-label="Retests">
      {list.map((r) => (
        <li key={r.id} className={cn('py-2', T13)}>
          <div className="flex items-baseline justify-between gap-3">
            <StateWord tone={RETEST[r.result]?.tone}>{retestWord(r)}</StateWord>
            <span className="num shrink-0 text-[12px] text-fg-3 phone:text-[13px]">{relTime(r.at)}</span>
          </div>
          {r.evidence && <p className="m-0 mt-0.5 leading-[1.5] font-normal whitespace-pre-wrap text-fg-2 [overflow-wrap:anywhere]">{r.evidence}</p>}
        </li>
      ))}
    </ul>
  );
}
