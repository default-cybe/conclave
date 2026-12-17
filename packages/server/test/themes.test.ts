/** Theme pack routes (routes-themes.ts): the Next gate, built-ins read-only, caps, file headers, import, export, events. */
import { afterAll, expect, test } from 'bun:test';
import type { EngineEvent } from '@conclave/core/types';
import { startHub, type TestHub } from './helpers';

const hubs: TestHub[] = [];
afterAll(async () => {
  for (const h of hubs) await h.stop();
});
const b64 = (s: string) => Buffer.from(s).toString('base64');
const kai = { schema: 1, id: 'kai', name: 'Kai night', extends: 'black', colors: { dark: { base: '#9ad1ff' } }, icons: { map: { folder: 'icons/folder.svg' } }, panels: [{ id: 'notes', title: 'Notes', file: 'panels/notes.html', place: 'rightpanel' }] };
const files = { 'icons/folder.svg': b64('<svg viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>'), 'panels/notes.html': b64('<p>hi</p><script>parent.postMessage({conclave:"panel",v:1,type:"ready"},"*")</script>') };

test('no ui.next: every theme route is 404', async () => {
  const hub = startHub();
  hubs.push(hub);
  for (const [m, p] of [['GET', '/api/next/themes'], ['GET', '/api/next/themes/schema'], ['GET', '/api/next/themes/magenta'], ['GET', '/api/next/themes/magenta/files/theme.json'], ['PUT', '/api/next/themes/kai'], ['DELETE', '/api/next/themes/kai'], ['POST', '/api/next/themes/import']])
    expect((await hub.api(p, { method: m, json: m === 'PUT' ? { theme: kai } : undefined })).status).toBe(404);
});

test('the owner with ui.next: list, get, put, file headers, patch, export, import, delete', async () => {
  const hub = startHub({}, { ui: { theme: 'system', next: true } });
  hubs.push(hub);
  const events: EngineEvent[] = [];
  hub.engine.bus.on((e) => void (e.type === 'themes.updated' && events.push(e)));

  const list = await (await hub.api('/api/next/themes')).json();
  expect(list.map((x: { id: string }) => x.id).slice(0, 2)).toEqual(['magenta', 'black']);
  expect((await hub.api('/api/next/themes/schema')).headers.get('content-type')).toContain('application/schema+json');
  const ref = await (await hub.api('/api/next/themes/reference')).json();
  expect(ref.slots.find((s: { name: string }) => s.name === 'composer.plus').default).toContain('attach.files');

  const dusk = await (await hub.api('/api/next/themes/dusk')).json();
  expect(dusk.builtin).toBe(true);
  expect(dusk.native.colors.dark.page).toBe('#1b2340ff');
  expect((await hub.api('/api/next/themes/dusk', { method: 'PUT', json: { theme: { schema: 1, id: 'dusk', name: 'x' } } })).status).toBe(409);
  expect((await hub.api('/api/next/themes/dusk', { method: 'DELETE' })).status).toBe(409);

  // invalid: 400 with every issue
  const bad = await hub.api('/api/next/themes/kai', { method: 'PUT', json: { theme: { ...kai, colors: { dark: { ink: 'nope' } } }, files } });
  expect(bad.status).toBe(400);
  expect((await bad.json()).errors[0]).toMatchObject({ path: '/colors/dark/ink' });
  expect((await hub.api('/api/next/themes/kai', { method: 'PUT', json: { theme: kai } })).status).toBe(400); // files it names are missing
  expect((await hub.api('/api/next/themes/kai', { method: 'PUT', json: { theme: { ...kai, id: 'other' }, files } })).status).toBe(400);
  expect((await hub.api('/api/next/themes/kai', { method: 'PUT', json: { theme: kai, files: { ...files, 'icons/x.svg': b64('<svg><script>1</script></svg>') } } })).status).toBe(400);

  const put = await hub.api('/api/next/themes/kai', { method: 'PUT', json: { theme: kai, files } });
  expect(put.status).toBe(200);
  const d = await put.json();
  expect(d.resolved.chain).toEqual(['kai', 'black', 'magenta']);
  expect(d.resolved.panels[0].file).toBe('kai/panels/notes.html');
  expect(events.at(-1)).toMatchObject({ type: 'themes.updated', accountId: 'owner', ids: ['kai'], rev: d.rev });

  // files: locked-down headers, html never as html, caching by rev, unknown types refused
  const html = await hub.api('/api/next/themes/kai/files/panels/notes.html');
  expect(html.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  expect(html.headers.get('x-content-type-options')).toBe('nosniff');
  expect(html.headers.get('content-security-policy')).toContain('sandbox');
  expect(html.headers.get('cache-control')).toContain('no-cache');
  const svg = await hub.api(`/api/next/themes/kai/files/icons/folder.svg?rev=${d.rev}`);
  expect(svg.headers.get('content-type')).toBe('image/svg+xml');
  expect(svg.headers.get('cache-control')).toContain('immutable');
  expect((await hub.api('/api/next/themes/kai/files/icons/folder.svg', { headers: { 'if-none-match': `"${d.rev}"` } })).status).toBe(304);
  expect((await hub.api('/api/next/themes/kai/files/run.sh')).status).toBe(415);
  expect((await hub.api('/api/next/themes/kai/files/icons/none.svg')).status).toBe(404);
  expect((await hub.api('/api/next/themes/kai/files/..%2F..%2Fconfig.json')).status).toBe(415);

  // patch: a null deletes a file
  const p = await hub.api('/api/next/themes/kai', { method: 'PATCH', json: { theme: { ...kai, icons: undefined }, files: { 'icons/folder.svg': null } } });
  expect(p.status).toBe(200);
  expect((await p.json()).files.map((f: { path: string }) => f.path).sort()).toEqual(['panels/notes.html', 'theme.json']);

  // validate: a dry run, nothing stored
  const v = await (await hub.api('/api/next/themes/validate', { method: 'POST', json: { theme: { schema: 1, id: 'draft', name: 'D', shape: { radius: { composer: 'big' } } } } })).json();
  expect(v.errors[0].path).toBe('/shape/radius/composer');
  // base: the draft may name files the stored pack has without resending them
  const vb = await (await hub.api('/api/next/themes/validate', { method: 'POST', json: { theme: kai, base: 'kai' } })).json();
  expect(vb.errors.map((e: { message: string }) => e.message)).toEqual(['icons/folder.svg is not in the pack']); // deleted by the patch above
  const vk = await (await hub.api('/api/next/themes/validate', { method: 'POST', json: { theme: { ...kai, icons: undefined }, base: 'kai' } })).json();
  expect(vk.errors).toEqual([]);
  expect(vk.resolved.panels[0].file).toBe('kai/panels/notes.html');
  expect((await hub.api('/api/next/themes/validate', { method: 'POST', json: { theme: kai, base: 'gone' } })).status).toBe(404);

  // export, then import it back: the id is taken, so it gets -2
  const zip = new Uint8Array(await (await hub.api('/api/next/themes/kai/export')).arrayBuffer());
  const imp = await hub.api('/api/next/themes/import', { method: 'POST', body: zip, headers: { 'content-type': 'application/zip' } });
  expect(imp.status).toBe(201);
  expect((await imp.json()).theme.id).toBe('kai-2');
  expect((await hub.api('/api/next/themes/import', { method: 'POST', body: new Uint8Array([1, 2, 3]) })).status).toBe(400);
  expect((await hub.api('/api/next/themes/import', { method: 'POST', body: new Uint8Array(11 * 1024 * 1024) })).status).toBe(413);

  expect((await hub.api('/api/next/themes/kai-2', { method: 'DELETE' })).status).toBe(200);
  expect(events.at(-1)).toMatchObject({ ids: ['kai-2'] });
  expect((await hub.api('/api/next/themes/kai-2')).status).toBe(404);
});

test('guards: a member gets 404, traversal and bad escapes are refused, url() in values is refused, the rev cache follows writes', async () => {
  const hub = startHub({}, { ui: { theme: 'system', next: true } });
  hubs.push(hub);
  await hub.api('/api/people', { method: 'POST', json: { name: 'riley', password: 'a long enough password' } });
  const { token } = await hub.api('/api/login', { method: 'POST', token: null, json: { account: 'riley', password: 'a long enough password', name: 'Riley laptop', platform: 'web' } }).then((r) => r.json());
  for (const [m, p] of [['GET', '/api/next/themes'], ['GET', '/api/next/themes/magenta'], ['GET', '/api/next/themes/magenta/files/theme.json'], ['PUT', '/api/next/themes/kai'], ['DELETE', '/api/next/themes/kai'], ['POST', '/api/next/themes/import'], ['GET', '/api/next/themes/magenta/export']])
    expect((await hub.api(p, { method: m, token, json: m === 'PUT' ? { theme: kai, files } : undefined })).status).toBe(404);

  // a file path that leaves the pack never lands
  for (const evil of ['../evil.svg', 'icons/../../evil.svg', '/etc/evil.svg', '.hidden.svg'])
    expect((await hub.api('/api/next/themes/kai', { method: 'PUT', json: { theme: kai, files: { ...files, [evil]: files['icons/folder.svg'] } } })).status).toBe(400);
  expect((await hub.api('/api/next/themes/kai')).status).toBe(404);
  expect((await hub.api('/api/next/themes/magenta/files/%E0%A4%A')).status).toBe(400);

  // url( is refused in shadows and keyframe values (no remote fetch from a pack value)
  const v = await (await hub.api('/api/next/themes/validate', { method: 'POST', json: { theme: { schema: 1, id: 'd', name: 'D', shape: { shadow: { card: 'url(//e.com/a.svg#f)' } }, motion: { keyframes: { k: { from: { filter: 'URL(//e.com/f.svg)' } } } } } } })).json();
  expect(v.errors.map((e: { path: string }) => e.path).sort()).toEqual(['/motion/keyframes/k/from/filter', '/shape/shadow/card']);

  // the cached rev changes with each put, and a file read sees the new bytes
  const a = await (await hub.api('/api/next/themes/kai', { method: 'PUT', json: { theme: kai, files } })).json();
  const list1 = await (await hub.api('/api/next/themes')).json();
  expect(list1.find((x: { id: string }) => x.id === 'kai').rev).toBe(a.rev);
  const svg2 = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/></svg>';
  const b = await (await hub.api('/api/next/themes/kai', { method: 'PUT', json: { theme: kai, files: { ...files, 'icons/folder.svg': b64(svg2) } } })).json();
  expect(b.rev).not.toBe(a.rev);
  const f = await hub.api('/api/next/themes/kai/files/icons/folder.svg');
  expect(f.headers.get('etag')).toBe(`"${b.rev}"`);
  expect(await f.text()).toBe(svg2);
  expect((await (await hub.api('/api/next/themes')).json()).find((x: { id: string }) => x.id === 'kai').rev).toBe(b.rev);
});
