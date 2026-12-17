/** Theme packs (r8 DESIGN.md 4): schema validation, resolve, colours, content checks, zip, slots, store. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterAll, describe, expect, test } from 'bun:test';
import { contrast } from '../src/themes/color';
import { BUILTIN_PACKS, builtinPack, checkCss, checkSvg, mimeOf, resolvePack, safePath, toHex, validateResolved, validateTheme, type ThemePack } from '../src/themes/index';
import { placeAll, overflowOf, SLOT_NAMES } from '../src/themes/slots';
import { ThemeStore } from '../src/themes/store';
import { readPackZip, packZip } from '../src/themes/zip';

const enc = (s: string) => new TextEncoder().encode(s);
const errs = (t: unknown, files?: Map<string, string | null>) => validateTheme(t, files).filter((i) => i.severity === 'error');
const warns = (t: unknown) => validateTheme(t).filter((i) => i.severity === 'warning');
const base = { schema: 1, id: 'kai', name: 'Kai' };

describe('validate', () => {
  test('every built-in validates and resolves', () => {
    for (const p of BUILTIN_PACKS) {
      expect(errs(p)).toEqual([]);
      const r = resolvePack(p.id, builtinPack);
      expect(r.errors).toEqual([]);
      expect(validateResolved(r.pack!)).toEqual([]);
      expect(r.pack!.colors?.dark?.page).toBeTruthy();
      expect(r.pack!.fonts?.roles?.ui?.family).toBe('Source Sans 3');
    }
  });
  test('errors carry a JSON Pointer and a plain message', () => {
    expect(errs({ ...base, colors: { dark: { ink: 'blue' } } })).toEqual([{ path: '/colors/dark/ink', message: 'must be a colour: #rgb, #rrggbb, #rrggbbaa, rgb(), hsl() or oklch()', severity: 'error' }]);
    expect(errs({ ...base, colors: { dark: { inkk: '#fff' } } })[0]).toMatchObject({ path: '/colors/dark/inkk', message: '"inkk" is not a field here' });
    expect(errs({ schema: 1, id: 'Bad Id', name: '' }).map((e) => e.path)).toEqual(['/id', '/name']);
    expect(errs({ ...base, shape: { radius: { composer: -1 } } })[0]).toMatchObject({ path: '/shape/radius/composer', message: 'must be at least 0' });
    expect(errs({ ...base, motion: { use: { 'message.arrive': 'fast' } } })[0].path).toBe('/motion/use/message.arrive');
    expect(errs({ ...base, motion: { use: { 'message.arrive': { duration: 99999 } } } })[0]).toMatchObject({ message: 'must be at most 2000' });
    expect(errs({ ...base, slots: { 'composer.nope': [] } })[0].message).toContain('is not a slot');
    expect(errs({ name: 'x' }).map((e) => e.message)).toEqual(['schema is required', 'id is required']);
    expect(errs([])[0].message).toBe('theme.json must be an object');
  });
  test('a newer format is refused; unknown top-level keys only warn', () => {
    expect(errs({ ...base, schema: 2 })[0].message).toContain('needs a newer Conclave');
    expect(errs({ ...base, future: {} })).toEqual([]);
    expect(warns({ ...base, future: {} })[0]).toMatchObject({ path: '/future' });
  });
  test('slot warnings: unknown action, widget off its surface, an id twice', () => {
    const w = warns({ ...base, slots: { 'composer.plus': ['preview', 'zap', 'model'], 'composer.live': ['preview'] } }).map((x) => x.message);
    expect(w.some((m) => m.startsWith('zap is not an action'))).toBe(true);
    expect(w).toContain('preview is also in composer.plus; one place wins');
    expect(warns({ ...base, slots: { topbar: ['model'] } })[0].message).toContain('belongs to the composer');
  });
  test('files: referenced files must exist; CSS and SVG are checked; fonts want a licence', () => {
    const t = { ...base, css: 'custom.css', icons: { map: { folder: 'icons/f.svg' } }, fonts: { faces: [{ family: 'X', src: ['fonts/x.woff2'] }] }, panels: [{ id: 'n', title: 'N', file: 'panels/n.html', place: 'rightpanel' }] };
    expect(errs(t, new Map()).map((e) => e.path)).toEqual(['/fonts/faces/0/src/0', '/icons/map/folder', '/panels/0/file', '/css']);
    const files = new Map<string, string | null>([
      ['custom.css', '@import url(https://evil.example/x.css);'],
      ['icons/f.svg', '<svg onload="alert(1)"/>'],
      ['fonts/x.woff2', null],
      ['panels/n.html', null],
    ]);
    expect(errs(t, files).map((e) => e.path)).toEqual(['file:custom.css', 'file:icons/f.svg']);
    expect(validateTheme(t, files).some((i) => i.severity === 'warning' && i.message.includes('licence'))).toBe(true);
  });
  test('panel ids are unique; families and motion names must exist', () => {
    expect(errs({ ...base, panels: [{ id: 'a', title: 'A', file: 'panels/a.html', place: 'home' }, { id: 'a', title: 'B', file: 'panels/b.html', place: 'home' }] })[0].message).toContain('used twice');
    const p = resolvePack('kai', (id) => (id === 'kai' ? ({ ...base, fonts: { roles: { ui: { family: 'Comic' } } }, motion: { use: { fold: { keyframes: 'wobble', easing: 'bouncy' } } } } as ThemePack) : builtinPack(id))).pack!;
    expect(validateResolved(p).map((e) => e.path)).toEqual(['/fonts/roles/ui/family', '/motion/use/fold/keyframes', '/motion/use/fold/easing']);
  });
});

describe('resolve', () => {
  const packs: Record<string, ThemePack> = {
    a: { schema: 1, id: 'a', name: 'A', extends: 'black', colors: { dark: { base: '#123456' } }, slots: { 'composer.plus': ['preview'] }, icons: { map: { folder: 'icons/f.svg' } } },
    b: { schema: 1, id: 'b', name: 'B', extends: 'a', colors: { dark: { page: '#000' } }, art: null as never, slots: { 'composer.plus': ['canvas.open'] } },
    loop1: { schema: 1, id: 'loop1', name: 'L', extends: 'loop2' },
    loop2: { schema: 1, id: 'loop2', name: 'L', extends: 'loop1' },
    deep: { schema: 1, id: 'deep', name: 'D', extends: 'd1' },
    d1: { schema: 1, id: 'd1', name: 'D', extends: 'd2' },
    d2: { schema: 1, id: 'd2', name: 'D', extends: 'd3' },
    d3: { schema: 1, id: 'd3', name: 'D', extends: 'd4' },
    d4: { schema: 1, id: 'd4', name: 'D', extends: 'magenta' },
    orphan: { schema: 1, id: 'orphan', name: 'O', extends: 'gone' },
  };
  const load = (id: string) => packs[id] ?? builtinPack(id);
  test('objects merge, lists replace, null deletes, assets stay with their pack', () => {
    const r = resolvePack('b', load).pack!;
    expect(r.chain).toEqual(['b', 'a', 'black', 'magenta']);
    expect(r.colors!.dark!.page).toBe('#000');
    expect(r.colors!.dark!.base).toBe('#123456');
    expect(r.colors!.dark!.ink).toBe(builtinPack('black')!.colors!.dark!.ink);
    expect(r.slots!['composer.plus']).toEqual(['canvas.open']);
    expect(r.art).toBeUndefined();
    expect(r.icons!.map!.folder).toBe('a/icons/f.svg');
    expect(r.icons!.stroke).toBe(1.75);
    expect(r.id).toBe('b');
    expect(r.extends).toBe('a');
  });
  test('null validates as a delete; the night tint is the pack\'s own (black and dusk drop magenta\'s)', () => {
    expect(errs({ ...base, extends: 'black', art: { nightTint: null }, colors: { dark: { base: null } } })).toEqual([]);
    expect(errs({ schema: 1, id: null, name: 'x' }).map((e) => e.path)).toEqual(['/id']);
    const tint = (id: string) => resolvePack(id, builtinPack).pack!.art?.nightTint;
    expect(tint('magenta')).toBe('#F08BE0');
    expect(tint('orbit')).toBe('#A6CAFF');
    expect(tint('black')).toBeUndefined();
    expect(tint('dusk')).toBeUndefined();
    expect(tint('adaptive')).toBeUndefined();
  });
  test('a child that repaints page/rail gets sel and rule mixed from its own colours; one that names them keeps them', () => {
    const own = { schema: 1, id: 'm', name: 'M', extends: 'dusk', colors: { dark: { page: '#2a0f12', rail: '#1c0a0c', ink: '#ffffff' } } } as ThemePack;
    const r = resolvePack('m', (id) => (id === 'm' ? own : builtinPack(id))).pack!;
    expect(r.colors!.dark!.sel).toBe('#332324ff'); // rail + 10% ink
    expect(r.colors!.dark!.rule).not.toBe(builtinPack('dusk')!.colors!.dark!.rule);
    // light was not repainted: dusk's own values stay
    expect(r.colors!.light!.sel).toBe(resolvePack('dusk', builtinPack).pack!.colors!.light!.sel);
    const named = { ...own, colors: { dark: { ...own.colors!.dark, sel: '#440000' } } } as ThemePack;
    expect(resolvePack('m', (id) => (id === 'm' ? named : builtinPack(id))).pack!.colors!.dark!.sel).toBe('#440000');
  });
  test('loops, depth and missing parents fail', () => {
    expect(resolvePack('loop1', load).errors[0].message).toContain('loop');
    expect(resolvePack('deep', load).errors[0].message).toContain('levels');
    expect(resolvePack('orphan', load).errors[0].message).toContain('gone');
    expect(resolvePack('nope', load).errors[0].message).toBe('no pack nope');
  });
});

test('colours to #rrggbbaa', () => {
  expect(toHex('#abc')).toBe('#aabbccff');
  expect(toHex('#11223344')).toBe('#11223344');
  expect(toHex('rgb(255, 0, 0)')).toBe('#ff0000ff');
  expect(toHex('rgb(0 0 0 / 0.5)')).toBe('#00000080');
  expect(toHex('hsl(120, 100%, 50%)')).toBe('#00ff00ff');
  expect(toHex('oklch(1 0 0)')).toBe('#ffffffff');
  expect(toHex('oklch(0 0 0)')).toBe('#000000ff');
  expect(toHex('oklch(0.628 0.2577 29.23)')).toBe('#ff0000ff');
  expect(toHex('blue')).toBeNull();
});

test('content checks', () => {
  expect(checkSvg('<svg viewBox="0 0 24 24"><path d="M0 0h24"/><use href="#a"/></svg>')).toBeNull();
  for (const bad of ['<svg><script>x</script></svg>', '<svg><a href="https://x">a</a></svg>', '<svg><image href="data:text/html,x"/></svg>', '<svg onclick="x"/>', '<!DOCTYPE svg><svg/>', '<svg><foreignObject/></svg>', '<svg style="fill:url(https://x)"/>']) expect(checkSvg(bad)).not.toBeNull();
  const files = new Set(['images/a.png']);
  expect(checkCss('.x { background: url("images/a.png"); color: red }', files)).toBeNull();
  for (const bad of ['@import "x.css";', '.x{background:url(https://evil/x)}', '.x{background:url(//evil/x)}', '.x{background:url(images/../theme.json)}', '.x{background:url(images/b.png)}', '</style><script>', '.x{content:"\\40 import"}', '.x{behavior: url(x.htc)}']) expect(checkCss(bad, files)).not.toBeNull();
  // validator round 1 bypasses: escapes, image-set, brace escape, SVG <style>
  const bypass = [
    '.x{background:image-set("https://evil.example/x.png" 1x)}',
    '.x{background:-webkit-image-set(url(images/a.png) 1x, "https://evil.example/y.png" 2x)}',
    '.x{background:ur\\l(https://evil.example/z.png)}',
    '@\\import "https://evil.example/a.css";',
    '} body{display:none} html{',
    '.x{color:red}}',
    '.x{color:red',
    '.x{content:"}',
    '/* open',
    '.x{background:url( https://evil.example/q.png )}',
    '.x{background:url("images/a.png" ) url(}',
  ];
  for (const bad of bypass) expect(checkCss(bad, files)).not.toBeNull();
  expect(checkCss('.x{content:"{"} @media (width < 600px){.y{color:red}} /* } */', files)).toBeNull();
  for (const bad of ['<svg><style>*{background:image-set("https://evil.example/s.png" 1x)}</style></svg>', '<svg style="fill:image-set(&quot;https://e/x&quot; 1x)"/>', '<svg style="fill:u&#114;l(https://e/x)"/>']) expect(checkSvg(bad)).not.toBeNull();
  expect(contrast('#141414', '#111111')!).toBeLessThan(1.2);
  expect(contrast('#000', '#fff')!).toBeCloseTo(21, 0);
  const low = resolvePack('magenta', (x) => builtinPack(x)).pack!;
  expect(validateResolved(low).filter((i) => i.message.includes('contrast'))).toEqual([]);
  low.colors!.dark!.ink = '#141414';
  low.colors!.dark!.page = '#111111';
  expect(validateResolved(low).find((i) => i.path === '/colors/dark/ink')?.severity).toBe('warning');
  expect(safePath('fonts/a.woff2')).toBe(true);
  for (const bad of ['../x', '/etc/passwd', 'a\\b', 'C:/x', '.hidden', 'a/./b', '']) expect(safePath(bad)).toBe(false);
  expect(mimeOf('panels/x.html')).toBe('text/plain; charset=utf-8');
  expect(mimeOf('fonts/OFL.txt')).toBe('text/plain; charset=utf-8');
  expect(mimeOf('x.exe')).toBeNull();
  expect(mimeOf('notes.txt')).toBeNull();
});

describe('zip', () => {
  // a zip by hand: one entry, any declared sizes
  function zip(entries: Array<{ name: string; data: Uint8Array; method?: 0 | 8; usize?: number; mode?: number }>): Uint8Array {
    const parts: Uint8Array[] = [];
    const dir: Uint8Array[] = [];
    let off = 0;
    for (const e of entries) {
      const nb = enc(e.name);
      const body = e.method === 0 ? e.data : new Uint8Array(deflateRawSync(e.data));
      const l = new Uint8Array(30);
      const lv = new DataView(l.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(8, e.method ?? 8, true);
      lv.setUint32(18, body.length, true);
      lv.setUint32(22, e.usize ?? e.data.length, true);
      lv.setUint16(26, nb.length, true);
      const c = new Uint8Array(46);
      const cv = new DataView(c.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, e.mode ? 0x0314 : 20, true);
      cv.setUint16(10, e.method ?? 8, true);
      cv.setUint32(20, body.length, true);
      cv.setUint32(24, e.usize ?? e.data.length, true);
      cv.setUint16(28, nb.length, true);
      cv.setUint32(38, (e.mode ?? 0) << 16, true);
      cv.setUint32(42, off, true);
      parts.push(l, nb, body);
      dir.push(c, nb);
      off += 30 + nb.length + body.length;
    }
    const size = dir.reduce((a, b) => a + b.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, size, true);
    ev.setUint32(16, off, true);
    return new Uint8Array(Buffer.concat([...parts, ...dir, end]));
  }
  const theme = enc(JSON.stringify(base));
  test('reads a pack at the root or in one top folder; skips Mac junk', () => {
    expect([...readPackZip(zip([{ name: 'theme.json', data: theme }])).keys()]).toEqual(['theme.json']);
    const m = readPackZip(zip([{ name: 'kai/theme.json', data: theme }, { name: 'kai/icons/a.svg', data: enc('<svg/>') }, { name: '__MACOSX/kai/._a', data: enc('x') }, { name: 'kai/.DS_Store', data: enc('x') }]));
    expect([...m.keys()].sort()).toEqual(['icons/a.svg', 'theme.json']);
  });
  test('refuses slips, links, bombs and lies', () => {
    expect(() => readPackZip(zip([{ name: '../theme.json', data: theme }]))).toThrow();
    expect(() => readPackZip(zip([{ name: 'theme.json', data: theme }, { name: 'link.svg', data: enc('/etc/passwd'), method: 0, mode: 0o120777 }]))).toThrow(/link/);
    const bomb = new Uint8Array(3 * 1024 * 1024);
    expect(() => readPackZip(zip([{ name: 'theme.json', data: theme }, { name: 'images/a.png', data: bomb }]))).toThrow(/100:1/);
    expect(() => readPackZip(zip([{ name: 'theme.json', data: theme }, { name: 'images/a.png', data: enc('x'.repeat(50)), usize: 5 }]))).toThrow();
    expect(() => readPackZip(zip([{ name: 'theme.json', data: theme }, { name: 'images/a.png', data: bomb, usize: 5 * 1024 * 1024 }]))).toThrow(/4 MB/);
    expect(() => readPackZip(zip([{ name: 'x.json', data: theme }]))).toThrow(/no theme.json/);
    expect(() => readPackZip(enc('not a zip'))).toThrow();
  });
  test('export round-trips through import', async () => {
    const files = new Map([['theme.json', theme], ['icons/a.svg', enc('<svg/>')]]);
    const out = new Uint8Array(await new Response(packZip('kai', files)).arrayBuffer());
    expect([...readPackZip(out)].map(([p, b]) => [p, new TextDecoder().decode(b)])).toEqual([['theme.json', JSON.stringify(base)], ['icons/a.svg', '<svg/>']]);
  });
});

describe('slots', () => {
  const chat = { surface: 'chat' as const, phone: false };
  const code = { surface: 'code' as const, phone: false };
  test('defaults; a listed slot replaces; an id moved wins over its default place', () => {
    expect(placeAll(undefined, chat)['composer.card.left']).toEqual(['plus', 'model']);
    const p = placeAll({ 'composer.plus': ['attach.files', 'preview', 'canvas.open'] }, chat);
    expect(p['composer.plus']).toEqual(['attach.files', 'preview', 'canvas.open']);
    expect(p['composer.live']).toEqual([]);
    expect(placeAll(undefined, { ...chat, phone: true })['message.actions']).toEqual(['msg.copy', 'msg.retry', 'msg.more']);
  });
  test('essentials come back; edits only in code', () => {
    const p = placeAll({ 'composer.card.right': ['mic'], 'composer.bottom.left': ['usage'] }, code);
    expect(p['composer.card.right']).toEqual(['mic', 'send']);
    expect(p['composer.bottom.left']).toEqual(['edits', 'usage']);
    expect(placeAll({ 'composer.bottom.left': ['edits', 'usage'] }, chat)['composer.bottom.left']).toEqual(['usage']);
    // moved, not dropped: send stays where the pack put it
    const q = placeAll({ 'composer.card.left': ['plus', 'send'], 'composer.card.right': ['mic'] }, chat);
    expect(q['composer.card.left']).toEqual(['plus', 'send']);
    expect(q['composer.card.right']).toEqual(['mic']);
  });
  test('widgets stay on their surface; unknown or inapplicable actions drop; overflow lists the unplaced', () => {
    const p = placeAll({ topbar: ['model', 'title', 'menu'], 'composer.plus': ['attach.files', 'attach.camera', 'zap'] }, chat, (id) => id !== 'attach.camera' && id !== 'zap');
    expect(p.topbar).toEqual(['title', 'menu']);
    expect(p['composer.plus']).toEqual(['attach.files']);
    expect(Object.keys(p)).toEqual(expect.arrayContaining([...SLOT_NAMES]));
    const placed = placeAll({ 'composer.plus': ['attach.files'] }, chat);
    expect(overflowOf(placed, [{ id: 'attach.device', home: 'composer.bottom.right' }, { id: 'attach.files', home: 'composer.bottom.right' }], 'composer.bottom.right')).toEqual(['attach.device']);
  });
});

describe('store', () => {
  const home = mkdtempSync(join(tmpdir(), 'themes-'));
  afterAll(() => rmSync(home, { recursive: true, force: true }));
  const s = new ThemeStore(home);
  const pack = (t: object, more: Array<[string, string]> = []) => new Map<string, Uint8Array>([['theme.json', enc(JSON.stringify(t))], ...more.map(([p, x]) => [p, enc(x)] as [string, Uint8Array])]);
  test('put, get, file, patch, remove; built-ins are read-only', () => {
    const d = s.put('kai', pack({ ...base, extends: 'dusk', icons: { map: { folder: 'icons/f.svg' } } }, [['icons/f.svg', '<svg viewBox="0 0 1 1"/>']]));
    expect(d.resolved!.chain).toEqual(['kai', 'dusk', 'magenta']);
    expect(d.native!.colors!.dark!.page).toBe('#1b2340ff');
    expect(s.list().map((x) => x.id)).toEqual([...BUILTIN_PACKS.map((p) => p.id), 'kai']);
    expect(s.file('kai', 'icons/f.svg').type).toBe('image/svg+xml');
    expect(() => s.file('kai', 'icons/g.svg')).toThrow(/no file/);
    expect(() => s.file('kai', 'x.exe')).toThrow(/not served/);
    const before = d.rev;
    expect(s.patch('kai', new Map([['icons/f.svg', null], ['theme.json', enc(JSON.stringify({ ...base, extends: 'dusk' }))]])).rev).not.toBe(before);
    expect(() => s.put('dusk', pack({ ...base, id: 'dusk' }))).toThrow(/Duplicate it first/);
    expect(() => s.remove('magenta')).toThrow();
    expect(s.freeId('kai')).toBe('kai-2');
    expect(s.freeId('dusk')).toBe('dusk-2');
    s.remove('kai');
    expect(() => s.get('kai')).toThrow(/no theme pack/);
  });
  test('a bad pack never lands: the old one stays', () => {
    s.put('keep', pack({ ...base, id: 'keep' }));
    expect(() => s.put('keep', pack({ ...base, id: 'keep', colors: { dark: { ink: 'nope' } } }))).toThrow(/colour/);
    expect(() => s.put('keep', pack({ ...base, id: 'other' }))).toThrow(/stored as keep/);
    expect(() => s.put('keep', pack({ ...base, id: 'keep' }, [['run.sh', 'x']]))).toThrow(/not allowed/);
    expect(() => s.put('keep', pack({ ...base, id: 'keep', extends: 'keep' }))).toThrow(/loop/);
    expect(s.get('keep').errors).toEqual([]);
  });
});
