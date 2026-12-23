/**
 * The review desk across projects (core review/notes.ts): the caller's own Security
 * sessions' finding notices, and a note and fix on each. Someone else's finding, or a
 * message that is not one, answers 404 like an unknown id. Notes are never logged.
 * Also the Bug dashboard's list (core review/bugs.ts), which only the agent's tools write,
 * and the security projects.
 */
import type { Context, Hono } from 'hono';
import { ReviewConflictError, ReviewInputError, ReviewNotes } from '@conclave/core/review/notes.ts';
import { BugStore } from '@conclave/core/review/bugs.ts';
import { callbacksOf } from '@conclave/core/security/callback-desk.ts';
import { createSecurityProject, projectLogins, securityProjectDetail } from '@conclave/core/security/project-desk.ts';
import { SecurityProjects } from '@conclave/core/security/projects.ts';
import type { HonoEnv, ServerContext } from './context';
import { HttpError, badRequest, notFound, readJson } from './http';
import { accountOf } from './scope';

// 4000 characters each, a revision and the JSON around them
const BODY_MAX = 64 * 1024;
// two lists of 100 hosts of 253 characters and a 4000 character brief
const PROJECT_BODY_MAX = 128 * 1024;
// 20 headers and a password of 8000 characters each, and 100 hosts
const LOGIN_BODY_MAX = 256 * 1024;

export function registerReviewRoutes(app: Hono<HonoEnv>, ctx: ServerContext): void {
  const notes = new ReviewNotes(ctx.engine.repos.db);
  const run = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (err) {
      if (err instanceof ReviewInputError) throw badRequest(err.message);
      if (err instanceof ReviewConflictError) throw new HttpError(409, err.message);
      throw err;
    }
  };

  app.get('/api/review/findings', (c) => {
    const cursor = c.req.query('cursor') || undefined;
    const sessionId = c.req.query('sessionId') || undefined;
    if (sessionId && sessionId.length > 200) throw badRequest('sessionId is not valid');
    return c.json(run(() => notes.list(accountOf(c), { cursor, sessionId })));
  });

  app.get('/api/bugs', (c) => c.json({ items: new BugStore(ctx.engine.repos.db, accountOf(c)).list() }));

  // security projects (core security/project-desk.ts); there is no delete, archived hides one. Its errors carry their status
  const projects = (c: Context<HonoEnv>) => new SecurityProjects(ctx.engine.repos.db, accountOf(c));
  app.get('/api/security/projects', (c) => c.json({ items: projects(c).list() }));
  app.get('/api/security/projects/:id', async (c) => c.json(await securityProjectDetail(ctx.engine, accountOf(c), c.req.param('id'))));
  app.get('/api/security/projects/:id/callbacks', (c) => c.json(callbacksOf(ctx.engine)?.project(accountOf(c), c.req.param('id')) ?? { tokens: [], hits: [] }));
  app.post('/api/security/projects', async (c) => c.json(await createSecurityProject(ctx.engine, accountOf(c), await readJson<Record<string, unknown>>(c, PROJECT_BODY_MAX))));
  app.patch('/api/security/projects/:id', async (c) => c.json(projects(c).update(c.req.param('id'), await readJson<Record<string, unknown>>(c, PROJECT_BODY_MAX))));

  // role logins: the values only come in, the project's own GET lists the names
  const logins = (c: Context<HonoEnv>) => projectLogins(ctx.engine, accountOf(c), c.req.param('id')!);
  app.post('/api/security/projects/:id/logins', async (c) => c.json(logins(c).save(await readJson<Record<string, unknown>>(c, LOGIN_BODY_MAX))));
  app.patch('/api/security/projects/:id/logins/:loginId', async (c) => c.json(logins(c).save(await readJson<Record<string, unknown>>(c, LOGIN_BODY_MAX), c.req.param('loginId'))));
  app.delete('/api/security/projects/:id/logins/:loginId', (c) => {
    if (!logins(c).remove(c.req.param('loginId'))) throw notFound('No such login');
    return c.json({ ok: true });
  });

  app.patch('/api/review/findings/:messageId', async (c) => {
    const b = await readJson<Record<string, unknown>>(c, BODY_MAX);
    const row = run(() => notes.save(accountOf(c), c.req.param('messageId'), { note: b.note, fix: b.fix, revision: b.revision, status: b.status, statusReason: b.statusReason }));
    if (!row) throw notFound('No such finding');
    return c.json(row);
  });
}
