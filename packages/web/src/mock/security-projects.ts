/**
 * Mock routes for Security projects (core/src/client/security-projects.ts):
 * an invented target with the two acme hunts of mock/review.ts, and one with
 * no chats yet, as an older hub sends it: no tests, retests, logins or inbox.
 * New project, Rename, Archive and all of Setup work until the page is
 * reloaded. A login's values are dropped as they arrive. A first-run hub has none.
 */
import type { BugList, ReviewPage } from '@conclave/core/client';
import { PROJECT_TEXT_MAX, type SecurityLogin, type SecurityLoginInput, type SecurityProject, type SecurityProjectDetail, type SecurityProjectInput, type SecurityProjectList, type SecurityProjectPatch, type SecurityRetest, type SecurityScopeView, type SecuritySweep, type SecurityTest } from '@conclave/core/client/security-projects';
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
      { id: 'sp_acme', name: 'Acme Invoices', device: 'arch-desktop', cwd: '~/hunts/acme', brief: 'Find ways one tenant reaches another. Use the two seeded lab tenants. Leave billing alone.', inbox: 'acct_ms', archived: false, createdAt: now - 6 * DAY, updatedAt: now - DAY },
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
  const test = (entry: string, weakness: string, role: string, result: SecurityTest['result'], evidence: string, ago: number, sessionId = 's_hunt_cards'): SecurityTest => ({ entry, weakness, role, result, evidence, sessionId, at: now - ago });
  const tests: SecurityTest[] = [
    test('GET /api/v2/invoices/{id}', 'CWE-639', 'tenant-b', 'vulnerable', 'Signed in as tenant-b and asked for invoice 10418 of tenant-a.\n200, with the name, address and total of the other tenant.', 24 * MIN),
    test('GET /api/v2/invoices/{id}', 'CWE-639', '', 'clean', '401 with no session, and with an expired one.', 25 * MIN),
    test('GET /api/v2/invoices/{id}', 'CWE-89', 'tenant-b', 'clean', 'A quote, a comment and a sleep in the id all answer 400 in the same time.', 26 * MIN),
    test('PATCH /api/v2/invoices/{id}', 'CWE-639', 'tenant-b', 'unclear', 'The answer is 200, but the invoice reads the same afterwards. Read it again as tenant-a.', 22 * MIN),
    test('DELETE /api/v2/invoices/{id}', 'CWE-639', 'tenant-b', 'blocked', 'The gateway answers 403 to every DELETE from the lab network, before the app checks the owner.', 21 * MIN),
    test('GET /api/v2/search', 'CWE-200', 'viewer', 'vulnerable', 'Typing 104 suggests invoice ids of three other tenants.', 6 * DAY, 's_hunt_prev'),
    test('GET /api/v2/invoices', 'missing-auth', '', 'clean', '401 without a session on every page and sort order.', 28 * MIN),
    test('POST /api/v2/members/invite', 'CWE-269', 'viewer', 'clean', 'A viewer gets 403, also with the role field set to owner.', 30 * MIN),
    test('POST /login', 'CWE-307', '', 'blocked', 'A captcha appears after five tries, so the lock itself was not reached.', 32 * MIN),
  ];
  const retest = (n: number, subject: string, result: SecurityRetest['result'], evidence: string, ago: number): SecurityRetest => ({ id: `rt_${n}`, subject, result, evidence, sessionId: 's_hunt_cards', at: now - ago });
  const retests: SecurityRetest[] = [
    retest(4, 'm_s_hunt_prev_2', 'fixed', 'A link from 16 minutes ago answers 403.', 40 * MIN),
    retest(3, 'm_s_hunt_prev_2', 'still', 'A link from three days ago still downloads the file.', 3 * DAY),
    retest(2, 'bug_1', 'still', 'Same request, same answer on build 2.14.1.', 50 * MIN),
    retest(1, 'bug_1', 'unclear', 'The lab was being upgraded and answered 503 half of the time.', 2 * DAY),
  ];
  let logins: SecurityLogin[] = [
    { id: 'ln_viewer', label: 'viewer', hosts: ['app.acme.test'], username: 'viewer@tenant-a.test', headers: [], password: true, updatedAt: now - 5 * DAY },
    { id: 'ln_b', label: 'tenant-b', hosts: ['app.acme.test', '*.api.acme.test'], username: 'admin@tenant-b.test', headers: ['Cookie', 'X-CSRF-Token'], password: false, updatedAt: now - 5 * DAY },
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
      ...(project.id === 'sp_acme' ? { tests, retests, logins } : {}),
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
  const saveLogin = (body: unknown, old?: SecurityLogin): SecurityLogin => {
    const { password, headers, ...b } = (body ?? {}) as SecurityLoginInput;
    const l: SecurityLogin = { id: uid('ln'), label: '', hosts: [], username: '', headers: [], password: false, ...old, ...b, ...(headers ? { headers: Object.keys(headers) } : {}), ...(password !== undefined ? { password: !!password } : {}), updatedAt: Date.now() };
    if (logins.some((x) => x.id !== l.id && x.label === l.label)) fail(409, `There is a login ${l.label} already`);
    if (!l.headers.length && !l.password) fail(400, 'Give headers, a password or both');
    logins = old ? logins.map((x) => (x.id === l.id ? l : x)) : [...logins, l];
    return l;
  };
  on('POST', '/api/security/projects/:id/logins', ({ body }) => saveLogin(body));
  on('PATCH', '/api/security/projects/:id/logins/:login', ({ params, body }) => saveLogin(body, logins.find((l) => l.id === params[1]) ?? fail(404, 'No such login')));
  on('DELETE', '/api/security/projects/:id/logins/:login', ({ params }) => {
    logins = logins.filter((l) => l.id !== params[1]);
    return { ok: true };
  });
}
