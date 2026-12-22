/**
 * Mock routes for Security projects (core/src/client/security-projects.ts):
 * an invented target with the two acme hunts of mock/review.ts, and one with
 * no chats yet. New project, Rename, Edit brief and Archive work until the
 * page is reloaded. A first-run hub has none.
 */
import type { BugList, ReviewPage } from '@conclave/core/client';
import { PROJECT_TEXT_MAX, type SecurityProject, type SecurityProjectDetail, type SecurityProjectInput, type SecurityProjectList, type SecurityProjectPatch, type SecurityScopeView, type SecuritySweep } from '@conclave/core/client/security-projects';
import type { MockCtx } from './index';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** The earlier hunt named the parameters its own way: the project page shows each entry point once. */
const EARLIER = ['GET /api/v2/invoices', 'GET /api/v2/invoices/:invoiceId', 'GET /api/v2/search', 'POST /api/v2/exports', 'POST /api/v2/webhooks/test', 'GET /api/v2/audit'];
const HANDLED: Array<[RegExp, string]> = [
  [/invoices/, 'src/api/invoices.ts:41'],
  [/search/, 'src/api/search.ts:88'],
  [/exports/, 'src/api/export.ts:12'],
  [/webhooks/, 'src/jobs/webhook.ts:31'],
  [/members/, 'src/api/members.ts:20'],
  [/login|password/, 'src/auth/routes.ts:14'],
];
const NO_SCOPE: SecurityScopeView = { state: 'none', files: [], programs: [], inScope: [], outOfScope: [], lab: [] };

export function registerSecurityProjects({ on, db, fail, uid, request, FRESH }: MockCtx) {
  const now = Date.now();
  const projects: SecurityProject[] = [];
  const scopes = new Map<string, SecurityScopeView>();
  if (!FRESH) {
    projects.push(
      { id: 'sp_acme', name: 'Acme Invoices', device: 'arch-desktop', cwd: '~/hunts/acme', brief: 'Find ways one tenant reaches another. Use the two seeded lab tenants. Leave billing alone.', archived: false, createdAt: now - 6 * DAY, updatedAt: now - DAY },
      { id: 'sp_globex', name: 'Globex Studio', device: 'macbook', cwd: '~/hunts/globex-studio', brief: '', archived: false, createdAt: now - 2 * DAY, updatedAt: now - 2 * DAY },
    );
    scopes.set('sp_acme', { state: 'ok', files: ['scope.yaml'], programs: ['acme'], inScope: ['app.acme.test', '*.api.acme.test', 'login.acme.test', 'files.acme.test'], outOfScope: ['pay.acme.test'], lab: ['sec-lab-acme'], expires: '2099-01-31' });
    scopes.set('sp_globex', { ...NO_SCOPE, state: 'offline' });
  }
  const sweeps: SecuritySweep[] = [
    { huntClass: 'sibling-gap', sites: 24, checked: 24, leads: 3, sessionId: 's_hunt_cards', at: now - 20 * MIN },
    { huntClass: 'missing-auth', sites: 41, checked: 41, leads: 0, sessionId: 's_hunt_cards', at: now - 18 * MIN },
    { huntClass: 'data-exposure', sites: 37, checked: 22, leads: 1, sessionId: 's_hunt_cards', at: now - 15 * MIN },
    { huntClass: 'outbound-fetch', sites: 6, checked: 6, leads: 1, sessionId: 's_hunt_prev', at: now - 6 * DAY },
  ];

  const byId = (id: string) => projects.find((p) => p.id === decodeURIComponent(id)) ?? fail(404, 'unknown project');
  const read = async <T,>(path: string) => (await (await request(path)).json()) as T;
  const detail = async (project: SecurityProject): Promise<SecurityProjectDetail> => {
    const chats = [...db.sessions.values()].filter((s) => (s.agent === 'security' || s.agent === 'sec-lead') && !s.incognito && s.device === project.device && s.cwd === project.cwd).sort((a, b) => b.updatedAt - a.updatedAt);
    const ids = new Set(chats.map((s) => s.id));
    const page = await read<ReviewPage>('/api/review/findings');
    const findings = page.items.filter((r) => ids.has(r.sessionId));
    const { items: bugs } = await read<BugList>('/api/bugs');
    const place = (entry: string) => ({ entry, where: HANDLED.find(([is]) => is.test(entry))?.[1] ?? '' });
    const surface = (page.surface ?? []).filter((s) => ids.has(s.sessionId)).map((s) => ({ ...s, entries: s.entries.map((e) => place(e.entry)) }));
    if (ids.has('s_hunt_prev')) surface.push({ sessionId: 's_hunt_prev', device: project.device, cwd: project.cwd, createdAt: now - 6 * DAY, entries: EARLIER.map(place) });
    return {
      project,
      scope: scopes.get(project.id) ?? NO_SCOPE,
      sessions: chats.map((s) => ({ id: s.id, title: s.title, status: s.status, model: s.model ?? '', createdAt: s.createdAt, updatedAt: s.updatedAt, findings: findings.filter((r) => r.sessionId === s.id).length })),
      findings,
      more: false,
      surface,
      sweeps: sweeps.filter((s) => ids.has(s.sessionId)),
      bugs: bugs.filter((b) => b.target.toLowerCase() === project.name.toLowerCase()),
    };
  };

  on('GET', '/api/security/projects', async (): Promise<SecurityProjectList> => {
    const items = await Promise.all(
      projects.map(async (p) => {
        const d = await detail(p);
        const count = (state: string) => d.findings.filter((r) => r.state === state).length;
        return { ...p, sessions: d.sessions.length, running: d.sessions.filter((s) => s.status === 'running').length, confirmed: count('confirmed'), partial: count('partial'), entries: new Set(d.surface.flatMap((s) => s.entries.map((e) => e.entry.replace(/:\w+|\{\w+\}/g, '{}')))).size, lastAt: d.sessions[0]?.updatedAt ?? 0 };
      }),
    );
    return { items: items.sort((a, b) => (b.lastAt || b.createdAt) - (a.lastAt || a.createdAt)) };
  });
  on('GET', '/api/security/projects/:id', ({ params }) => detail(byId(params[0])));
  on('POST', '/api/security/projects', ({ body }) => {
    const b = (body ?? {}) as SecurityProjectInput;
    if (!b.name?.trim() || b.name.length > PROJECT_TEXT_MAX.name) fail(400, 'name is text of 1 to 80 characters');
    if (!/^(~|\/|[A-Za-z]:)/.test(b.cwd ?? '')) fail(400, 'the folder is a full path, like ~/hunts/acme');
    if (db.devices.get(b.device)?.online === false) fail(503, 'that device is offline');
    if (projects.some((p) => p.device === b.device && p.cwd === b.cwd)) fail(409, 'this folder is a project already');
    const p: SecurityProject = { id: uid('sp'), name: b.name.trim(), device: b.device, cwd: b.cwd, brief: b.brief ?? '', archived: false, createdAt: Date.now(), updatedAt: Date.now() };
    projects.unshift(p);
    scopes.set(p.id, { ...NO_SCOPE, state: 'ok', files: ['scope.yaml'], programs: [p.name], inScope: b.inScope ?? [], outOfScope: b.outOfScope ?? [] });
    return p;
  });
  on('PATCH', '/api/security/projects/:id', ({ params, body }) => {
    const b = (body ?? {}) as SecurityProjectPatch;
    const p = byId(params[0]);
    if (b.name !== undefined && !b.name.trim()) fail(400, 'name is text of 1 to 80 characters');
    return Object.assign(p, b, { updatedAt: Date.now() });
  });
}
