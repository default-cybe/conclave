import { describe, expect, test, spyOn } from 'bun:test';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { ConclaveClient } from '@conclave/core/client/index.ts';
import { CliproxyManager } from '../src/cliproxy';
import { Management } from '../src/cliproxy/management';
import { atomicCatalogFile, modelTemplate, ownerCatalogExtra, readModelExtras, validateModelExtra, withExtras, writeModelExtras, type Catalog } from '../src/cliproxy/catalog';
import { createFakeEngine } from './fake-engine';
import { startHub } from './helpers';

const template = { id: 'template', display_name: 'Template', context_length: 1000, supportedInputModalities: ['text', 'image'], thinking: { levels: ['low'] } };
const entry = { id: 'next', vendor: 'codex-pro', like: 'template' };
const base = (): Catalog => ({ claude: [], 'codex-free': [], 'codex-plus': [], 'codex-team': [], 'codex-pro': [structuredClone(template)] });

/** No CPA executable, accounts files, tokens or vendor network. Management requests are mocked in process. */
function setup() {
  const engine = createFakeEngine({ models: { cliproxy: { mode: 'builtin' } } } as any);
  const calls: Array<{ method: string; path: string; body: any }> = [];
  let failPut = false;
  let failProbe = false;
  let missingVerify = false;
  let putGate: Promise<void> = Promise.resolve();
  const f = (async (url: any, init: RequestInit) => {
    await (new URL(String(url)).pathname.endsWith('/config/models/catalog') ? putGate : undefined);
    const path = new URL(String(url)).pathname;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init.method!, path, body });
    if (path.endsWith('/credentials')) return Response.json({ files: [] });
    if (path.endsWith('/credentials/verify')) {
      if (missingVerify) return new Response('404 page not found', { status: 404 });
      return Response.json({ status: failProbe ? 'error' : 'ok', verified: !failProbe }, { status: failProbe ? 502 : 200 });
    }
    if (path.endsWith('/config/models/catalog')) return Response.json({}, { status: failPut ? 500 : 200 });
    throw new Error(`Unexpected call ${path}`);
  }) as typeof fetch;
  const manager = new CliproxyManager({ engine, fetch: f, catalogUrls: [] });
  fs.mkdirSync(manager.files.dir, { recursive: true });
  const internal = manager as any;
  internal.mgmt = new Management('http://fake.invalid', 'test-only', f);
  internal.catalog.base = base();
  internal.catalog.baseAt = Date.now();
  internal.raw = [{ name: 'one.json', provider: 'codex', planType: 'pro' }];
  internal.creds.set('one.json', { models: [{ id: 'template' }] });
  internal.afterCatalog = async () => {};
  return { manager, internal, calls, failPut: () => { failPut = true; }, failProbe: () => { failProbe = true; }, missingVerify: () => { missingVerify = true; },
    holdPut: () => { let release!: () => void; putGate = new Promise<void>((r) => { release = r; }); return release; }, close: () => engine.cleanup() };
}

describe('model extras trust boundary', () => {
  test('bounded ids, existing route, same-route template and conservative capabilities', () => {
    for (const patch of [
      { id: '../next' }, { id: 'x'.repeat(129) }, { vendor: 'not-a-route' }, { like: 'missing' },
      { contextWindow: 1001 }, { contextWindow: 1.5 }, { contextWindow: Number.MAX_SAFE_INTEGER + 1 },
      { tools: true }, { vision: 'yes' }, { name: 'bad\nname' },
    ]) expect(() => validateModelExtra({ ...entry, ...patch }, base())).toThrow();
    expect(() => validateModelExtra({ ...entry, vendor: 'claude' }, base())).toThrow();
    const e = validateModelExtra({ ...entry, contextWindow: 500, vision: false, reasoning: false }, base());
    const merged = withExtras(base(), [ownerCatalogExtra(e, base())]).catalog['codex-pro'][1];
    expect(merged.context_length).toBe(500);
    expect(merged.supportedInputModalities).toEqual(['text']);
    expect(merged.thinking).toBeUndefined();
    expect(merged).not.toHaveProperty('tools');
    expect(modelTemplate('codex-pro', template)).toMatchObject({ vision: true, reasoning: true, tools: false });
    expect(modelTemplate('codex-pro', { ...template, tools: true }).tools).toBe(false);
    expect(() => ownerCatalogExtra(validateModelExtra({ ...entry, tools: true }, base()), base())).toThrow('tools cannot expand');
  });

  test('Gemini context is inputTokenLimit: read from it, and a copy only restricts fields the template has', () => {
    const gemini = { id: 'gem', inputTokenLimit: 1048576 };
    const g: Catalog = { gemini: [gemini as any] };
    expect(modelTemplate('gemini', gemini)).toMatchObject({ contextWindow: 1048576, vision: false, reasoning: false, tools: false });
    expect(() => validateModelExtra({ id: 'g2', vendor: 'gemini', like: 'gem', contextWindow: 1048577 }, g)).toThrow('cannot exceed');
    const copy = withExtras(g, [ownerCatalogExtra(validateModelExtra({ id: 'g2', vendor: 'gemini', like: 'gem', contextWindow: 200000 }, g), g)]).catalog.gemini[1];
    expect(copy).toMatchObject({ id: 'g2', inputTokenLimit: 200000 });
    expect(copy).not.toHaveProperty('context_length');
    const b = base();
    const both = withExtras(b, [ownerCatalogExtra(validateModelExtra({ id: 'g3', vendor: 'codex-pro', like: 'template', contextWindow: 400 }, b), b)]).catalog['codex-pro'][1];
    expect(both.context_length).toBe(400);
    expect(both).not.toHaveProperty('inputTokenLimit');
    expect(both).toMatchObject({ id: 'g3', context_length: 400, supportedInputModalities: ['text', 'image'] });
  });

  test('upstream then live then Conclave then owner precedence, deduped by section/id', () => {
    const upstream = base();
    upstream['codex-pro'].push({ id: 'official', display_name: 'Upstream' } as any);
    const automatic = withExtras(upstream, [
      { section: 'codex-pro', id: 'official', name: 'Live' },
      { section: 'codex-pro', id: 'live', name: 'Live' },
      { section: 'codex-pro', id: 'live', name: 'Conclave' },
    ]);
    const merged = withExtras(automatic.catalog, [ownerCatalogExtra({ ...entry, id: 'live', name: 'Owner' }, upstream), ownerCatalogExtra(entry, upstream)]);
    expect(merged.catalog['codex-pro'].map((m) => m.display_name)).toEqual(['Template', 'Upstream', 'Live', 'next']);
    expect(merged.added.map((e) => e.id)).toEqual(['next']);
    expect(upstream['codex-pro']).toHaveLength(2);
  });

  test('atomic interrupted rename leaves old persisted bytes and removes its temp file', () => {
    const t = setup();
    try {
      writeModelExtras(t.manager.files.dir, [entry]);
      const path = join(t.manager.files.dir, 'models.extra.json');
      const before = fs.readFileSync(path, 'utf8');
      const rename = spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('interrupted before rename'); });
      try { expect(() => atomicCatalogFile(path, '[]')).toThrow('interrupted'); }
      finally { rename.mockRestore(); }
      expect(fs.readFileSync(path, 'utf8')).toBe(before);
      expect(fs.readdirSync(t.manager.files.dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
      expect(readModelExtras(t.manager.files.dir)).toEqual([entry]);
    } finally { t.close(); }
  });
});

describe('model extras service', () => {
  for (const source of ['upstream', 'models', 'own', 'manual', 'served'] as const) {
    const occupy = (t: ReturnType<typeof setup>) => {
      if (source === 'upstream') t.internal.catalog.base.claude.push({ id: entry.id });
      else if (source === 'manual') writeModelExtras(t.manager.files.dir, [{ ...entry, vendor: 'claude' }]);
      else if (source === 'served') t.internal.modelIds = [{ id: entry.id }];
      else t.internal.creds.set('other.json', { [source]: [{ id: entry.id }] });
    };

    test(`${source} duplicate across providers fails before network or disk changes`, async () => {
      const t = setup();
      try {
        occupy(t);
        const files = fs.readdirSync(t.manager.files.dir);
        const before = files.map((n) => fs.readFileSync(join(t.manager.files.dir, n), 'utf8'));
        expect(t.manager.modelExtras().existingIds).toEqual(['next', 'template']);
        await expect(t.manager.addModelExtra(entry)).rejects.toThrow('already exists');
        expect(t.calls).toEqual([]);
        expect(fs.readdirSync(t.manager.files.dir)).toEqual(files);
        expect(files.map((n) => fs.readFileSync(join(t.manager.files.dir, n), 'utf8'))).toEqual(before);
      } finally { t.close(); }
    });

    for (const wait of [false, true]) test(`${source} duplicate appearing during ${wait ? 'catalog wait' : 'probe'} fails without save`, async () => {
      const t = setup();
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const probe = spyOn(t.internal.mgmt, 'verifyModel').mockImplementation(async () => {
        if (wait) t.internal.catalogRun = gate.then(() => occupy(t));
        else occupy(t);
        release();
        return true;
      });
      try {
        await expect(t.manager.addModelExtra(entry)).rejects.toThrow('already exists');
        expect(probe).toHaveBeenCalledTimes(1);
        expect(t.calls).toEqual([]);
        expect(fs.readdirSync(t.manager.files.dir)).toEqual(source === 'manual' ? ['models.extra.json'] : []);
        expect(readModelExtras(t.manager.files.dir)).toEqual(source === 'manual' ? [{ ...entry, vendor: 'claude' }] : []);
      } finally { probe.mockRestore(); t.close(); }
    });
  }

  for (const corruption of ['json', 'shape', 'read'] as const) test(`${corruption} extras failure: non-strict sync keeps plan lists, strict preserves corruption`, async () => {
    const t = setup();
    try {
      const path = join(t.manager.files.dir, 'models.extra.json');
      if (corruption === 'read') fs.mkdirSync(path);
      else fs.writeFileSync(path, corruption === 'json' ? '{broken' : '{}');
      t.internal.creds.get('one.json').own = [{ id: 'plan-only' }];
      await t.internal.mgmt.detect();
      await t.manager.syncCatalog();
      expect(JSON.parse(fs.readFileSync(t.internal.catalog.path, 'utf8'))['codex-pro'].some((m: any) => m.id === 'plan-only')).toBe(true);
      t.calls.length = 0;
      await expect(t.manager.syncCatalog(false, true)).rejects.toThrow('models.extra.json');
      await expect(t.manager.addModelExtra(entry)).rejects.toThrow();
      await expect(t.manager.removeModelExtra(entry.vendor, entry.id)).rejects.toThrow();
      expect(t.calls).toEqual([]);
      if (corruption === 'read') expect(fs.statSync(path).isDirectory()).toBe(true);
      else expect(fs.readFileSync(path, 'utf8')).toBe(corruption === 'json' ? '{broken' : '{}');
    } finally { t.close(); }
  });

  test('GET uses only cached data; saves probe afresh, persist, reload and remove', async () => {
    const t = setup();
    try {
      expect(t.manager.modelExtras()).toMatchObject({ extras: [], templates: [{ id: 'template', vendor: 'codex-pro' }] });
      expect(t.calls).toEqual([]);
      const result = await t.manager.addModelExtra(entry);
      expect(result.extras).toEqual([entry]);
      expect(t.calls.filter((c) => c.path.endsWith('/credentials/verify'))).toHaveLength(1);
      expect(t.calls.find((c) => c.path.endsWith('/credentials/verify'))?.body).toEqual({ name: 'one.json', model: 'next' });
      expect(readModelExtras(t.manager.files.dir)).toEqual([entry]);
      expect(t.manager.modelExtras().templates.some((m) => m.id === 'next')).toBe(false);
      await t.manager.removeModelExtra('codex-pro', 'next');
      expect(readModelExtras(t.manager.files.dir)).toEqual([]);
    } finally { t.close(); }
  });

  test('Gemini CLI uses its own catalog route, not the Antigravity UI grouping', async () => {
    const t = setup();
    try {
      t.internal.catalog.base['gemini-cli'] = [structuredClone(template)];
      t.internal.raw.push({ name: 'gemini.json', provider: 'gemini-cli' });
      expect((await t.manager.addModelExtra({ ...entry, vendor: 'gemini-cli' })).extras).toEqual([{ ...entry, vendor: 'gemini-cli' }]);
      expect(t.calls.find((c) => c.path.endsWith('/credentials/verify'))?.body.name).toBe('gemini.json');
      await expect(t.manager.addModelExtra({ ...entry, id: 'another', vendor: 'antigravity' })).rejects.toThrow('No signed-in account');
    } finally { t.close(); }
  });

  test('live id-only entries never become capability templates when upstream metadata is cached', async () => {
    const t = setup();
    try {
      t.internal.creds.get('one.json').models.push({ id: 'live-only' });
      expect(t.manager.modelExtras().templates.some((m) => m.id === 'live-only')).toBe(false);
      await expect(t.manager.addModelExtra({ ...entry, like: 'live-only' })).rejects.toThrow('template in the same model route');
      expect(t.calls).toEqual([]);
      t.internal.catalog.base = undefined;
      expect(t.manager.modelExtras().templates).toEqual([]);
      expect(t.manager.modelExtras().existingIds).toContain('live-only');
      expect(t.calls).toEqual([]);
    } finally { t.close(); }
  });

  test('failed fresh save probe leaves disk and active catalog untouched', async () => {
    const t = setup();
    try {
      t.failProbe();
      await expect(t.manager.addModelExtra(entry)).rejects.toThrow('probe failed');
      expect(readModelExtras(t.manager.files.dir)).toEqual([]);
      expect(t.calls.some((c) => c.method === 'PUT')).toBe(false);
    } finally { t.close(); }
  });

  test('failed PUT preserves old hash path and bytes, and rolls back owner extras', async () => {
    const t = setup();
    try {
      await t.manager.addModelExtra(entry);
      const oldPath = t.internal.catalog.path;
      const oldBytes = fs.readFileSync(oldPath, 'utf8');
      t.failPut();
      await expect(t.manager.addModelExtra({ ...entry, id: 'second' })).rejects.toThrow('previous catalog is unchanged');
      expect(t.internal.catalog.path).toBe(oldPath);
      expect(fs.readFileSync(oldPath, 'utf8')).toBe(oldBytes);
      expect(readModelExtras(t.manager.files.dir)).toEqual([entry]);
    } finally { t.close(); }
  });

  test('upstream capability reductions keep saved overrides without expanding them or blocking deletion', async () => {
    const t = setup();
    try {
      await t.manager.addModelExtra({ ...entry, contextWindow: 800 });
      await t.manager.addModelExtra({ ...entry, id: 'second', contextWindow: 800 });
      t.internal.catalog.base['codex-pro'][0].context_length = 100;
      await t.manager.syncCatalog();
      expect(readModelExtras(t.manager.files.dir)).toHaveLength(2);
      expect(JSON.parse(fs.readFileSync(t.internal.catalog.path, 'utf8'))['codex-pro'].map((m: any) => m.id)).toEqual(['template']);
      expect((await t.manager.removeModelExtra('codex-pro', 'next')).extras.map((e) => e.id)).toEqual(['second']);
    } finally { t.close(); }
  });

  test('upstream additions replace and drop an owner override on next merge', async () => {
    const t = setup();
    try {
      await t.manager.addModelExtra(entry);
      t.internal.catalog.base['codex-pro'].push({ id: 'next', display_name: 'Official next' });
      await t.manager.syncCatalog();
      expect(readModelExtras(t.manager.files.dir)).toEqual([]);
      const merged = JSON.parse(fs.readFileSync(t.internal.catalog.path, 'utf8'))['codex-pro'];
      expect(merged.filter((m: any) => m.id === 'next')).toEqual([{ id: 'next', display_name: 'Official next' }]);
    } finally { t.close(); }
  });

  test('builtin-only, no account, bad input and failed probes are explicit', async () => {
    const t = setup();
    try {
      await expect(t.manager.addModelExtra({ ...entry, id: '../bad' })).rejects.toThrow('Invalid model id');
      expect(t.calls).toEqual([]);
      t.internal.raw = [];
      await expect(t.manager.addModelExtra(entry)).rejects.toThrow('No signed-in account');
      t.internal.mode = () => 'external';
      await expect(t.manager.addModelExtra(entry)).rejects.toThrow('builtin-only');
    } finally { t.close(); }
  });

  test('missing verify requires an update and never sends direct inference', async () => {
    const t = setup();
    const requests: any[] = [];
    const wire = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
      expect(new URL(req.url).pathname).toBe('/v1/chat/completions');
      requests.push(await req.json());
      return new Response('data: {"id":"probe","choices":[{"delta":{"content":"ok"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    } });
    try {
      t.missingVerify();
      t.internal.raw[0].prefix = 'own';
      t.internal.raw.push({ name: 'two.json', provider: 'codex', planType: 'pro', prefix: 'other' });
      t.internal.root = `http://127.0.0.1:${wire.port}`;
      t.internal.clientKey = () => 'test-only';
      const error = await t.manager.addModelExtra(entry).catch((e) => e);
      expect(error.status).toBe(409);
      expect(error.message).toBe('Update CLIProxyAPI in Settings first (needs 8.0.64 or newer)');
      expect(requests).toEqual([]);
      expect(fs.readdirSync(t.manager.files.dir)).toEqual([]);
    } finally { wire.stop(true); t.close(); }
  });

  test('missing verify never guesses a wire for other routes, even with one account', async () => {
    const t = setup();
    try {
      t.missingVerify();
      t.internal.root = 'http://127.0.0.1:9';
      t.internal.clientKey = () => 'test-only';
      for (const vendor of ['gemini-cli', 'antigravity', 'kimi', 'iflow']) {
        t.internal.catalog.base[vendor] = [structuredClone(template)];
        t.internal.raw.push({ name: `${vendor}.json`, provider: vendor });
        await expect(t.manager.addModelExtra({ ...entry, vendor })).rejects.toThrow('Update CLIProxyAPI in Settings first (needs 8.0.64 or newer)');
      }
      expect(t.calls.filter((c) => !c.path.endsWith('/credentials/verify') && !c.path.endsWith('/credentials'))).toEqual([]);
    } finally { t.close(); }
  });

  test('a sync pruning upstream A while B is saved cannot erase B, and a failed publish loses nothing', async () => {
    const t = setup();
    try {
      await t.manager.addModelExtra(entry); // A
      t.internal.catalog.base['codex-pro'].push({ id: 'next' });
      const release = t.holdPut();
      const syncing = t.internal.syncCatalog();
      await new Promise((r) => setTimeout(r, 20));
      const saving = t.manager.addModelExtra({ ...entry, id: 'second', like: 'next' }); // B
      let settled = false;
      void saving.then(() => { settled = true; }, () => { settled = true; });
      await new Promise((r) => setTimeout(r, 20));
      expect(settled).toBe(false);
      release();
      await syncing;
      expect((await saving).extras.map((e) => e.id)).toEqual(['second']);
      expect(readModelExtras(t.manager.files.dir).map((e) => e.id)).toEqual(['second']);
      // Now a failed strict publish: the removed override comes back.
      await t.manager.removeModelExtra('codex-pro', 'second');
      await t.manager.addModelExtra({ ...entry, id: 'third', like: 'template' });
      t.failPut();
      // Removing the last override takes the restore path; a failed restore rolls back too.
      await expect(t.manager.removeModelExtra('codex-pro', 'third')).rejects.toThrow('Could not restore the upstream model catalog');
      expect(readModelExtras(t.manager.files.dir).map((e) => e.id)).toEqual(['third']);
    } finally { t.close(); }
  });

  test('missing verify requires an update, never treats a missing account as a missing route', async () => {
    const t = setup();
    try {
      t.missingVerify();
      t.internal.raw.push({ name: 'two.json', provider: 'codex', planType: 'pro' });
      await expect(t.manager.addModelExtra(entry)).rejects.toThrow('Update CLIProxyAPI in Settings first (needs 8.0.64 or newer)');
      const f = (async (url: any) => new URL(String(url)).pathname.endsWith('/credentials') ? Response.json({ files: [] }) : Response.json({ error: 'auth file not found' }, { status: 404 })) as typeof fetch;
      await expect(new Management('http://fake.invalid', 'test-only', f).verifyModel('missing', 'next')).rejects.toThrow('probe failed');
    } finally { t.close(); }
  });
});

test('shared client sends the exact extras contract and escapes both delete segments', async () => {
  const calls: Array<[string, string, unknown]> = [];
  const client = new ConclaveClient({ baseUrl: 'http://test.invalid', fetch: (async (url: any, init: RequestInit) => {
    calls.push([init.method!, new URL(String(url)).pathname, init.body ? JSON.parse(String(init.body)) : undefined]);
    return Response.json({ extras: [], templates: [], existingIds: [] });
  }) as typeof fetch });
  await client.subscriptionModelExtras();
  await client.addSubscriptionModel(entry);
  await client.removeSubscriptionModel('codex-pro', 'org/model');
  expect(calls).toEqual([
    ['GET', '/api/subscriptions/models/extra', undefined],
    ['POST', '/api/subscriptions/models/extra', entry],
    ['DELETE', '/api/subscriptions/models/extra/codex-pro/org%2Fmodel', undefined],
  ]);
});

test('model extras routes require owner authorization before touching handler data', async () => {
  const hub = startHub();
  try {
    const password = 'correct horse battery staple';
    await hub.api('/api/people', { method: 'POST', json: { name: 'extras-member', password } });
    const login = await hub.api('/api/login', { method: 'POST', token: null, json: { account: 'extras-member', password, name: 'test' } }).then((r) => r.json());
    const routes = [['GET', ''], ['POST', ''], ['DELETE', '/codex-pro/next']];
    for (const [method, suffix] of routes) {
      const path = `/api/subscriptions/models/extra${suffix}`;
      expect((await hub.api(path, { method, token: null })).status).toBe(401);
      expect((await hub.api(path, { method, token: login.token, ...(method === 'POST' ? { json: entry } : {}) })).status).toBe(403);
    }
    expect((await hub.api('/api/subscriptions/models/extra/probe', { method: 'POST', json: entry })).status).toBe(404);
    expect((await hub.api('/api/subscriptions/models/extra')).status).toBe(200);
    const save = await hub.api('/api/subscriptions/models/extra', { method: 'POST', json: entry });
    expect(save.status).toBe(409);
    expect((await save.json()).error).toContain('builtin-only');
  } finally { await hub.stop(); }
});
