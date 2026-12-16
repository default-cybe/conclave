/**
 * Average generation speed per model (the Next look's Usage page): output
 * tokens over stream time after the first token, summed over the caller's
 * replies in the range (ratio of sums, never an average of rates). Read from
 * the messages' own usage (ttftMs, streamMs), the same numbers a reply's tok/s
 * uses. Owner with ui.next only: everyone else gets 404.
 */
import type { Hono } from 'hono';
import type { HonoEnv, ServerContext } from './context';
import { HttpError } from './http';
import { accountOf, nextOn } from './scope';

export interface ModelSpeedDto {
  model: string;
  /** Output tokens of the replies counted. */
  tokens: number;
  /** Generation time (streamMs - ttftMs), summed. */
  genMs: number;
  /** Replies (model calls) counted. */
  calls: number;
  chats: number;
}

const DAY = 86_400_000;

export function registerNextSpeedRoutes(app: Hono<HonoEnv>, ctx: ServerContext): void {
  app.get('/api/next/model-speed', (c) => {
    if (!nextOn(ctx.engine, c)) throw new HttpError(404, 'Not found');
    const days = Math.min(90, Math.max(1, Number(c.req.query('days')) || 30));
    const since = Date.now() - days * DAY;
    // messages_created (storage/db.ts) bounds the scan to the range
    const rows = ctx.engine.repos.db
      .query(
        `SELECT m.model AS model,
                SUM(json_extract(m.usage, '$.outputTokens')) AS tokens,
                SUM(json_extract(m.usage, '$.streamMs') - json_extract(m.usage, '$.ttftMs')) AS genMs,
                COUNT(*) AS calls,
                COUNT(DISTINCT m.session_id) AS chats
           FROM messages m JOIN sessions s ON s.id = m.session_id
          WHERE m.created_at >= ? AND m.role = 'assistant' AND m.model IS NOT NULL AND m.usage IS NOT NULL
            AND s.account_id = ?
            AND json_extract(m.usage, '$.outputTokens') > 0
            AND json_extract(m.usage, '$.ttftMs') IS NOT NULL
            AND json_extract(m.usage, '$.streamMs') - json_extract(m.usage, '$.ttftMs') > 0
          GROUP BY m.model
          ORDER BY tokens DESC
          LIMIT 50`,
      )
      .all(since, accountOf(c)) as ModelSpeedDto[];
    return c.json({ days, models: rows });
  });
}
