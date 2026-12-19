// Scripted provider inputs, not a model evaluation. No runtime code imports these fixtures.
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { SURFACE_CATALOG, type Component, type SurfaceSpec } from '@conclave/core/surface/spec';
import { startTestEngine, type Step } from '../../../core/test/engine/harness';
import { startServer } from '../../src/app';

const bind = (field: string) => ({ '@path': '/' + field });
const base = { v: 1, catalogId: SURFACE_CATALOG, placement: 'inline' } as const;
const apply: Component = { id: 'apply', component: 'Button', label: 'Apply', action: { event: { name: 'apply' } } };
const submit = { apply: { label: 'Apply', submit: true } };
const run = { apply: { label: 'Apply', run: 'export', intent: 'primary' } } as const;

function compositions(cwd: string): Record<string, SurfaceSpec> {
  const asset = (name: string) => {
    const path = join(cwd, name);
    copyFileSync(join(import.meta.dir, '../../../web/src/mock/images', name), path);
    return { src: { path } };
  };
  return {
    photo: {
      ...base, surfaceId: 'photo', title: 'Snow light', need: 'Let me tune the fox image before exporting a copy.',
      assets: asset('fox-snow-1.png'),
      fields: {
        saturation: { type: 'number', min: 0, max: 200, step: 5, unit: '%', writable: true },
        contrast: { type: 'number', min: 50, max: 150, step: 5, unit: '%', writable: true },
        result: { type: 'media' },
      },
      dataModel: { saturation: 100, contrast: 100 }, tellAgent: ['saturation', 'contrast'],
      components: [
        { id: 'root', component: 'Split', children: ['preview', 'controls'] },
        { id: 'preview', component: 'Compare', before: 'src', after: 'src', mode: 'wipe', adjust: { saturate: bind('saturation'), contrast: bind('contrast') } },
        { id: 'controls', component: 'Group', children: ['color', 'contrast', 'apply'] },
        { id: 'color', component: 'Slider', label: 'Saturation', value: bind('saturation') },
        { id: 'contrast', component: 'Dial', label: 'Contrast', value: bind('contrast') }, apply,
      ],
      actions: run,
      runs: { export: { tool: 'Bash', on: 'action', output: { field: 'result', kind: 'image' },
        input: { command: 'ffmpeg -v error -i {{asset:src}} -vf eq=saturation={{saturation|pct}}:contrast={{contrast|pct}} -frames:v 1 {{out:png}}' } } },
    },
    video: {
      ...base, surfaceId: 'video', title: 'Chart cut', need: 'Give me trim controls for this chart clip.',
      assets: asset('chart-growth.webm'),
      fields: { trim: { type: 'range', writable: true, min: 0, max: 3.4, minGap: 0.5, step: 0.1, unit: 's' }, result: { type: 'media' } },
      dataModel: { trim: [0, 3] },
      components: [
        { id: 'root', component: 'Group', children: ['preview', 'window', 'apply'] },
        { id: 'preview', component: 'Video', source: 'src', timeline: true, adjust: { trim: bind('trim') } },
        { id: 'window', component: 'Range', label: 'Keep interval', handleLabels: ['Start', 'End'], value: bind('trim') }, apply,
      ],
      actions: run,
      runs: { export: { tool: 'Bash', on: 'action', output: { field: 'result', kind: 'video' },
        input: { command: 'ffmpeg -v error -i {{asset:src}} -ss {{trim.0}} -to {{trim.1}} -an -c:v libvpx-vp9 -threads 1 {{out:webm}}' } } },
    },
    board: {
      ...base, surfaceId: 'board', title: 'Evidence review', need: 'Build a board to triage the reported issues.', placement: 'panel',
      fields: { cards: { type: 'records', key: 'id' }, chain: { type: 'boolean', writable: true } },
      dataModel: { chain: true, cards: [
        { id: 'a', title: 'Filename review', lane: 'new' }, { id: 'b', title: 'Missing trace', lane: 'open' }, { id: 'c', title: 'Log checked', lane: 'done' },
      ] },
      components: [
        { id: 'root', component: 'Group', children: ['issues', 'evidence', 'links', 'graph', 'apply'] },
        { id: 'issues', component: 'Board', cards: bind('cards'), groupBy: 'lane', lanes: [
          { id: 'new', label: 'Unreviewed' }, { id: 'open', label: 'Needs evidence' }, { id: 'done', label: 'Reviewed' },
        ] },
        { id: 'evidence', component: 'Sheet', triggerLabel: 'Evidence', children: ['rows'] },
        { id: 'rows', component: 'Table', rows: bind('cards'), columns: ['title', 'lane'] },
        { id: 'links', component: 'Toggle', label: 'Show proposed chain', value: bind('chain') },
        { id: 'graph', component: 'Graph', layout: 'chain', visibleWhen: { ...bind('chain'), equals: true },
          nodes: ['CWE-20', 'CWE-22', 'CWE-73'].map(id => ({ id, label: id })),
          edges: [{ source: 'CWE-20', target: 'CWE-22' }, { source: 'CWE-22', target: 'CWE-73' }] }, apply,
      ], actions: submit,
    },
    build: {
      ...base, surfaceId: 'build', title: 'Build watch', need: 'Show live build status and let me pause log updates.',
      fields: { done: { type: 'number', min: 0, max: 3 }, lines: { type: 'records', key: 'id' }, paused: { type: 'boolean', writable: true } },
      dataModel: { done: 1, lines: [{ id: '1', message: 'Compiled' }], paused: false },
      components: [
        { id: 'root', component: 'Group', children: ['jobs', 'pause', 'tail', 'apply'] },
        { id: 'jobs', component: 'Progress', done: bind('done'), total: 3, phase: 'Checks' },
        { id: 'pause', component: 'Toggle', label: 'Pause log', value: bind('paused') },
        { id: 'tail', component: 'Log', stream: bind('lines'), paused: bind('paused') }, apply,
      ], actions: submit,
    },
    budget: {
      ...base, surfaceId: 'budget', title: 'Savings target', need: 'Let me set a savings target against recent deposits.',
      fields: { target: { type: 'number', min: 0, max: 1000, step: 25, writable: true } }, dataModel: { target: 400 },
      components: [
        { id: 'root', component: 'Group', children: ['history', 'amount', 'goal', 'apply'] },
        { id: 'history', component: 'Chart', kind: 'bar', x: 'month', y: 'usd', rows: [{ month: 'May', usd: 250 }, { month: 'Jun', usd: 350 }] },
        { id: 'amount', component: 'Number', label: 'Monthly target', value: bind('target') },
        { id: 'goal', component: 'Metric', label: 'Goal', unit: 'USD', value: bind('target') }, apply,
      ], actions: submit,
    },
    glossary: {
      ...base, surfaceId: 'glossary', title: 'Glossary entry', need: 'Give me a form to edit the translated term.',
      fields: { term: { type: 'string', maxLength: 80, writable: true },
        language: { type: 'enum', writable: true, options: [{ id: 'es', label: 'Spanish' }, { id: 'fr', label: 'French' }] } },
      dataModel: { term: 'Nieve', language: 'es' },
      components: [
        { id: 'root', component: 'Group', children: ['lang', 'edit', 'copy', 'apply'] },
        { id: 'lang', component: 'Segmented', label: 'Language', value: bind('language') },
        { id: 'edit', component: 'TextField', label: 'Translation', value: bind('term') },
        { id: 'copy', component: 'Text', text: bind('term') }, apply,
      ], actions: submit,
    },
  };
}

export async function surfaceHub(webDir?: string) {
  const script: Step[] = [];
  const t = await startTestEngine({ script, approve: 'allow', overrides: { ui: { theme: 'system', next: true, onboarded: true } } });
  const e = t.engine;
  const owner = crypto.randomUUID();
  e.config.update({ server: { ...e.config.get().server, token: owner } });
  const server = startServer(e, { host: '127.0.0.1', port: 0, webDir });
  const specs = compositions(t.cwd);
  const request = (path: string, body?: unknown, method = body ? 'POST' : 'GET', token: string = owner) =>
    fetch(server.url + '/api/' + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  async function session() {
    const { id } = await e.createSession({ cwd: t.cwd, agent: 'coder', chat: { adaptiveUi: true } });
    e.runnerFor(id).noteDelayMs = 10;
    return id;
  }
  async function offer(id: string, spec: SurfaceSpec, decline = false, prompt = spec.need!) {
    const { surfaceId: offerId, title, placement, need } = spec;
    script.push([{ tool: 'ShowSurface', input: { op: 'offer', offerId, title, placement, brief: need, because: need } }], [{ text: 'Choose whether to open the controls.' }]);
    if (!decline) script.push([{ tool: 'ShowSurface', input: { op: 'create', offerId, spec } }], [{ text: 'Controls ready.' }]);
    await t.run(id, prompt);
  }
  return { t, specs, session, offer, request, owner, reply: (text: string) => script.push([{ text }]), url: server.url, async close() { await server.stop(); await t.close(); } };
}
