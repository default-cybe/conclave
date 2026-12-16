/**
 * Chat folders (core folders/store.ts), part of the Next look. Only the
 * hub's owner, and only on a hub with ui.next on: everyone else gets 404, the
 * same as a hub without these routes.
 */
import type { Context, Hono } from 'hono';
import { ChatFolderStore, FOLDER_COLORS, FOLDER_ICONS, FOLDER_LIMIT, type ChatFolderPatch } from '@conclave/core/folders/store.ts';
import type { HonoEnv, ServerContext } from './context';
import { HttpError, badRequest, notFound, readJson } from './http';
import { accountOf, nextOn } from './scope';

function name(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw badRequest('name is required');
  if (v.trim().length > 60) throw badRequest('name is longer than 60 characters');
  return v.trim();
}

function pick<T extends readonly string[]>(v: unknown, list: T, field: string): T[number] | null | undefined {
  if (v === undefined || v === null) return v as null | undefined;
  if (typeof v !== 'string' || !list.includes(v)) throw badRequest(`${field} must be one of ${list.join(', ')}`);
  return v as T[number];
}

export function registerFolderRoutes(app: Hono<HonoEnv>, ctx: ServerContext): void {
  let store: ChatFolderStore | undefined;
  const folders = (c: Context<HonoEnv>) => {
    if (!nextOn(ctx.engine, c)) throw new HttpError(404, 'Not found');
    return (store ??= new ChatFolderStore(ctx.engine.repos.db));
  };
  // every write tells the account's other devices, with the fresh list
  const changed = (s: ChatFolderStore, accountId: string) => {
    const list = s.list(accountId);
    ctx.engine.bus.emit({ type: 'chatfolders.updated', accountId, folders: list });
    return list;
  };

  app.get('/api/chat-folders', (c) => c.json(folders(c).list(accountOf(c))));

  app.post('/api/chat-folders', async (c) => {
    const s = folders(c);
    const b = await readJson<Record<string, unknown>>(c);
    const acct = accountOf(c);
    const input = { name: name(b.name), color: pick(b.color, FOLDER_COLORS, 'color') ?? undefined, icon: pick(b.icon, FOLDER_ICONS, 'icon') ?? undefined };
    if (s.list(acct).length >= FOLDER_LIMIT) throw badRequest(`At most ${FOLDER_LIMIT} folders`);
    const f = s.create(acct, input);
    changed(s, acct);
    return c.json(f, 201);
  });

  app.put('/api/chat-folders/order', async (c) => {
    const s = folders(c);
    const b = await readJson<{ ids?: unknown }>(c);
    if (!Array.isArray(b.ids) || b.ids.some((i) => typeof i !== 'string')) throw badRequest('ids must be a list of folder ids');
    s.reorder(accountOf(c), b.ids as string[]);
    return c.json(changed(s, accountOf(c)));
  });

  app.patch('/api/chat-folders/:id', async (c) => {
    const s = folders(c);
    const b = await readJson<Record<string, unknown>>(c);
    const patch: ChatFolderPatch = {
      ...(b.name !== undefined ? { name: name(b.name) } : {}),
      ...(b.color !== undefined ? { color: pick(b.color, FOLDER_COLORS, 'color') } : {}),
      ...(b.icon !== undefined ? { icon: pick(b.icon, FOLDER_ICONS, 'icon') } : {}),
    };
    const f = s.update(accountOf(c), c.req.param('id'), patch);
    if (!f) throw notFound('No such folder');
    changed(s, accountOf(c));
    return c.json(f);
  });

  app.delete('/api/chat-folders/:id', (c) => {
    const s = folders(c);
    if (!s.remove(accountOf(c), c.req.param('id'))) throw notFound('No such folder');
    changed(s, accountOf(c));
    return c.json({ ok: true });
  });

  // put a chat in a folder, or take it out with folderId null
  app.put('/api/chat-folders/items/:sessionId', async (c) => {
    const s = folders(c);
    const acct = accountOf(c);
    const sid = c.req.param('sessionId');
    const session = ctx.engine.getSession(sid);
    if (!session || (session.accountId ?? acct) !== acct) throw notFound('No such chat');
    const b = await readJson<{ folderId?: unknown }>(c);
    const folderId = b.folderId === null ? null : typeof b.folderId === 'string' ? b.folderId : undefined;
    if (folderId === undefined) throw badRequest('folderId must be a folder id or null');
    if (folderId && !s.get(acct, folderId)) throw notFound('No such folder');
    s.file(acct, sid, folderId);
    return c.json(changed(s, acct));
  });
}
