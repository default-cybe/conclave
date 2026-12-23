/**
 * Security projects in the app (features/review/projects.ts, ProjectList.tsx,
 * NewProject.tsx, ProjectPage.tsx): the list and its states, New project with
 * a hub error and a 409, the tabs in ?view=, entry points merged across chats,
 * hunt classes not run, live reads, and rows of another project left out;
 * a finding closed and opened again, tests per endpoint, retests, and Setup
 * with role logins whose values never come back.
 *
 *   cd packages/web && bun test test/security-projects.test.tsx
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { Route, Router, useParams } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ApiError, type ReviewRow } from '@conclave/core/client';
import type { SecurityLogin, SecurityLoginInput, SecurityProjectDetail, SecurityScopeView, SecurityTest } from '@conclave/core/client/security-projects';
import { api, connectClient } from '../src/lib/api';
import { useHub } from '../src/store/store';
import { resetReviewRows, useReviewRows } from '../src/features/review/hubRows';
import { endpointsOf, hostsOf, needsWork, notRun, resetProjects, samePlace, useProject, useProjectStore, weaknessGroups, type ProjectItem } from '../src/features/review/projects';
import { phoneTitle } from '../src/components/PhoneFrame';

const saved: Record<string, unknown> = {};
const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'KeyboardEvent', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'location'];
class Quiet {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

beforeAll(async () => {
  const req = createRequire(join(import.meta.dir, '../../core/package.json'));
  const { parseHTML } = req('linkedom');
  const dom = parseHTML('<!doctype html><html><body></body></html>');
  const win = dom.window;
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  const store = new Map<string, string>();
  win.matchMedia = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  win.location = { pathname: '/', search: '', hash: '' };
  Object.assign(g, {
    window: win, document: dom.document, HTMLElement: win.HTMLElement, Node: win.Node, Event: win.Event, KeyboardEvent: win.KeyboardEvent ?? win.Event, matchMedia: win.matchMedia,
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) },
    requestAnimationFrame: (f: () => void) => setTimeout(f, 0), cancelAnimationFrame: (id: number) => clearTimeout(id),
    getComputedStyle: () => ({ getPropertyValue: () => '', lineHeight: '20px', paddingTop: '0', paddingBottom: '0', borderTopWidth: '0', borderBottomWidth: '0' }),
    MutationObserver: Quiet, ResizeObserver: Quiet, IntersectionObserver: Quiet, IS_REACT_ACT_ENVIRONMENT: true,
  });
  g.navigator = win.navigator;
  const create = dom.document.createElement.bind(dom.document);
  dom.document.createElement = (tag: string, opts?: ElementCreationOptions) => {
    const el = create(tag, opts);
    if (tag === 'canvas') el.getContext = (_k: string, o?: CanvasRenderingContext2DSettings) => (o?.willReadFrequently ? null : new Proxy({}, { get: () => () => {} }));
    return el;
  };
  await connectClient({ baseUrl: 'http://hub.test', token: 't' });
});

afterAll(async () => {
  await Bun.sleep(100);
  resetReviewRows();
  resetProjects();
  useHub.setState({ devices: {}, sessions: {}, messages: {}, messagesLoaded: {}, me: undefined } as never);
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

beforeEach(() => {
  resetReviewRows();
  resetProjects();
  useHub.setState({ devices: { arch: { id: 'arch', name: 'arch-desktop', online: true }, mac: { id: 'mac', name: 'macbook', online: false } }, sessions: {}, messages: {}, messagesLoaded: {} } as never);
});

let n = 0;
const row = (o: Partial<ReviewRow> = {}): ReviewRow => ({ id: `r${++n}`, sessionId: 's1', sessionTitle: 'First pass', device: 'arch', cwd: '~/hunts/acme', createdAt: 1000 - n, title: `Finding ${n}`, state: 'confirmed', location: 'src/a.ts:1', summary: '', note: '', fix: '', revision: 0, ...o });
const item = (o: Partial<ProjectItem> = {}): ProjectItem => ({ id: 'p1', name: 'Acme', device: 'arch', cwd: '~/hunts/acme', brief: '', archived: false, createdAt: 1, updatedAt: 1, sessions: 2, running: 0, confirmed: 3, partial: 1, entries: 5, lastAt: Date.now() - 60_000, ...o });
const scope = (o: Partial<SecurityScopeView> = {}): SecurityScopeView => ({ state: 'ok', files: ['scope.yaml'], programs: [], inScope: ['app.acme.test'], outOfScope: [], lab: [], ...o });
const chat = (id: string, title: string) => ({ id, title, status: 'idle' as const, model: 'm', createdAt: 1, updatedAt: 2, findings: 0 });
const surface = (sessionId: string, ...entries: Array<[string, string]>) => ({ sessionId, device: 'arch', cwd: '~/hunts/acme', createdAt: 1, entries: entries.map(([entry, where]) => ({ entry, where })) });
const detail = (o: Partial<SecurityProjectDetail> = {}): SecurityProjectDetail => {
  const { sessions: _s, running: _r, confirmed: _c, partial: _p, entries: _e, lastAt: _l, ...project } = item();
  return { project, scope: scope(), sessions: [chat('s1', 'First pass'), chat('s2', 'Second pass')], findings: [], more: false, surface: [], sweeps: [], bugs: [], ...o };
};

async function mount(path: string, el: ReactNode, route = '/security') {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const [pathname, search = ''] = path.split('?');
  const where = memoryLocation({ path: pathname, searchPath: search, record: true });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const settle = (ms = 20) => act(async () => Bun.sleep(ms));
  await act(async () => root.render(<Router hook={where.hook} searchHook={where.searchHook}><Route path={route}>{el}</Route></Router>));
  await settle();
  const all = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
  return {
    all,
    settle,
    text: () => document.body.textContent ?? '',
    history: () => where.history as string[],
    go: async (to: string) => {
      await act(async () => where.navigate(to));
      await settle(480);
    },
    button: (label: string) => all('button').find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label)!,
    click: async (e: HTMLElement) => {
      await act(async () => void e.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })));
      await settle();
    },
    type: async (e: HTMLElement, value: string) => {
      const key = Object.keys(e).find((k) => k.startsWith('__reactProps$'))!;
      const props = (e as unknown as Record<string, { onChange: (x: unknown) => void }>)[key];
      (e as HTMLInputElement).value = value;
      await act(async () => props.onChange({ target: e, currentTarget: e }));
    },
    hub: async (s: object) => {
      await act(async () => void useHub.setState(s as never));
      await settle(480);
    },
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
async function desk(path = '/security') {
  const { default: SecurityPage } = await import('../src/features/review/SecurityPage');
  return mount(path, <SecurityPage />);
}
async function page(path = '/security/p/p1') {
  const { default: ProjectPage } = await import('../src/features/review/ProjectPage');
  return mount(path, <ProjectPage />, '/security/p/:id');
}

describe('the pure parts', () => {
  test('one entry point per method and path across chats, with every handler and its findings', () => {
    const hit = row({ entry: 'GET /invoices/:invoiceId' });
    const list = endpointsOf([surface('s1', ['GET /invoices/:id', 'a.ts:1'], ['POST /invoices/:id', '']), surface('s2', ['GET /invoices/{invoice}', 'b.ts:2'], ['GET /health', ''])], [hit]);
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ entry: 'GET /invoices/:id', where: ['a.ts:1', 'b.ts:2'], rows: [hit] });
    expect(list.filter((e) => !e.rows.length)).toHaveLength(2);
  });

  test('what needs work: worst first, refuted left out, a finding two chats recorded counted once', () => {
    const rows = [row({ title: 'Low', severity: 'low' }), row({ title: 'Leak', severity: 'high', state: 'partial' }), row({ title: 'Leak', severity: 'high', sessionId: 's2' }), row({ title: 'Wrong', severity: 'high', state: 'refuted' }), row({ title: 'Sure', severity: 'high' })];
    expect(needsWork(rows).map((r) => `${r.title} ${r.state}`)).toEqual(['Sure confirmed', 'Leak partial', 'Low confirmed']);
  });

  test('weaknesses come worst first and leave refuted findings out; classes a chat swept are not listed as not run', () => {
    const groups = weaknessGroups([row({ cwe: 'CWE-1', severity: 'low' }), row({ cwe: 'CWE-639', severity: 'high' }), row({ cwe: 'CWE-22', state: 'refuted' }), row()]);
    expect(groups.map((g) => g.cwe)).toEqual(['CWE-639', 'CWE-1', undefined]);
    expect(notRun(['a', 'b'], [{ huntClass: 'a', sites: 1, checked: 0, leads: 0, sessionId: 's1', at: 1 }])).toEqual(['b']);
  });

  test('a folder written with ~ is the same folder; another device or folder is not', () => {
    const at = { device: 'arch', cwd: '/home/k/hunts/acme' };
    expect(samePlace({ device: 'arch', cwd: '~/hunts/acme/' }, at)).toBe(true);
    expect(samePlace({ device: 'mac', cwd: '~/hunts/acme' }, at)).toBe(false);
    expect(samePlace({ device: 'arch', cwd: '/home/other/hunts/acme' }, at)).toBe(false);
    expect(hostsOf(' a.test\n\nb.test, a.test ')).toEqual(['a.test', 'b.test']);
  });

  test('the phone bar names the page and goes back to the desk', () => {
    expect(phoneTitle('/security/p/p1')).toEqual({ title: 'Project', back: '/security' });
  });
});

describe('the Projects tab', () => {
  test('is the first tab, lists each project once and keeps archived ones behind a link', async () => {
    Object.assign(api(), { securityProjects: async () => ({ items: [item(), item({ id: 'p2', name: 'Globex', device: 'mac', running: 1 }), item({ id: 'p3', name: 'Initech', archived: true })] }) });
    const v = await desk();
    try {
      expect(v.all('a[href="/security/p/p1"]')[0].textContent).toBe('Acme');
      expect(v.text()).toContain('macbook (offline)');
      expect(v.text()).toContain('running');
      expect(v.text()).not.toContain('Initech');
      expect(v.all('input[aria-label="Search projects"]')).toHaveLength(0);
      await v.click(v.button('Archived (1)'));
      expect(v.text()).toContain('Initech');
      expect(v.text()).not.toContain('Globex');
    } finally {
      await v.unmount();
    }
  });

  test('more than 8 can be searched', async () => {
    Object.assign(api(), { securityProjects: async () => ({ items: Array.from({ length: 9 }, (_, i) => item({ id: `p${i}`, name: `Target ${i}` })) }) });
    const v = await desk();
    try {
      await v.type(v.all('input[aria-label="Search projects"]')[0], 'target 7');
      expect(v.all('a[href^="/security/p/"]').map((a) => a.textContent)).toEqual(['Target 7']);
    } finally {
      await v.unmount();
    }
  });

  test('empty, an older hub, and an error that can be tried again', async () => {
    Object.assign(api(), { securityProjects: async () => ({ items: [] }) });
    let v = await desk();
    expect(v.text()).toContain('No projects yet.');
    await v.unmount();

    resetProjects();
    Object.assign(api(), { securityProjects: async () => Promise.reject(new ApiError(404, 'not found')) });
    v = await desk();
    expect(v.text()).toContain('This hub does not keep Security projects yet.');
    await v.unmount();

    resetProjects();
    Object.assign(api(), { securityProjects: async () => Promise.reject(new ApiError(500, 'hub busy')) });
    v = await desk();
    expect(v.all('[role=alert]')[0].textContent).toContain('hub busy');
    Object.assign(api(), { securityProjects: async () => ({ items: [item()] }) });
    await v.click(v.button('Try again'));
    expect(v.text()).toContain('Acme');
    await v.unmount();
  });
});

describe('New project', () => {
  const fill = async (v: Awaited<ReturnType<typeof desk>>) => v.type(v.all('input[placeholder="Acme Invoices"]')[0], 'Acme');

  test('asks for a name, shows what the hub refuses, sends hosts one per line and opens the project', async () => {
    const { savePicks } = await import('../src/features/home/start');
    savePicks({ device: 'arch', cwd: '~/hunts/acme', cwdDevice: 'arch' } as never, 'security');
    const sent: unknown[] = [];
    let fail = true;
    Object.assign(api(), {
      securityProjects: async () => ({ items: [] }),
      createSecurityProject: async (input: unknown) => {
        sent.push(input);
        if (fail) throw new ApiError(400, 'app acme is not a host');
        return item({ id: 'p9' });
      },
    });
    const v = await desk('/security?new=1');
    try {
      await v.click(v.button('Create project'));
      expect(v.text()).toContain('Give the project a name.');
      expect(sent).toHaveLength(0);
      await fill(v);
      await v.type(v.all('textarea')[0], 'app.acme.test\n*.api.acme.test\n');
      await v.click(v.button('Create project'));
      expect(v.text()).toContain('app acme is not a host');
      expect(sent[0]).toEqual({ name: 'Acme', device: 'arch', cwd: '~/hunts/acme', brief: undefined, inScope: ['app.acme.test', '*.api.acme.test'], outOfScope: [] });
      fail = false;
      await v.click(v.button('Create project'));
      // in place of the form, so Back does not open it again
      expect(v.history()).toEqual(['/security/p/p9']);
    } finally {
      await v.unmount();
    }
  });

  test('closed while the hub is still making it, the page stays where it is', async () => {
    const { savePicks } = await import('../src/features/home/start');
    savePicks({ device: 'arch', cwd: '~/hunts/acme', cwdDevice: 'arch' } as never, 'security');
    let made = (_: unknown) => {};
    Object.assign(api(), { securityProjects: async () => ({ items: [] }), createSecurityProject: () => new Promise((r) => (made = r)) });
    const v = await desk('/security?new=1');
    try {
      await fill(v);
      await v.click(v.button('Create project'));
      await v.click(v.button('Cancel'));
      made(item({ id: 'p9' }));
      await v.settle();
      expect(v.history()).not.toContain('/security/p/p9');
      expect(useHub.getState().toasts.at(-1)?.title).toBe('Created Acme');
    } finally {
      await v.unmount();
    }
  });

  test('a folder that is a project already offers to open that one', async () => {
    const { savePicks } = await import('../src/features/home/start');
    savePicks({ device: 'arch', cwd: '~/hunts/acme', cwdDevice: 'arch' } as never, 'security');
    Object.assign(api(), { securityProjects: async () => ({ items: [item({ name: 'Acme old', archived: true })] }), createSecurityProject: async () => Promise.reject(new ApiError(409, 'taken')) });
    const v = await desk('/security?new=1');
    try {
      await fill(v);
      await v.click(v.button('Create project'));
      expect(v.text()).toContain('This folder is the project Acme old already, in Archived.');
      await v.click(v.button('Open it'));
      expect(v.history().at(-1)).toBe('/security/p/p1');
    } finally {
      await v.unmount();
    }
  });
});

describe('the project page', () => {
  const serve = (d: SecurityProjectDetail) => Object.assign(api(), { securityProjects: async () => ({ items: [item()] }), securityProject: async () => d });

  test('Overview has the work, the chats, partial sweeps and the classes not run; tabs live in ?view=', async () => {
    serve(detail({ findings: [row({ title: 'Invoice leak', severity: 'high' })], surface: [surface('s1', ['GET /invoices', ''])], sweeps: [{ huntClass: 'missing-auth', sites: 10, checked: 4, leads: 1, sessionId: 's1', at: 1 }] }));
    const v = await page();
    try {
      await v.settle(300);
      expect(v.all('[aria-label="Needs work now"]')[0].textContent).toContain('Invoice leak');
      expect(v.all('ul[aria-label="Chats"] a')).toHaveLength(2);
      const sweeps = v.all('[aria-label="Sweeps"]')[0].textContent!;
      expect(sweeps).toContain('4 of 10');
      expect(sweeps).toContain('partial');
      const left = sweeps.slice(sweeps.indexOf('Not run yet'));
      expect(left).toContain('injection');
      expect(left).not.toContain('missing-auth');
      await v.click(v.all('[role=tab], [aria-label="Project views"] button').find((b) => b.textContent?.startsWith('Chats'))!);
      expect(v.history().at(-1)).toBe('/security/p/p1?view=chats');
      expect(v.text()).not.toContain('Needs work now');
    } finally {
      await v.unmount();
    }
  });

  test('Endpoints merges chats and filters to those with no finding', async () => {
    serve(detail({ findings: [row({ entry: 'GET /invoices/:id' })], surface: [surface('s1', ['GET /invoices/:id', 'a.ts:1']), surface('s2', ['GET /invoices/:num', 'a.ts:1'], ['GET /health', ''])] }));
    const v = await page('/security/p/p1?view=endpoints');
    try {
      expect(v.all('ul[aria-label="Entry points"] > li')).toHaveLength(2);
      await v.click(v.all('button').find((b) => b.textContent?.startsWith('No finding yet'))!);
      expect(v.all('ul[aria-label="Entry points"] > li').map((l) => l.textContent)).toEqual([expect.stringContaining('/health')]);
    } finally {
      await v.unmount();
    }
  });

  test('a finding posted by a chat shows without losing the tab or the picked row', async () => {
    const findings = [row({ title: 'Invoice leak', summary: 'Reads any invoice' })];
    const d = detail({ findings });
    Object.assign(api(), { securityProjects: async () => ({ items: [item()] }), securityProject: async () => ({ ...d, findings: [...findings] }) });
    useHub.setState({ sessions: { s1: { id: 's1', title: 'First pass', agent: 'security', device: 'arch', cwd: '~/hunts/acme', status: 'running', stats: {}, updatedAt: 2 } }, messages: { s1: [] } } as never);
    const v = await page('/security/p/p1?view=findings');
    try {
      await v.click(v.all('ul[aria-label="Findings"] button')[0]);
      findings.push(row({ title: 'Export link' }));
      await v.hub({ messages: { s1: [{ id: 'm1', kind: 'notice', meta: { type: 'finding' } }] } });
      expect(v.all('ul[aria-label="Findings"] button')).toHaveLength(2);
      expect(v.all('ul[aria-label="Findings"] [aria-pressed=true]').map((b) => b.textContent)).toEqual([expect.stringContaining('Invoice leak')]);
      expect(v.text()).toContain('Reads any invoice');
    } finally {
      await v.unmount();
    }
  });

  const hunt = (id: string, cwd = '~/hunts/acme') => ({ id, title: id, agent: 'security', device: 'arch', cwd, status: 'running', stats: {}, updatedAt: 2 });
  const posted = (id: string) => [{ id, kind: 'notice', meta: { type: 'finding' } }];

  test('opening reads once when its chats are known here already, then once per later finding', async () => {
    let reads = 0;
    Object.assign(api(), { securityProject: async () => (reads++, detail()) });
    useHub.setState({ sessions: { s1: hunt('s1') }, messages: { s1: posted('m1') } } as never);
    const v = await page();
    try {
      await v.settle(480);
      expect(reads).toBe(1);
      await v.hub({ messages: { s1: posted('m2') } });
      await v.settle(480);
      expect(reads).toBe(2);
      await v.hub({ messages: { s1: posted('m3') } });
      await v.settle(480);
      expect(reads).toBe(3);
    } finally {
      await v.unmount();
    }
  });

  test('a finding posted during the first read is read once more', async () => {
    let reads = 0;
    let answer = () => {};
    Object.assign(api(), { securityProject: () => (reads++ ? Promise.resolve(detail()) : new Promise((r) => (answer = () => r(detail())))) });
    useHub.setState({ sessions: { s1: hunt('s1') }, messages: { s1: posted('m1') } } as never);
    const v = await page();
    try {
      await v.hub({ messages: { s1: posted('m2') } });
      expect(reads).toBe(1);
      answer();
      await v.settle(480);
      await v.settle(480);
      expect(reads).toBe(2);
    } finally {
      await v.unmount();
    }
  });

  test('going from one project to another reads each once and follows only the open one', async () => {
    const reads: string[] = [];
    const base = detail().project;
    const of: Record<string, SecurityProjectDetail> = { p1: detail({ sessions: [chat('s1', 's1')] }), p2: detail({ project: { ...base, id: 'p2', cwd: '~/hunts/globex' }, sessions: [chat('s2', 's2')] }) };
    Object.assign(api(), { securityProject: async (id: string) => (reads.push(id), of[id]) });
    useHub.setState({ sessions: { s1: hunt('s1'), s2: hunt('s2', '~/hunts/globex') }, messages: { s1: posted('m1'), s2: posted('m2') } } as never);
    // one hook across both ids: ProjectPage mounts a new one for each
    const Probe = () => <i>{useProject(useParams<{ id: string }>().id).status}</i>;
    const v = await mount('/p/p1', <Probe />, '/p/:id');
    try {
      await v.go('/p/p2');
      await v.settle(480);
      expect(reads).toEqual(['p1', 'p2']);
      await v.hub({ messages: { s1: posted('m3'), s2: posted('m2') } });
      expect(reads).toEqual(['p1', 'p2']);
      await v.hub({ messages: { s1: posted('m3'), s2: posted('m4') } });
      await v.settle(480);
      expect(reads).toEqual(['p1', 'p2', 'p2']);
    } finally {
      await v.unmount();
    }
  });

  test("New chat does not start on another device when the project's is offline", async () => {
    serve(detail({ project: { ...detail().project, device: 'mac' } }));
    const v = await page();
    try {
      await v.click(v.button('New chat'));
      expect(v.history()).toEqual(['/security/p/p1']);
      expect(useHub.getState().toasts.at(-1)?.title).toContain('macbook is offline');
      await v.hub({ devices: { mac: { id: 'mac', name: 'macbook', online: true } } });
      await v.click(v.button('New chat'));
      expect(v.history().at(-1)).toBe('/');
    } finally {
      await v.unmount();
    }
  });

  test('a read that began before a save does not put the old name back', async () => {
    const { loadProject, loadProjects, putProject, useProjectStore } = await import('../src/features/review/projects');
    serve(detail());
    await loadProjects();
    await loadProject('p1');
    putProject({ ...detail().project, name: 'New name', brief: 'new', updatedAt: 5 });
    // both answers still hold updatedAt 1
    await loadProjects();
    await loadProject('p1');
    expect(useProjectStore.getState().details.p1.detail!.project).toMatchObject({ name: 'New name', brief: 'new' });
    expect(useProjectStore.getState().list.items[0]).toMatchObject({ name: 'New name', confirmed: 3 });
  });

  test('Edit brief shows what a chat wrote meanwhile before it replaces it', async () => {
    let project = { ...detail().project, brief: 'go', updatedAt: 1 };
    const sent: Array<Record<string, unknown>> = [];
    Object.assign(api(), {
      securityProjects: async () => ({ items: [item()] }),
      securityProject: async () => detail({ project }),
      updateSecurityProject: async (_id: string, p: Record<string, unknown>) => {
        sent.push(p);
        if (p.updatedAt !== project.updatedAt) throw new ApiError(409, 'changed');
        return (project = { ...project, ...p, updatedAt: project.updatedAt + 1 });
      },
    });
    const v = await page('/security/p/p1?view=setup');
    try {
      await v.click(v.button('Edit brief'));
      await v.type(v.all('textarea')[0], 'mine');
      project = { ...project, brief: 'from a chat', updatedAt: 2 };
      await v.click(v.button('Save'));
      expect(v.text()).toContain('now reads: from a chat');
      expect(project.brief).toBe('from a chat');
      await v.click(v.button('Save'));
      expect(project.brief).toBe('mine');
      expect(sent.map((s) => s.updatedAt)).toEqual([1, 2]);
      expect(v.all('textarea')).toHaveLength(0);
    } finally {
      await v.unmount();
    }
  });

  test("another project's rows never show, even if a hub sent them", async () => {
    serve(detail({ findings: [row({ title: 'Mine' }), row({ title: 'Foreign', sessionId: 'x' })], surface: [surface('x', ['GET /foreign', ''])], sweeps: [{ huntClass: 'foreign-class', sites: 1, checked: 1, leads: 0, sessionId: 'x', at: 1 }] }));
    for (const view of ['overview', 'findings', 'endpoints']) {
      const v = await page(`/security/p/p1?view=${view}`);
      expect(v.text().toLowerCase()).not.toContain('foreign');
      await v.unmount();
    }
    // an answer for another id is an error, not that project's page
    resetProjects();
    serve(detail({ project: { ...detail().project, id: 'p2', name: 'Globex' } }));
    const v = await page();
    expect(v.text()).not.toContain('Globex');
    expect(v.all('[role=alert]')).toHaveLength(1);
    await v.unmount();
  });

  test('a finding is dismissed only with a reason, leaves the open list, and opens again', async () => {
    let r = row({ title: 'Leak', note: 'mine', revision: 2 });
    const sent: Array<Record<string, unknown>> = [];
    serve(detail({ findings: [r], retests: [{ id: 't1', subject: r.id, result: 'fixed', evidence: 'Older run', sessionId: 's1', at: 1 }, { id: 't2', subject: r.id, result: 'still', evidence: 'Newer run', sessionId: 's1', at: 2 }, { id: 't3', subject: 'other', result: 'still', evidence: 'Not this one', sessionId: 's1', at: 3 }] }));
    Object.assign(api(), {
      saveReviewNote: async (_id: string, b: Record<string, string>) => {
        sent.push(b);
        const { status, statusReason, ...rest } = r;
        return (r = { ...rest, revision: r.revision + 1, ...(b.status === 'open' ? {} : { status: b.status as 'dismissed', statusReason: b.statusReason }) });
      },
    });
    const v = await page('/security/p/p1?view=findings');
    try {
      await v.click(v.all('ul[aria-label="Findings"] button')[0]);
      expect(v.all('ul[aria-label="Retests"] > li').map((l) => l.textContent)).toEqual([expect.stringContaining('Newer run'), expect.stringContaining('Older run')]);
      await v.click(v.button('Dismiss'));
      const confirm = () => v.all('[role="dialog"] button').find((b) => b.textContent === 'Dismiss')!;
      await v.click(confirm());
      expect(sent).toHaveLength(0);
      expect(v.all('[role="dialog"] [role="alert"]')[0].textContent).toContain('Say why');
      await v.type(v.all('[role="dialog"] textarea')[0], '  Intended <a href="https://x.test">here</a> ');
      await v.click(confirm());
      expect(sent[0]).toEqual({ note: 'mine', fix: '', revision: 2, status: 'dismissed', statusReason: 'Intended <a href="https://x.test">here</a>' });
      expect(v.text()).toContain('Intended <a href');
      expect(v.all('a[href*="x.test"]')).toHaveLength(0);
      expect(v.all('ul[aria-label="Findings"] li')).toHaveLength(0);
      await v.click(v.button('Reopen'));
      expect(sent[1]).toEqual({ note: 'mine', fix: '', revision: 3, status: 'open' });
      expect(v.all('ul[aria-label="Findings"] li')).toHaveLength(1);
    } finally {
      await v.unmount();
    }
  });

  test('a stale revision changes nothing here, shows the latest, and the next try goes over it', async () => {
    const r = row({ title: 'Leak' });
    const revisions: number[] = [];
    serve(detail({ findings: [r] }));
    Object.assign(api(), {
      saveReviewNote: async (_id: string, b: { revision: number }) => {
        revisions.push(b.revision);
        if (b.revision < 5) throw new ApiError(409, 'stale', { row: { ...r, note: 'from my phone', revision: 5 } });
        return { ...r, note: 'from my phone', revision: 6, status: 'fixed' };
      },
    });
    const v = await page('/security/p/p1?view=findings');
    try {
      await v.click(v.all('ul[aria-label="Findings"] button')[0]);
      await v.click(v.button('Mark fixed'));
      expect(v.all('[role="alert"]').map((a) => a.textContent).join()).toContain('saved elsewhere first');
      expect(useReviewRows.getState().byId[r.id]).toMatchObject({ note: 'from my phone', revision: 5 });
      expect(useReviewRows.getState().byId[r.id].status).toBeUndefined();
      await v.click(v.button('Mark fixed'));
      expect(revisions).toEqual([0, 5]);
      expect(useReviewRows.getState().byId[r.id].status).toBe('fixed');
    } finally {
      await v.unmount();
    }
  });

  test('closing a finding keeps a note that is typed and not saved, with no conflict', async () => {
    const r = row({ note: 'old' });
    serve(detail({ findings: [r] }));
    Object.assign(api(), { saveReviewNote: async (_id: string, b: object) => ({ ...r, ...b, revision: 1 }) });
    const v = await page('/security/p/p1?view=findings');
    try {
      await v.click(v.all('ul[aria-label="Findings"] button')[0]);
      await v.type(v.all('[data-hub-notes] textarea')[0], 'typed');
      await v.click(v.button('Mark fixed'));
      expect(useReviewRows.getState().byId[r.id]).toMatchObject({ note: 'old', status: 'fixed' });
      expect(v.text()).toContain('Not saved yet.');
      expect(v.text()).not.toContain('saved elsewhere');
    } finally {
      await v.unmount();
    }
  });

  test('Endpoints lists the tests of each endpoint and those nobody tested', async () => {
    const t = (o: Partial<SecurityTest>): SecurityTest => ({ entry: 'GET /invoices/:id', weakness: 'CWE-639', role: 'tenant-b', result: 'clean', evidence: '', sessionId: 's1', at: 1, ...o });
    const tests = [t({ entry: 'GET /invoices/{n}', result: 'vulnerable', evidence: 'https://evil.test read', at: 5 }), t({ at: 2 }), t({ role: '', result: 'blocked' }), t({ entry: 'GET /only-tested', result: 'unclear' })];
    const map = [surface('s1', ['GET /invoices/:id', 'a.ts:1'], ['GET /health', ''])];
    // the newest test of a weakness and role stands, whatever the parameter is called
    expect(endpointsOf(map, [], tests).find((e) => e.entry === 'GET /invoices/:id')!.tests.map((x) => `${x.role} ${x.result}`)).toEqual(['tenant-b vulnerable', ' blocked']);
    serve(detail({ surface: map, tests }));
    const v = await page('/security/p/p1?view=endpoints');
    const items = () => v.all('ul[aria-label="Entry points"] > li');
    try {
      expect(items()).toHaveLength(3);
      const invoices = items().find((l) => l.textContent?.includes('/invoices'))!;
      expect(invoices.textContent).toContain('1 vulnerable, 1 blocked');
      await v.click(invoices.querySelector('button')!);
      const rows = v.all('ul[aria-label="Tests of GET /invoices/:id"] button');
      expect(rows.map((b) => b.textContent)).toEqual([expect.stringMatching(/CWE-639.*as tenant-b.*vulnerable/), expect.stringMatching(/without a login.*blocked/)]);
      await v.click(rows[0]);
      expect(v.text()).toContain('https://evil.test read');
      expect(v.all('a[href*="evil"]')).toHaveLength(0);
      expect(v.all('a').find((a) => a.textContent === 'Open the chat')!.getAttribute('href')).toBe('/s/s1');
      await v.click(v.all('button').find((b) => b.textContent?.startsWith('Not tested'))!);
      expect(items().map((l) => l.textContent)).toEqual([expect.stringMatching(/health.*not tested/)]);
    } finally {
      await v.unmount();
    }
  });

  const login = (o: Partial<SecurityLogin> = {}): SecurityLogin => ({ id: 'l1', label: 'tenant-b', hosts: ['app.acme.test'], username: 'b', headers: ['Cookie'], password: true, updatedAt: 1, ...o });
  const setup = (o: Partial<SecurityProjectDetail>) => {
    serve(detail(o));
    Object.assign(api(), { pimSettings: async () => ({ accounts: [{ id: 'cal', label: 'Calendar only', calendar: true }, { id: 'm1', label: 'me@mail.test', mail: true }] }) });
    return page('/security/p/p1?view=setup');
  };

  test("a login's values are sent once and kept nowhere; an untouched one is left out", async () => {
    const sent: Array<[SecurityLoginInput, string | undefined]> = [];
    const v = await setup({ logins: [login()] });
    Object.assign(api(), {
      // a hub that sends values back by mistake: they still go nowhere
      saveSecurityLogin: async (_p: string, i: SecurityLoginInput, id?: string) => (sent.push([i, id]), { ...login({ id: id ?? 'l2', label: i.label }), value: 's3cret-value' }),
    });
    const field = (type: string, n = 0) => v.all(`[role="dialog"] input[type="${type}"]`)[n];
    try {
      await v.click(v.button('Edit tenant-b'));
      expect(v.text()).toContain('A password is saved.');
      expect(v.text()).toContain('Saved: Cookie.');
      await v.click(v.button('Save'));
      expect(sent[0]).toEqual([{ label: 'tenant-b', hosts: ['app.acme.test'], username: 'b' }, 'l1']);

      await v.click(v.button('Edit tenant-b'));
      await v.click(v.button('Remove the saved password'));
      await v.click(v.button('Save'));
      expect(sent[1][0]).toHaveProperty('password', null);

      await v.click(v.button('Edit tenant-b'));
      await v.type(field('password'), 's3cret-pass');
      await v.click(v.button('Replace headers'));
      expect(v.all('[role="dialog"] input[type="password"]').every((i) => (i.getAttribute('autocomplete') ?? i.getAttribute('autoComplete')) === 'off')).toBe(true);
      await v.click(v.button('Save'));
      expect(sent).toHaveLength(2);
      expect(v.all('[role="alert"]').map((a) => a.textContent).join()).toContain('Give every header a value');
      await v.type(field('password', 1), 's3cret-value');
      await v.click(v.button('Save'));
      expect(sent[2]).toEqual([{ label: 'tenant-b', hosts: ['app.acme.test'], username: 'b', password: 's3cret-pass', headers: { Cookie: 's3cret-value' } }, 'l1']);
      const kept = document.body.outerHTML + [useProjectStore, useReviewRows, useHub].map((s) => JSON.stringify(s.getState())).join();
      expect(kept).not.toContain('s3cret');
    } finally {
      await v.unmount();
    }
  });

  test('removing a login asks first, and a read that began before does not bring it back', async () => {
    const gone: string[] = [];
    let answer!: (d: SecurityProjectDetail) => void;
    const v = await setup({ logins: [login()] });
    Object.assign(api(), {
      removeSecurityLogin: async (_p: string, id: string) => (gone.push(id), { ok: true }),
      securityProject: () => new Promise((r) => (answer = r)),
    });
    try {
      const { loadProject } = await import('../src/features/review/projects');
      const read = loadProject('p1');
      await v.click(v.button('Remove tenant-b'));
      expect(gone).toEqual([]);
      await v.click(v.all('[role="dialog"] button, [role="alertdialog"] button').find((b) => b.textContent === 'Remove')!);
      expect(gone).toEqual(['l1']);
      answer(detail({ logins: [login()] }));
      await read;
      await v.settle();
      expect(v.button('Edit tenant-b')).toBeUndefined();
    } finally {
      await v.unmount();
    }
  });

  test('members do not see the logins; the test inbox offers only accounts with mail', async () => {
    const project = { ...detail().project, inbox: '' };
    useHub.setState({ me: { role: 'member' } } as never);
    const v = await setup({ project, logins: [login()] });
    const sent: unknown[] = [];
    Object.assign(api(), { updateSecurityProject: async (_id: string, p: object) => (sent.push(p), { ...project, ...p, updatedAt: 2 }) });
    try {
      expect(v.text()).not.toContain('Role logins');
      expect(v.all('select option').map((o) => o.textContent)).toEqual(['None', 'me@mail.test']);
      const select = v.all('select')[0];
      const key = Object.keys(select).find((k) => k.startsWith('__reactProps$'))!;
      const { act } = await import('react');
      await act(async () => (select as unknown as Record<string, { onChange: (e: unknown) => void }>)[key].onChange({ target: { value: 'm1' } }));
      expect(sent).toEqual([{ inbox: 'm1', updatedAt: 1 }]);
      expect(useProjectStore.getState().details.p1.detail?.project.inbox).toBe('m1');
    } finally {
      useHub.setState({ me: undefined } as never);
      await v.unmount();
    }
  });

  test('an older hub without tests, retests, logins or an inbox shows none of those parts', async () => {
    const v = await setup({ surface: [surface('s1', ['GET /health', ''])], findings: [row()] });
    try {
      expect(v.text()).toContain('Brief');
      expect(v.text()).not.toContain('Role logins');
      expect(v.text()).not.toContain('Test inbox');
      await v.go('/security/p/p1?view=endpoints');
      expect(v.text()).not.toContain('ot tested');
      await v.go('/security/p/p1?view=findings');
      await v.click(v.all('ul[aria-label="Findings"] button')[0]);
      expect(v.text()).not.toContain('Retests');
    } finally {
      await v.unmount();
    }
  });

  test('an unusable scope, an offline device, an unknown project and an older hub say so', async () => {
    const { scopeWords } = await import('../src/features/review/ProjectPage');
    expect(scopeWords(scope({ expires: '2026-01-01' }), 'arch', '2026-12-22')).toEqual({ text: 'The scope expired on 2026-01-01.', warn: true });
    expect(scopeWords(scope({ state: 'bad', why: 'line 3 is not a list' }), 'arch')).toEqual({ text: 'scope.yaml cannot be used: line 3 is not a list', warn: true });
    expect(scopeWords(scope({ state: 'offline' }), 'macbook').text).toContain('macbook is offline');

    const missing = async () => Promise.reject(new ApiError(404, 'No such project'));
    Object.assign(api(), { securityProject: missing, securityProjects: async () => ({ items: [] }) });
    let v = await page();
    expect(v.text()).toContain('This project is not on the hub.');
    await v.unmount();
    resetProjects();
    Object.assign(api(), { securityProject: missing, securityProjects: missing });
    v = await page();
    expect(v.text()).toContain('This hub does not keep Security projects yet.');
    await v.unmount();
  });
});
