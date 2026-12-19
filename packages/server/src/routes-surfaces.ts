import type { Context, Hono } from 'hono';
import { CAPS, KIT, SURFACE_CATALOG, only } from '@conclave/core/surface/spec';
import type { HonoEnv, ServerContext } from './context';
import { badRequest, HttpError, readJson } from './http';
import { accountOf, nextOn, ownSession } from './scope';

export function registerSurfaceRoutes(app: Hono<HonoEnv>, {engine}: ServerContext) {
  function owner(c: Context<HonoEnv>) {
    if (!nextOn(engine,c) || accountOf(c) !== 'owner') throw new HttpError(404,'Not found');
    return engine.surfaces;
  }
  function settings(c: Context<HonoEnv>) {
    const store = owner(c);
    const id = c.req.query('sessionId');
    if (!(id ? store.enabled(ownSession(engine,c,id)) : store.globalEnabled())) throw new HttpError(404,'Not found');
    return store;
  }
  function session(c: Context<HonoEnv>) {
    const store = owner(c);
    const id = ownSession(engine,c,c.req.param('id'));
    if (!store.enabled(id)) throw new HttpError(404,'Not found');
    return store;
  }
  app.get('/api/sessions/:id/surfaces', c => c.json(session(c).snapshot(c.req.param('id'))));
  app.post('/api/sessions/:id/surface-offers/:oid', async c => {
    const store = session(c);
    const body = await readJson(c,1024);
    if (only(body,'reopen baseRevision') && body.reopen === true && typeof body.baseRevision === 'number') return c.json(store.reopen(c.req.param('id'),c.req.param('oid'),body.baseRevision));
    if (!only(body,'accept baseRevision') || typeof body.accept !== 'boolean' || typeof body.baseRevision !== 'number' || !Number.isSafeInteger(body.baseRevision)) throw badRequest('Expected accept');
    return c.json(store.decide(c.req.param('id'),c.req.param('oid'),body.accept,body.baseRevision));
  });
  app.post('/api/sessions/:id/surfaces/:sid/input', async c => c.json(await session(c).input(c.req.param('id'),c.req.param('sid'),await readJson(c,CAPS.patch))));
  app.patch('/api/sessions/:id/surfaces/:sid/layout', async c => c.json(session(c).layout(c.req.param('id'),c.req.param('sid'),await readJson(c,CAPS.patch))));
  app.delete('/api/sessions/:id/surfaces/:sid', c => c.json(session(c).close(c.req.param('id'),c.req.param('sid'),Number(c.req.query('baseRevision')))));
  app.get('/api/sessions/:id/surfaces/:sid/assets/:assetId', async c => {
    const file = await session(c).asset(c.req.param('id'),c.req.param('sid'),c.req.param('assetId'));
    return new Response(new Uint8Array(file.bytes),{headers:{'Content-Type':file.mediaType,'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store', 'Content-Security-Policy':"default-src 'none'; sandbox"}});
  });
  app.get('/api/next/surface-catalog', c => {
    settings(c);
    return c.json({catalogId:SURFACE_CATALOG,kit:KIT,caps:CAPS});
  });
  app.get('/api/next/surface-templates', c => c.json({templates:settings(c).templates()}));
  app.post('/api/next/surface-templates', async c => c.json(owner(c).saveTemplate(await readJson(c,CAPS.spec))));
  app.patch('/api/next/surface-templates/:id', async c => c.json(settings(c).changeTemplate(c.req.param('id'),await readJson(c,1024))));
  app.delete('/api/next/surface-templates/:id', c => c.json(settings(c).changeTemplate(c.req.param('id'),Number(c.req.query('baseRevision')))));
}
