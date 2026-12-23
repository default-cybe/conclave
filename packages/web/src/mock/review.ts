/**
 * Mock routes for the review index (core/src/client/review.ts): finding
 * notices of the Security sessions as ReviewRows, newest first, 100 a page,
 * and notes saved with a revision (a stale one answers 409).
 *
 * The busy hub adds an earlier hunt in the same folder as "Hunt acme
 * invoices" so Compare has two sessions: one finding in both (its state
 * moved), one recorded twice, one not seen later, one with no location.
 * Rows are synthetic and never leave the mock. A first-run hub has none.
 */
import type { Message, Session } from '@conclave/core/types';
import type { ReviewRow } from '@conclave/core/client';
import { REVIEW_NOTE_MAX, REVIEW_PAGE_SIZE, type ReviewNoteInput } from '@conclave/core/client/review';
import type { MockCtx } from './index';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const HUNT_FIELDS = ['entry', 'cwe', 'huntClass', 'severity', 'yields', 'needs'] as const;
/** What the current hunt's recon mapped. */
const SURFACE = [
  'GET /api/v2/invoices', 'GET /api/v2/invoices/{id}', 'PATCH /api/v2/invoices/{id}', 'DELETE /api/v2/invoices/{id}', 'GET /api/v2/search', 'POST /api/v2/exports',
  'GET /api/v2/members', 'POST /api/v2/members/invite', 'POST /api/v2/webhooks/test', 'GET /api/v2/billing/plan', 'POST /login', 'POST /login/sso', 'POST /password/reset',
];

export function registerReview(ctx: MockCtx) {
  const { on, db, fail, FRESH } = ctx;
  const notes = new Map<string, Pick<ReviewRow, 'note' | 'fix' | 'revision' | 'status' | 'statusReason'>>([
    ['m_s_hunt_prev_2', { note: '', fix: 'Signed links now expire after 15 minutes.', revision: 2, status: 'fixed' }],
    ['m_s_hunt_prev_3', { note: '', fix: '', revision: 1, status: 'dismissed', statusReason: 'The same finding was recorded twice after a retry.' }],
  ]);

  if (!FRESH && db.sessions.has('s_hunt_cards')) {
    const base = db.sessions.get('s_hunt_cards')!;
    const at = Date.now() - 6 * DAY;
    const id = 's_hunt_prev';
    db.sessions.set(id, { ...structuredClone(base), id, title: 'Hunt acme invoices, first pass', status: 'idle', createdAt: at, updatedAt: at + 30 * MIN, meta: { doneAt: at + 30 * MIN } } as Session);
    const f = (n: number, title: string, state: string, where: string, summary: string, t: number, hunt: Partial<ReviewRow> = {}): Message => ({
      id: `m_${id}_${n}`,
      sessionId: id,
      seq: n,
      role: 'assistant',
      kind: 'notice',
      content: [{ type: 'text', text: `Finding ${n} ${state}: ${title}` }],
      createdAt: t,
      meta: { type: 'finding', n, title, state, where, summary, ...hunt },
    });
    db.messages.set(id, [
      { id: `m_${id}_0`, sessionId: id, seq: 0, role: 'user', kind: 'normal', content: [{ type: 'text', text: 'Run security-hunt on acme, source lane.' }], createdAt: at },
      f(1, 'Any viewer reads another tenant invoice', 'partial', 'targets/acme/src/api/invoices.ts:41', 'Looks unscoped; no oracle run yet.', at + 10 * MIN, { entry: 'GET /api/v2/invoices/{id}', cwe: 'CWE-639', severity: 'high', needs: ['id-disclosure'], yields: 'read-other-tenant' }),
      f(2, 'Export link never expires', 'confirmed', 'targets/acme/src/api/export.ts:12', 'Signed export URLs carry no expiry.', at + 12 * MIN, { entry: 'POST /api/v2/exports', cwe: 'CWE-672', severity: 'medium' }),
      f(3, 'Export link never expires', 'confirmed', 'targets/acme/src/api/export.ts:12', 'Recorded again after a retry.', at + 13 * MIN, { entry: 'POST /api/v2/exports', cwe: 'CWE-672', severity: 'medium' }),
      f(4, 'Debug banner shows build hash', 'refuted', '', 'No location recorded; the banner is a static asset.', at + 15 * MIN, { severity: 'low' }),
      f(5, 'Search suggests invoice ids of every tenant', 'confirmed', 'targets/acme/src/api/search.ts:88', 'Suggestions are read from one index with no tenant filter.', at + 17 * MIN, { entry: 'GET /api/v2/search', cwe: 'CWE-200', severity: 'medium', yields: 'id-disclosure' }),
      f(6, 'Webhook test fetches internal addresses', 'partial', 'targets/acme/src/jobs/webhook.ts:31', 'The address is checked before redirects, not after.', at + 18 * MIN, { entry: 'POST /api/v2/webhooks/test', cwe: 'CWE-918', severity: 'high', yields: 'ssrf-internal' }),
      f(7, 'Logo upload keeps the path in the file name', 'refuted', 'targets/acme/src/files/store.ts:19', 'The store resolves the path and rejects anything outside the bucket.', at + 19 * MIN, { cwe: 'CWE-22', severity: 'high' }),
    ]);
    // the current hunt's two findings, as security-hunt records them now
    for (const m of db.messages.get('s_hunt_cards') ?? []) {
      const meta = m.meta as Record<string, unknown> | undefined;
      if (meta?.type !== 'finding') continue;
      Object.assign(meta, meta.n === 1 ? { entry: 'GET /api/v2/invoices/{id}', cwe: 'CWE-639', severity: 'high', needs: ['id-disclosure'], yields: 'read-other-tenant' } : { entry: 'PATCH /api/v2/invoices/{id}', cwe: 'CWE-639', severity: 'high', needs: ['id-disclosure'], yields: 'write-other-tenant' });
    }
  }

  const security = (s: Session | undefined) => !!s && !s.incognito && (s.agent === 'security' || s.agent === 'sec-lead');
  const rows = (): ReviewRow[] => {
    const out: ReviewRow[] = [];
    for (const [sid, list] of db.messages) {
      const s = db.sessions.get(sid);
      if (!security(s)) continue;
      for (const m of list) {
        const meta = m.meta as Record<string, unknown> | undefined;
        if (m.kind !== 'notice' || meta?.type !== 'finding') continue;
        const n = notes.get(m.id) ?? { note: '', fix: '', revision: 0 };
        const state = meta.state === 'confirmed' || meta.state === 'refuted' ? meta.state : 'partial';
        out.push({ id: m.id, sessionId: sid, sessionTitle: s!.title, device: s!.device, cwd: s!.cwd ?? '', createdAt: m.createdAt, title: String(meta.title ?? ''), state, location: String(meta.where ?? ''), summary: String(meta.summary ?? ''), ...n, ...Object.fromEntries(HUNT_FIELDS.filter((k) => meta[k]).map((k) => [k, meta[k]])) });
      }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
  };

  on('GET', '/api/review/findings', ({ query }) => {
    const sid = query.get('sessionId');
    const all = rows().filter((r) => !sid || r.sessionId === sid);
    const start = Number(query.get('cursor') ?? 0) || 0;
    const items = all.slice(start, start + REVIEW_PAGE_SIZE);
    const s = db.sessions.get('s_hunt_cards');
    const surface = s && !start && (!sid || sid === s.id) ? [{ sessionId: s.id, device: s.device, cwd: s.cwd ?? '', createdAt: s.createdAt, entries: SURFACE.map((entry) => ({ entry, where: '' })) }] : undefined;
    return { items, next: start + REVIEW_PAGE_SIZE < all.length ? String(start + REVIEW_PAGE_SIZE) : undefined, surface };
  });

  on('PATCH', '/api/review/findings/:id', ({ params, body }) => {
    const id = decodeURIComponent(params[0]);
    const row = rows().find((r) => r.id === id) ?? fail(404, 'unknown finding');
    const b = (body ?? {}) as Partial<ReviewNoteInput>;
    if (typeof b.note !== 'string' || typeof b.fix !== 'string' || b.note.length > REVIEW_NOTE_MAX || b.fix.length > REVIEW_NOTE_MAX) fail(400, 'note and fix are text of at most 4000 characters');
    if (b.revision !== row.revision) fail(409, 'the note changed since it was read');
    if (b.status === 'dismissed' && !b.statusReason?.trim()) fail(400, 'Say why the finding is dismissed, so no chat reports it again.');
    const closed = b.status === undefined ? { status: row.status, statusReason: row.statusReason } : b.status === 'open' ? {} : { status: b.status, statusReason: b.statusReason?.trim() };
    notes.set(id, { note: b.note as string, fix: b.fix as string, revision: row.revision + 1, ...closed });
    return rows().find((r) => r.id === id);
  });
}
