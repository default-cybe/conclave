/**
 * The review desk across projects (core review/notes.ts): the caller's own Security
 * sessions' finding notices, and a note and fix on each. Someone else's finding, or a
 * message that is not one, answers 404 like an unknown id. Notes are never logged.
 * Also the Bug dashboard's list (core review/bugs.ts), which only the agent's tools write.
 */
import type { Hono } from 'hono';
import { ReviewConflictError, ReviewInputError, ReviewNotes } from '@conclave/core/review/notes.ts';
import { BugStore } from '@conclave/core/review/bugs.ts';
import type { HonoEnv, ServerContext } from './context';
import { HttpError, badRequest, notFound, readJson } from './http';
import { accountOf } from './scope';

// 4000 characters each, a revision and the JSON around them
const BODY_MAX = 64 * 1024;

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

  app.patch('/api/review/findings/:messageId', async (c) => {
    const b = await readJson<Record<string, unknown>>(c, BODY_MAX);
    const row = run(() => notes.save(accountOf(c), c.req.param('messageId'), { note: b.note, fix: b.fix, revision: b.revision }));
    if (!row) throw notFound('No such finding');
    return c.json(row);
  });
}
