import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { validateSurface, type SurfaceSnapshot } from '@conclave/core/surface/spec';
import { SurfaceStore } from '@conclave/core/surface/store.ts';
import { until, toolResults } from '../../core/test/engine/harness';
import { surfaceHub } from './fixtures/surface-compositions';
import { openWs } from './helpers';

test('six ShowSurface compositions: quiet edits, structural replay, durable snapshot and private pins', async () => {
  const hub = await surfaceHub();
  const { t, specs, request } = hub;
  const e = t.engine;
  const sockets: Awaited<ReturnType<typeof openWs>>[] = [];
  try {
    expect((await request('me', { next: { look: 'next' } }, 'PATCH')).status).toBe(200);
    const id = await hub.session();
    const session = 'sessions/' + id;
    const surfaces = session + '/surfaces';
    const snapshot = async (): Promise<SurfaceSnapshot> => (await request(surfaces)).json();
    const pins = 'next/surface-templates';
    const password = crypto.randomUUID();
    expect((await request('people', { name: 'reader', password })).status).toBe(200);
    const member = (await (await request('login', { account: 'reader', password, name: 'tablet' }, 'POST', '')).json()).token;
    expect(member).toBeString();
    expect((await request('me', undefined, 'GET', member)).status).toBe(200);
    async function connect(token: string) {
      const socket = await openWs(hub.url.replace('http:', 'ws:') + '/api/ws?token=' + token);
      sockets.push(socket);
      await socket.next(f => f.type === 'hello');
      return socket;
    }
    const live = await connect(hub.owner);
    const reader = await connect(member);
    const seq = e.bus.currentSeq;
    const edits: Record<string, [string, unknown]> = {
      photo: ['saturation', 75], video: ['trim', [0.5, 2]], board: ['chain', false],
      build: ['paused', true], budget: ['target', 525], glossary: ['term', 'Neige'],
    };
    expect(Object.keys(specs)).toEqual(Object.keys(edits));
    for (const [sid, spec] of Object.entries(specs)) {
      expect(validateSurface(spec)).toEqual({ ok: true, spec });
      const count = t.requests.length;
      await hub.offer(id, spec);
      const offer = session + '/surface-offers/' + sid;
      expect((await snapshot()).offers.map(o => o.offerId)).toEqual([sid]);
      expect((await request(offer, { accept: true }, 'POST', member)).status).toBe(404);
      await expect(e.surfaces.show(id, { op: 'create', offerId: sid, spec }, 'unaccepted')).rejects.toThrow('Offer it first');
      expect((await request(offer, { accept: true })).status).toBe(200);
      expect(await until(() => t.requests.length === count + 4 && !e.runnerFor(id).busy)).toBe(true);
      expect(t.requests[count + 2]).toContain('accepted surface offer ' + sid);
      const state = (await snapshot()).surfaces.find(s => s.spec.surfaceId === sid)!;
      expect(state.spec).toEqual(spec);
      const input = surfaces + '/' + sid + '/input';
      const [field, value] = edits[sid];
      const change = { baseRevision: state.revision, changes: [{ field, value }] };
      expect((await request(input, change, 'POST', member)).status).toBe(404);
      expect((await request(input, change)).status).toBe(200);
      expect((await request(input, { baseRevision: state.revision, invoke: 'apply' })).status).toBe(409);
      expect(t.requests).toHaveLength(count + 4);
    }
    expect(toolResults(e, id).filter(r => r.name === 'ShowSurface' && !r.isError)).toHaveLength(12);
    const layout = { labels: { edit: 'Preferred translation' } };
    const term = surfaces + '/glossary';
    expect((await request(term + '/layout', layout, 'PATCH')).status).toBe(200);
    await e.surfaces.show(id, { op: 'components', surfaceId: 'glossary', components: [
      { id: 'copy', component: 'Text', text: { '@path': '/term' }, label: 'Preview' },
    ] }, 'change');
    await e.surfaces.show(id, { op: 'update', surfaceId: 'build', patch: [
      { op: 'replace', path: '/done', value: 2 }, { op: 'add', path: '/lines/-', value: { id: '2', message: 'Tests passed' } },
    ] }, 'progress');
    const saved = await snapshot();
    expect(saved.offers).toEqual([]);
    expect(saved.surfaces).toHaveLength(6);
    for (const state of saved.surfaces) {
      const [field, value] = edits[state.spec.surfaceId];
      expect(state.dataModel[field]).toEqual(value);
    }
    expect(saved.surfaces[3].dataModel).toMatchObject({ done: 2, lines: [{ id: '1', message: 'Compiled' }, { id: '2', message: 'Tests passed' }] });
    expect(saved.surfaces[5].layout).toEqual(layout);
    expect(saved.surfaces[5].spec.components?.find(c => c.id === 'copy')?.label).toBe('Preview');
    const pin = { sessionId: id, surfaceId: 'glossary', name: 'Translations', pin: true };
    const template = await (await request(pins, pin)).json();
    expect(template.pinned).toBe(true);
    expect(JSON.stringify(template)).not.toContain('Neige');
    const fresh = new SurfaceStore(e);
    expect(fresh.snapshot(id)).toEqual(saved);
    expect(fresh.templates()).toEqual([template]);
    const db = new Database(e.config.paths.db, { readonly: true });
    try {
      const row = db.query<{ value: string }, [string]>('SELECT value FROM kv WHERE key = ?').get('surfaces:' + id);
      expect(JSON.parse(row!.value).surfaces).toEqual(saved.surfaces);
    } finally { db.close(); }
    const reuse = { op: 'create', template: template.id, surfaceId: 'again', dataModel: { term: 'Lune', language: 'fr' } };
    const other = await hub.session();
    await e.surfaces.show(other, reuse, 'reuse');
    expect(fresh.snapshot(other).surfaces[0]).toMatchObject({ layout, dataModel: reuse.dataModel });
    const pinPath = pins + '/' + template.id + '?sessionId=' + id;
    const denied: [string, string, unknown?][] = [
      ['GET', surfaces], ['GET', surfaces + '/photo/assets/src'], ['GET', 'next/surface-catalog?sessionId=' + id],
      ['PATCH', term + '/layout', { hidden: ['edit'] }], ['DELETE', term],
      ['POST', term + '/input', { baseRevision: saved.surfaces[5].revision, invoke: 'apply' }],
      ['POST', pins, pin], ['PATCH', pinPath, { pinned: false }], ['DELETE', pinPath],
    ];
    for (const [method, path, body] of denied) expect((await request(path, body, method, member)).status).toBe(404);
    expect((await request(pinPath, { pinned: false }, 'PATCH')).status).toBe(200);
    await expect(e.surfaces.show(other, { ...reuse, surfaceId: 'third' }, 'unpin')).rejects.toThrow('Unknown pinned');
    expect(await snapshot()).toEqual(saved);
    expect(t.requests).toHaveLength(24);
    expect(t.approvals).toEqual([]);
    expect(t.rejected).toEqual([]);

    // A pong fences preceding replay frames, including the negative member check.
    async function events(socket: typeof live, replay = false) {
      if (replay) socket.ws.send(JSON.stringify({ type: 'since', seq }));
      socket.ws.send(JSON.stringify({ type: 'ping' }));
      await socket.next(f => f.type === 'pong');
      expect(socket.frames.some(f => f.type === 'resync')).toBe(false);
      return socket.frames.filter(f => f.type === 'surface.updated' && f.sessionId === id);
    }
    const all = await events(live);
    expect(all.map(f => f.op)).toEqual([...Object.keys(specs).flatMap(() => ['offer', 'offer.closed', 'create', 'input']), 'layout', 'components', 'update']);
    expect(await events(reader)).toEqual([]);
    const replay = await events(await connect(hub.owner), true);
    expect(replay).toEqual(all.filter(f => !['input', 'update'].includes(f.op)));
    expect(await events(await connect(member), true)).toEqual([]);
    expect((await request(session, { chat: { adaptiveUi: false } }, 'PATCH')).status).toBe(200);
    expect((await request(surfaces)).status).toBe(404);
    expect(await events(await connect(hub.owner), true)).toEqual([]);
  } finally {
    for (const socket of sockets) socket.close();
    await hub.close();
  }
}, 30000);
