import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ConclaveClient } from '@conclave/core/client';
import { startTestEngine, until } from '../../../core/test/engine/harness';
import { startServer } from '../../../server/src/app';
import { surfaceSession } from '../../src/features/next/surface/shell/session';

const offer = { op: 'offer', offerId: 'mix', title: 'Mix', brief: 'Adjust gain', because: 'Compare gain', placement: 'inline' };
const spec = {
  v: 1, surfaceId: 'gain', catalogId: 'conclave:kit/1', placement: 'inline', title: 'Mix',
  fields: { gain: { type: 'number', min: 0, max: 10, writable: true } }, dataModel: { gain: 1 }, tellAgent: ['gain'],
  components: [
    { id: 'root', component: 'Group', children: ['slider', 'apply'] },
    { id: 'slider', component: 'Slider', label: 'Gain', value: { '@path': '/gain' } },
    { id: 'apply', component: 'Button', label: 'Apply', action: { event: { name: 'apply' } } },
  ],
  actions: { apply: { label: 'Apply', run: 'write', confirm: 'Write the mix?' } },
  runs: { write: { tool: 'Bash', on: 'action', input: { command: 'touch gain-{{gain}}' } } },
};

test('shell uses the real owner routes, flushes before Apply and never replays a stale action', async () => {
  const script = [[{ tool: 'ShowSurface', input: offer }], [{ text: 'Choose.' }], [{ tool: 'ShowSurface', input: { op: 'create', offerId: 'mix', spec } }], [{ text: 'Ready.' }]];
  const t = await startTestEngine({ script, approve: 'allow', overrides: { ui: { theme: 'system', next: true } } });
  const token = crypto.randomUUID();
  t.engine.config.update({ server: { ...t.engine.config.get().server, token } });
  const server = startServer(t.engine, { host: '127.0.0.1', port: 0 });
  try {
    const client = new ConclaveClient({ baseUrl: server.url, token });
    const { id } = await t.engine.createSession({ cwd: t.cwd, agent: 'coder' });
    const session = surfaceSession(client, id);
    const state = session.store.getState;
    await session.refresh();
    expect(state().unavailable).toBe(true);
    await client.updateSession(id, { chat: { adaptiveUi: true } });
    await session.refresh();
    expect(state().unavailable).toBe(true);
    await client.updateMe({ next: { look: 'next' } });
    await t.run(id, 'Compare gain');
    await session.refresh();
    expect(state().offers[0]?.offerId).toBe('mix');
    await session.decide('mix', true, state().offerRevision!);
    expect(await until(() => t.requests.length === 4 && !t.engine.runnerFor(id).busy)).toBe(true);
    await session.refresh();
    expect(state().offers).toHaveLength(0);
    const gain = () => state().surfaces[0]!;
    expect(gain().spec.surfaceId).toBe('gain');
    await session.commit(gain(), [{ field: 'gain', value: 99 }]);
    expect(state().error).toBeTruthy();
    await session.commit(gain(), [{ field: 'gain', value: 5 }]);
    expect(t.requests.length).toBe(4);
    expect(t.approvals).toHaveLength(0);
    await session.invoke(gain(), 'apply', () => false);
    expect(t.approvals).toHaveLength(0);
    const first = session.commit(gain(), [{ field: 'gain', value: 6 }]);
    const last = session.commit(gain(), [{ field: 'gain', value: 7 }]);
    const apply = session.invoke(gain(), 'apply', () => true);
    await Promise.all([first, last, apply, session.invoke(gain(), 'apply', () => true)]);
    expect(t.approvals).toHaveLength(1);
    expect(existsSync(join(t.cwd, 'gain-7'))).toBe(true);
    expect(t.requests).toHaveLength(4);
    await expect(client.request('GET', '/api/next/surface-templates')).rejects.toMatchObject({ status: 404 });
    await session.loadTemplates();
    expect(state().templates).toHaveLength(0);
    expect(state().error).toBeUndefined();
    await expect(client.request('GET', '/api/next/surface-templates')).rejects.toMatchObject({ status: 404 });
    await session.pin(gain(), 'My mix');
    const [pin] = state().templates;
    expect(pin?.pinned).toBe(true);
    expect(pin?.spec.runs).toBeUndefined();
    await t.engine.surfaces.show(id, { op: 'create', template: pin!.id, surfaceId: 'second', dataModel: { gain: 2 }, runs: spec.runs }, 'new');
    await session.refresh();
    expect(state().surfaces.find(s => s.spec.surfaceId === 'second')?.dataModel.gain).toBe(2);
    await session.changeTemplate(pin!, { pinned: false });
    expect(state().templates[0]?.pinned).toBe(false);
    const stale = state().surfaces.find(s => s.spec.surfaceId === 'gain')!;
    await t.engine.surfaces.input(id, 'gain', { baseRevision: stale.revision, changes: [{ field: 'gain', value: 9 }] });
    await session.invoke(stale, 'apply', () => true);
    expect(state().error).toBeTruthy();
    expect(state().surfaces.find(s => s.spec.surfaceId === 'gain')?.dataModel.gain).toBe(9);
    expect(t.approvals).toHaveLength(1);
    await session.close(gain());
    expect(state().surfaces.map(s => s.spec.surfaceId)).toEqual(['second']);
    session.dispose();
    expect(state().surfaces).toHaveLength(0);
  } finally {
    await server.stop();
    await t.close();
  }
}, 20_000);
