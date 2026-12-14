/**
 * Subscription sign-in routes (Settings > Models > Subscriptions, setup step
 * 2). Contract in core/src/client/index.ts; the work is in cliproxy/index.ts.
 * Keys and tokens never appear in an answer.
 *
 * The owner works on the hub's CLIProxyAPI. A member works on their own one
 * (cliproxy/member.ts, docs/design/ACCOUNTS.md 12): PUT only turns it on, and
 * signing out their last plan stops it and deletes its folder.
 *
 *   GET    /api/subscriptions                          status (local: this request came from the hub's own computer)
 *   PUT    /api/subscriptions                          { mode?, url?, key?, managementKey? }; a member: { mode: 'builtin' } only
 *   GET    /api/cliproxy/update                        self-update state (cliproxy/updater.ts)
 *   POST   /api/cliproxy/update                        { tag? } install a newer stable release now, roll back when a check fails
 *   POST   /api/cliproxy/rollback                      put the copy before the last update back
 *   PUT    /api/cliproxy/update/channel                { channel: stable|off, trust? }
 *   GET    /api/models/discover                        Find new models: the last run (cliproxy/discover.ts)
 *   POST   /api/models/discover                        run it now: refresh, diff, probe, research the gaps
 *   POST   /api/models/discover/:id/update             install the CLIProxyAPI release the research named (the updater)
 *   POST   /api/models/discover/:id/wait               the 3-hourly run checks it again
 *   POST   /api/subscriptions/signin                   { provider } -> { state, url, flow, userCode?, caught }
 *   GET    /api/subscriptions/signin/:state            wait, ok, error, cancelled
 *   POST   /api/subscriptions/signin/:state/callback   { url } the address from the browser bar
 *   DELETE /api/subscriptions/signin/:state            cancel
 *   DELETE /api/subscriptions/accounts/:name           remove an account
 *   POST   /api/subscriptions/accounts/:name/refresh   ask the provider for a new token
 */
import type { Hono } from 'hono';
import type { SubscriptionsSettingsInput } from '@conclave/core/client/index.ts';
import type { HonoEnv, ServerContext } from './context';
import { HttpError, actorOf, auditFor, isDirectLocal, readJson } from './http';
import { OWNER_ONLY, accountOf } from './scope';
import { plansFor } from './cliproxy/member';

export function registerSubscriptionRoutes(app: Hono<HonoEnv>, ctx: ServerContext): void {
  const { cliproxy, engine } = ctx;

  const audit = auditFor(engine);
  // the caller's plans: the hub's for the owner, their own for a member
  const mine = (c: Parameters<typeof accountOf>[0]) => plansFor(ctx, accountOf(c));

  // Owner-only in route-policy.ts; never route these through member plans.
  app.get('/api/subscriptions/models/extra', (c) => c.json(cliproxy.modelExtras()));
  app.post('/api/subscriptions/models/extra', async (c) => c.json(await cliproxy.addModelExtra(await readJson(c))));
  app.delete('/api/subscriptions/models/extra/:vendor/:id', async (c) => c.json(await cliproxy.removeModelExtra(c.req.param('vendor'), c.req.param('id'))));

  app.get('/api/subscriptions', (c) => {
    const { member } = mine(c);
    return c.json(member ? ctx.memberPlans.status(member) : { ...cliproxy.status(), local: isDirectLocal(c) });
  });

  app.put('/api/subscriptions', async (c) => {
    const body = await readJson<SubscriptionsSettingsInput>(c);
    const { member } = mine(c);
    if (member) {
      // a member's own CLIProxyAPI always runs on the hub; how the hub reaches one is the owner's
      if (body.mode !== 'builtin' || body.url !== undefined || body.key !== undefined || body.managementKey !== undefined) throw new HttpError(403, OWNER_ONLY);
      return c.json(await ctx.memberPlans.start(member));
    }
    const before = cliproxy.mode();
    const status = await cliproxy.set(body);
    const parts = [
      status.mode !== before && `mode ${status.mode}`,
      body.url !== undefined && status.external && `address ${status.external.url}`,
      typeof body.key === 'string' && body.key.trim() && 'client key saved',
      body.managementKey === null ? 'management key removed' : typeof body.managementKey === 'string' && body.managementKey.trim() && 'management key saved',
    ].filter(Boolean);
    if (parts.length) audit(c, 'subscriptions.mode', parts.join(', '));
    return c.json({ ...status, local: isDirectLocal(c) });
  });

  // Owner-only in route-policy.ts: the hub's CLIProxyAPI program, shared with members
  app.get('/api/cliproxy/update', (c) => c.json(cliproxy.updateStatus() ?? null));
  app.post('/api/cliproxy/update', async (c) => {
    const body = await readJson<{ tag?: unknown }>(c).catch(() => ({}) as { tag?: unknown });
    return c.json({ ...(await cliproxy.update(actorOf(c), body.tag)), local: isDirectLocal(c) });
  });
  app.post('/api/cliproxy/rollback', async (c) => c.json({ ...(await cliproxy.rollbackNow(actorOf(c))), local: isDirectLocal(c) }));
  app.put('/api/cliproxy/update/channel', async (c) => {
    const body = await readJson<{ channel?: unknown; trust?: unknown }>(c);
    const st = cliproxy.setChannel(body);
    audit(c, 'subscriptions.update', `channel ${body.channel}${body.trust !== undefined ? `, trust ${body.trust}` : ''}`);
    return c.json(st);
  });

  // Owner-only in route-policy.ts: probes spend the owner's plans
  app.get('/api/models/discover', (c) => c.json(cliproxy.discovery()));
  app.post('/api/models/discover', async (c) => c.json(await cliproxy.discover(true)));
  // { confirm: true } installs a release that fails the automatic gates, after the owner saw why
  app.post('/api/models/discover/:id/update', async (c) => {
    const body = await readJson<{ confirm?: unknown }>(c).catch(() => ({}) as { confirm?: unknown });
    const r = await cliproxy.updateForModel(actorOf(c), c.req.param('id'), body.confirm === true);
    return c.json('confirm' in r ? r : { ...r, local: isDirectLocal(c) });
  });
  app.post('/api/models/discover/:id/wait', (c) => c.json(cliproxy.waitForModel(c.req.param('id'))));

  app.post('/api/subscriptions/signin', async (c) => {
    const body = await readJson<{ provider?: unknown }>(c);
    return c.json(await mine(c).cliproxy.startSignIn(body.provider, isDirectLocal(c), actorOf(c)));
  });

  app.get('/api/subscriptions/signin/:state', async (c) => c.json(await mine(c).cliproxy.signIn(c.req.param('state'))));

  app.post('/api/subscriptions/signin/:state/callback', async (c) => {
    const body = await readJson<{ url?: unknown }>(c);
    return c.json(await mine(c).cliproxy.finishSignIn(c.req.param('state'), body.url));
  });

  app.delete('/api/subscriptions/signin/:state', async (c) => c.json(await mine(c).cliproxy.cancelSignIn(c.req.param('state'))));

  app.delete('/api/subscriptions/accounts/:name', async (c) => {
    const { cliproxy: own, member } = mine(c);
    const status = await own.removeAccount(c.req.param('name'), actorOf(c));
    // a member's last plan: their CLIProxyAPI stops and its folder goes
    return c.json(member ? await ctx.memberPlans.afterRemove(member) : { ...status, local: isDirectLocal(c) });
  });

  app.post('/api/subscriptions/accounts/:name/refresh', async (c) => {
    const { cliproxy: own, member } = mine(c);
    const status = await own.refreshAccount(c.req.param('name'), actorOf(c));
    return c.json(member ? ctx.memberPlans.status(member) : { ...status, local: isDirectLocal(c) });
  });
}
