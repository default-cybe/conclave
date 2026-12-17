/**
 * What waits on you, on Home (r8 DESIGN.md §1.1 H8): flat rows, two on a
 * computer and one on a phone, newest first, with the total beside the label
 * and View all. Answered in place with the Inbox's own decision hook
 * (useApprovalDecision), so the rail count and this row clear together. The
 * target wraps, never ellipsed. A question opens its conversation.
 */
import { Link } from 'wouter';
import { CircleAlert } from 'lucide-react';
import type { ApprovalRequest, QuestionRequest } from '@conclave/core/types';
import { useHub } from '@/store/store';
import { hrefOf } from '@/lib/recents';
import { askHome } from '@/lib/asks';
import { approvalLine, approvalSubject, useApprovalDecision } from '@/components/inbox/ApprovalCard';

type Item = { kind: 'approval'; a: ApprovalRequest } | { kind: 'question'; q: QuestionRequest };

function useWhere(sessionId: string): { where?: string; href: string } {
  const s = useHub((st) => st.sessions[sessionId]);
  const device = useHub((st) => (s ? st.devices[s.device]?.name : undefined));
  const where = s ? [device && `On ${device}`, s.cwd && s.cwd !== '~' && `inside ${s.cwd}`].filter(Boolean).join(', ') : undefined;
  return { where: where || undefined, href: s ? hrefOf(s) : '/approvals' };
}

function ApprovalItem({ a }: { a: ApprovalRequest }) {
  const { busy, done, decide } = useApprovalDecision(a);
  const top = useHub((st) => st.sessions[askHome(a)]);
  const { where } = useWhere(a.sessionId);
  const sub = approvalSubject(a);
  const who = a.from?.agent ?? top?.agent;
  // one short title (a grant's scope is a page of text: it goes under Details), one line of where
  const line = a.tool === 'SecurityGrant' ? sub.verb.replace(/ to$/, '') : approvalLine(a);
  const long = sub.mono && sub.text.length > 0 && !line.endsWith(sub.text);
  return (
    <li className="nxa-card" data-done={done ? '' : undefined}>
      <div className="nxa-text">
        <p className="nxa-title">
          {who && <span className="nxa-who">{who} </span>}
          {line.replace(/^Wants/, who ? 'wants' : 'Wants')}
        </p>
        {where && <p className="nxa-where">{where}</p>}
        {long && (
          <details className="nxa-more">
            <summary>Details</summary>
            <code className="nxa-code">{sub.text}</code>
          </details>
        )}
      </div>
      <div className="nxa-actions">
        {done ? (
          <span className="nxa-said">{done.d === 'deny' ? 'Denied' : 'Allowed'}</span>
        ) : (
          <>
            <button type="button" className="nxa-allow" disabled={!!busy} onClick={() => void decide('once')}>
              {busy === 'once' ? 'Allowing' : 'Allow once'}
            </button>
            <button type="button" className="nxa-deny" disabled={!!busy} onClick={() => void decide('deny')}>
              Deny
            </button>
          </>
        )}
      </div>
    </li>
  );
}

function QuestionItem({ q }: { q: QuestionRequest }) {
  const top = useHub((st) => st.sessions[askHome(q)]);
  const { where } = useWhere(q.sessionId);
  return (
    <li className="nxa-card">
      <div className="nxa-text">
        <p className="nxa-title">{q.questions[0]?.question ?? 'A question waits on you'}</p>
        {where && <p className="nxa-where">{where}</p>}
      </div>
      <div className="nxa-actions">
        <Link href={top ? hrefOf(top) : '/approvals'} className="nxa-allow">
          Answer
        </Link>
      </div>
    </li>
  );
}

export function HomeApprovals({ phone }: { phone?: boolean }) {
  const approvals = useHub((s) => s.approvals);
  const questions = useHub((s) => s.questions);
  const all: Array<Item & { at: number }> = [
    ...Object.values(approvals).map((a) => ({ kind: 'approval' as const, a, at: a.createdAt })),
    ...Object.values(questions).map((q) => ({ kind: 'question' as const, q, at: q.createdAt })),
  ].sort((x, y) => y.at - x.at);
  if (!all.length) return null;
  const shown = phone ? 1 : 2;
  return (
    <section className="nxh-block" aria-labelledby="nxh-ap">
      <div className="nxh-head">
        <h2 id="nxh-ap">
          <CircleAlert className="nxh-need-glyph" strokeWidth={1.75} aria-hidden />
          Needs you <span className="nx-num nxh-count">{all.length > shown ? `${shown} of ${all.length}` : all.length}</span>
        </h2>
        <Link href="/approvals" className="nxh-more">
          View all
        </Link>
      </div>
      <ul className="nxa-list">{all.slice(0, shown).map((x) => (x.kind === 'approval' ? <ApprovalItem key={x.a.id} a={x.a} /> : <QuestionItem key={x.q.id} q={x.q} />))}</ul>
    </section>
  );
}
