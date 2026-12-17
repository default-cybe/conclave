/**
 * Mock theme pack routes (server routes-themes.ts) for the Next look: the
 * owner with ?next=1 only, 404 for everyone else. Built-ins and validation
 * are core's own (validateTheme, resolvePack), packs live in memory. Seeds
 * one custom pack, "Kai quiet", that does the owner's example edit (Preview
 * and Open in Canvas in the + menu), adds a right-panel tab and maps one icon.
 * &pack=<id> starts on a pack.
 */
import { BUILTIN_IDS, BUILTIN_PACKS, builtinPack, nativeColors, resolvePack, THEME_SCHEMA, themeReference, validateResolved, validateTheme, type ThemeIssue, type ThemePack } from '@conclave/core/themes/index';
import type { MockCtx } from './index';

const enc = (s: string) => new TextEncoder().encode(s);
const PANEL = `<!doctype html><style>
html{background:var(--page,#fff)}body{margin:0;padding:14px 16px;font:14px/20px var(--font,system-ui),sans-serif;color:var(--ink)}
h2{font-size:13px;font-weight:600;margin:0 0 8px;color:var(--dim)}p{margin:0 0 6px}
.bar{height:4px;border-radius:2px;background:var(--rule);overflow:hidden;margin:4px 0 10px}.bar i{display:block;height:100%;background:var(--base)}
</style><h2>This chat</h2><div id="out">Waiting for data</div><script>
addEventListener('message', function (e) {
  var m = e.data; if (!m || m.conclave !== 'panel' || m.type !== 'data') return;
  var d = m.data, t = d.theme.tokens, s = document.documentElement.style;
  for (var k in t) s.setProperty('--' + k, t[k]); s.setProperty('--font', d.theme.font.ui);
  var out = document.getElementById('out'); out.textContent = '';
  var add = function (tag, text) { var el = document.createElement(tag); el.textContent = text; out.appendChild(el); return el; };
  add('p', d.chat ? d.chat.title : 'No chat open');
  if (d.chat) add('p', d.chat.model.label + (d.chat.running ? ' \\u00b7 working' : ''));
  d.usage.forEach(function (u) {
    add('p', u.label + ': ' + (u.percentLeft == null ? 'unknown' : u.percentLeft + '% left'));
    var bar = add('div', ''); bar.className = 'bar'; var i = document.createElement('i'); i.style.width = (u.percentLeft || 0) + '%'; bar.appendChild(i);
  });
});
parent.postMessage({ conclave: 'panel', v: 1, type: 'ready' }, '*');
</script>`;

export function registerNextThemes(ctx: MockCtx, granted: boolean) {
  const custom = new Map<string, Map<string, Uint8Array>>();
  const kai: ThemePack = {
    schema: 1,
    id: 'kai-quiet',
    name: 'Kai quiet',
    version: '1.0.0',
    author: 'Kai',
    extends: 'black',
    description: 'Classic Black, Preview and Open in Canvas in +, a This chat tab.',
    colors: { dark: { base: '#9AB8E8', chat: '#9AB8E8' }, light: { base: '#2F5A93', chat: '#2F5A93' } },
    shape: { radius: { composer: 12, card: 10 } },
    // one diamond for several ids, so a shot shows the pack reaching rail, composer and chips
    icons: { map: { folder: 'icons/folder.svg', search: 'icons/diamond.svg', house: 'icons/diamond.svg', plus: 'icons/diamond.svg', mic: 'icons/diamond.svg', monitor: 'icons/diamond.svg' } },
    slots: { 'composer.plus': ['attach.files', 'attach.device', 'preview', 'canvas.open'], 'rightpanel.tabs': ['artifact', 'details', 'panel:this-chat', 'files', 'findings'] },
    panels: [{ id: 'this-chat', title: 'This chat', file: 'panels/this-chat.html', place: 'rightpanel' }],
  };
  custom.set(
    'kai-quiet',
    new Map([
      ['theme.json', enc(JSON.stringify(kai, null, 2))],
      ['icons/folder.svg', enc('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.75"><path d="M3 7h6l2 2h10v9H3z"/></svg>')],
      ['icons/diamond.svg', enc('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2l10 10-10 10L2 12z"/></svg>')],
      ['panels/this-chat.html', enc(PANEL)],
    ]),
  );
  const gate = () => {
    if (!granted) ctx.fail(404, 'Not found');
  };
  const load = (id: string): ThemePack | undefined => {
    const b = builtinPack(id);
    if (b) return b;
    const raw = custom.get(id)?.get('theme.json');
    return raw ? JSON.parse(new TextDecoder().decode(raw)) : undefined;
  };
  const filesOf = (id: string) => (builtinPack(id) ? new Map([['theme.json', enc(JSON.stringify(builtinPack(id)))]]) : (custom.get(id) ?? ctx.fail(404, `no theme pack ${id}`)));
  const rev = (id: string) => `m${[...filesOf(id).values()].reduce((a, b) => a + b.length, 0).toString(36)}`;
  const check = (id: string, theme: unknown, files: Map<string, Uint8Array>) => {
    const texts = new Map([...files.keys()].map((p) => [p, /\.(svg|css)$/.test(p) ? new TextDecoder().decode(files.get(p)) : null] as const));
    const issues: ThemeIssue[] = validateTheme(theme, texts);
    let resolved = null;
    if (!issues.some((i) => i.severity === 'error')) {
      const r = resolvePack(id, (x) => (x === id ? (theme as ThemePack) : load(x)));
      issues.push(...r.errors);
      if (r.pack) {
        issues.push(...validateResolved(r.pack));
        resolved = r.pack;
      }
    }
    const errors = issues.filter((i) => i.severity === 'error');
    return { errors, warnings: issues.filter((i) => i.severity === 'warning'), resolved: errors.length ? null : resolved };
  };
  const detail = (id: string) => {
    const files = filesOf(id);
    const d = check(id, load(id), files);
    return { theme: load(id), resolved: d.resolved, native: d.resolved ? nativeColors(d.resolved as never) : null, files: [...files].map(([path, b]) => ({ path, size: b.length, type: 'application/octet-stream', sha256: '' })), rev: rev(id), errors: d.errors, warnings: d.warnings, builtin: BUILTIN_IDS.includes(id) };
  };
  const decode = (body: { theme?: unknown; files?: Record<string, string | null> }, base: Map<string, Uint8Array>) => {
    const files = new Map(base);
    for (const [p, v] of Object.entries(body.files ?? {})) {
      if (v === null) files.delete(p);
      else files.set(p, Uint8Array.from(atob(v), (c) => c.charCodeAt(0)));
    }
    if (body.theme) files.set('theme.json', enc(JSON.stringify(body.theme)));
    return files;
  };
  const save = (id: string, files: Map<string, Uint8Array>) => {
    if (BUILTIN_IDS.includes(id)) ctx.fail(409, `${id} is built in. Duplicate it first.`);
    const d = check(id, JSON.parse(new TextDecoder().decode(files.get('theme.json'))), files);
    if (d.errors.length) ctx.fail(400, d.errors[0].message);
    custom.set(id, files);
    ctx.emit({ type: 'themes.updated', accountId: 'owner', ids: [id], rev: rev(id) });
    return detail(id);
  };

  ctx.on('GET', '/api/next/themes', () => {
    gate();
    return [
      ...BUILTIN_PACKS.map((p) => ({ id: p.id, name: p.name, builtin: true, extends: p.extends, rev: rev(p.id), size: 0, files: 1, valid: true })),
      ...[...custom.keys()].map((id) => ({ id, name: load(id)?.name ?? id, builtin: false, extends: load(id)?.extends, rev: rev(id), size: [...custom.get(id)!.values()].reduce((a, b) => a + b.length, 0), files: custom.get(id)!.size, valid: true })),
    ];
  });
  ctx.on('GET', '/api/next/themes/schema', () => (gate(), THEME_SCHEMA));
  ctx.on('GET', '/api/next/themes/reference', () => (gate(), themeReference()));
  ctx.on('POST', '/api/next/themes/validate', ({ body }) => {
    gate();
    const base = typeof body?.base === 'string' ? filesOf(body.base) : new Map<string, Uint8Array>();
    const id = typeof body?.theme?.id === 'string' ? body.theme.id : 'draft';
    const d = check(id, body?.theme, decode(body ?? {}, base));
    return body?.files === undefined && body?.base === undefined ? { ...d, errors: d.errors.filter((e) => !/ is not in the pack$/.test(e.message)) } : d;
  });
  ctx.on('GET', '/api/next/themes/:id/files/(.+)', ({ params: [id, path] }) => {
    gate();
    const data = filesOf(id).get(path) ?? ctx.fail(404, `no file ${path} in ${id}`);
    const type = path.endsWith('.svg') ? 'image/svg+xml' : path.endsWith('.json') ? 'application/json' : 'text/plain; charset=utf-8';
    return new Response(data as Uint8Array<ArrayBuffer>, { headers: { 'content-type': type } });
  });
  ctx.on('GET', '/api/next/themes/:id', ({ params: [id] }) => (gate(), filesOf(id), detail(id)));
  ctx.on('PUT', '/api/next/themes/:id', ({ params: [id], body }) => (gate(), save(id, decode(body ?? {}, new Map()))));
  ctx.on('PATCH', '/api/next/themes/:id', ({ params: [id], body }) => (gate(), save(id, decode(body ?? {}, filesOf(id)))));
  ctx.on('DELETE', '/api/next/themes/:id', ({ params: [id] }) => {
    gate();
    if (BUILTIN_IDS.includes(id)) ctx.fail(409, `${id} is built in and cannot be deleted`);
    if (!custom.delete(id)) ctx.fail(404, `no theme pack ${id}`);
    ctx.emit({ type: 'themes.updated', accountId: 'owner', ids: [id] });
    return { ok: true };
  });
}
