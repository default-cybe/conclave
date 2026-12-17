/**
 * Theme packs of the Next look (core themes/, r8 DESIGN.md 4.4). Only the
 * hub's owner, and only with ui.next on: everyone else gets 404, the same as
 * a hub without these routes. Pack files are served with a locked-down CSP,
 * nosniff, and HTML as text/plain, so nothing in a pack runs in the app's
 * origin; panels go to the sandboxed renderer as text.
 */
import type { Context, Hono } from 'hono';
import { CAPS, THEME_SCHEMA, themeReference, type ThemePack } from '@conclave/core/themes/index.ts';
import { ThemeError, ThemeStore } from '@conclave/core/themes/store.ts';
import { ZipError, packZip, readPackZip } from '@conclave/core/themes/zip.ts';
import type { HonoEnv, ServerContext } from './context';
import { BodyTooLarge, HttpError, badRequest, readCapped, readJson } from './http';
import { accountOf, nextOn } from './scope';

const FILE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'cross-origin-resource-policy': 'same-origin',
};

/** { path: base64 or null } to bytes; theme (an object) becomes theme.json. */
function decodeFiles(theme: unknown, files: unknown, allowNull: boolean): Map<string, Uint8Array | null> {
  const out = new Map<string, Uint8Array | null>();
  if (files !== undefined) {
    if (!files || typeof files !== 'object' || Array.isArray(files)) throw badRequest('files must be an object of path to base64');
    for (const [p, v] of Object.entries(files)) {
      if (v === null && allowNull) out.set(p, null);
      else if (typeof v === 'string') out.set(p, new Uint8Array(Buffer.from(v, 'base64')));
      else throw badRequest(`files.${p} must be base64${allowNull ? ' or null' : ''}`);
    }
  }
  if (theme !== undefined) {
    if (!theme || typeof theme !== 'object' || Array.isArray(theme)) throw badRequest('theme must be an object');
    out.set('theme.json', new TextEncoder().encode(JSON.stringify(theme, null, 2) + '\n'));
  }
  return out;
}

/** The JSON a ThemeError answers with: the first problem in words, and every issue for the editor. */
const fail = (c: Context<HonoEnv>, e: unknown) => {
  if (e instanceof ThemeError) return c.json({ error: e.message, errors: e.errors }, e.status);
  if (e instanceof ZipError) return c.json({ error: e.message, errors: [] }, e.status);
  throw e;
};

export function registerThemeRoutes(app: Hono<HonoEnv>, ctx: ServerContext): void {
  let store: ThemeStore | undefined;
  const themes = (c: Context<HonoEnv>) => {
    if (!nextOn(ctx.engine, c)) throw new HttpError(404, 'Not found');
    return (store ??= new ThemeStore(ctx.engine.config.paths.home));
  };
  const changed = (c: Context<HonoEnv>, ids: string[], rev?: string) => ctx.engine.bus.emit({ type: 'themes.updated', accountId: accountOf(c), ids, ...(rev ? { rev } : {}) });
  // a whole pack as JSON is base64 (4/3 of the bytes) plus the JSON around it
  const BODY = Math.ceil((CAPS.pack * 4) / 3) + 512 * 1024;

  app.get('/api/next/themes', (c) => c.json(themes(c).list()));

  app.get('/api/next/themes/schema', (c) => {
    themes(c);
    return c.body(JSON.stringify(THEME_SCHEMA, null, 2), 200, { 'content-type': 'application/schema+json' });
  });

  app.get('/api/next/themes/reference', (c) => {
    themes(c);
    return c.json(themeReference());
  });

  app.post('/api/next/themes/validate', async (c) => {
    const s = themes(c);
    const b = await readJson<{ theme?: unknown; files?: unknown; base?: unknown }>(c, BODY);
    const files = decodeFiles(b.theme, b.files, false) as Map<string, Uint8Array>;
    const id = typeof (b.theme as ThemePack | undefined)?.id === 'string' ? (b.theme as ThemePack).id : 'draft';
    // base: a stored pack whose files the draft may name without resending them (the editor keeps fonts on the hub)
    let base: Map<string, Uint8Array> | undefined;
    if (typeof b.base === 'string') {
      try {
        base = s.files(b.base);
      } catch (e) {
        return fail(c, e);
      }
      for (const [p, v] of files) base.set(p, v);
    }
    // a dry run: file references are checked only when files came along
    const d = s.check(id, base ?? files);
    const errors = b.files === undefined && !base ? d.errors.filter((e) => !/ is not in the pack$/.test(e.message)) : d.errors;
    return c.json({ errors, warnings: d.warnings, resolved: errors.length ? null : d.resolved });
  });

  app.post('/api/next/themes/import', async (c) => {
    const s = themes(c);
    let buf: Uint8Array;
    try {
      const length = Number(c.req.header('content-length'));
      if (Number.isFinite(length) && length > CAPS.pack) throw new BodyTooLarge(CAPS.pack);
      buf = await readCapped(c.req.raw.body, CAPS.pack);
    } catch (e) {
      if (e instanceof BodyTooLarge) return c.json({ error: `A pack zip is ${CAPS.pack >> 20} MB at most.`, errors: [] }, 413);
      throw e;
    }
    try {
      const files = readPackZip(buf);
      let theme: ThemePack;
      try {
        theme = JSON.parse(new TextDecoder().decode(files.get('theme.json')));
      } catch {
        return c.json({ error: 'theme.json is not JSON', errors: [] }, 400);
      }
      if (typeof theme?.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(theme.id)) return c.json({ error: 'theme.json needs an id', errors: [{ path: '/id', message: 'id is required', severity: 'error' }] }, 400);
      const id = s.freeId(theme.id);
      if (id !== theme.id) files.set('theme.json', new TextEncoder().encode(JSON.stringify({ ...theme, id }, null, 2) + '\n'));
      const d = s.put(id, files);
      changed(c, [id], d.rev);
      return c.json(d, 201);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get('/api/next/themes/:id/export', (c) => {
    const id = c.req.param('id');
    try {
      const files = themes(c).files(id);
      return new Response(packZip(id, files), { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${id}.zip"` } });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get('/api/next/themes/:id/files/*', (c) => {
    const s = themes(c);
    const id = c.req.param('id');
    let path: string;
    try {
      path = decodeURIComponent(new URL(c.req.url).pathname.slice(`/api/next/themes/${id}/files/`.length));
    } catch {
      return c.json({ error: 'the file path is not valid percent-encoding', errors: [] }, 400);
    }
    try {
      const f = s.file(id, path);
      const etag = `"${f.rev}"`;
      const headers: Record<string, string> = { ...FILE_HEADERS, 'content-type': f.type, etag, 'cache-control': c.req.query('rev') === f.rev ? 'private, max-age=31536000, immutable' : 'private, no-cache' };
      if (c.req.header('if-none-match') === etag) return c.body(null, 304, headers);
      return c.body(f.data as Uint8Array<ArrayBuffer>, 200, headers);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get('/api/next/themes/:id', (c) => {
    try {
      return c.json(themes(c).get(c.req.param('id')));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.put('/api/next/themes/:id', async (c) => {
    const s = themes(c);
    const id = c.req.param('id');
    const b = await readJson<{ theme?: unknown; files?: unknown }>(c, BODY);
    if (b.theme === undefined) throw badRequest('theme is required');
    if ((b.theme as ThemePack)?.id !== id) throw badRequest(`theme.id must be ${id}`);
    try {
      const d = s.put(id, decodeFiles(b.theme, b.files, false) as Map<string, Uint8Array>);
      changed(c, [id], d.rev);
      return c.json(d);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.patch('/api/next/themes/:id', async (c) => {
    const s = themes(c);
    const id = c.req.param('id');
    const b = await readJson<{ theme?: unknown; files?: unknown }>(c, BODY);
    if (b.theme !== undefined && (b.theme as ThemePack)?.id !== id) throw badRequest(`theme.id must be ${id}`);
    try {
      const d = s.patch(id, decodeFiles(b.theme, b.files, true));
      changed(c, [id], d.rev);
      return c.json(d);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.delete('/api/next/themes/:id', (c) => {
    const s = themes(c);
    const id = c.req.param('id');
    try {
      s.remove(id);
    } catch (e) {
      return fail(c, e);
    }
    changed(c, [id]);
    return c.json({ ok: true });
  });
}
