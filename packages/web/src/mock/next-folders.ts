/**
 * Mock chat folders (server routes-folders.ts) for the Next look: only the
 * owner with ?next=1 gets them, everyone else gets 404 like a real hub.
 * Seeds two folders with chats from different devices and modes, so the
 * side panel shows the "from any folder or device" case.
 */
import type { ChatFolder } from '@conclave/core/client/folders';
import type { MockCtx } from './index';

const COLORS = ['violet', 'blue', 'teal', 'green', 'amber', 'orange', 'red', 'pink', 'gray'];
const ICONS = ['folder', 'star', 'code', 'shield', 'book', 'flask', 'home', 'briefcase', 'image', 'music'];

export function registerNextFolders(ctx: MockCtx, granted: boolean) {
  const t = Date.now();
  const list: ChatFolder[] = [
    { id: 'cf_uni', name: 'CMU', color: 'blue', icon: 'book', position: 0, createdAt: t, updatedAt: t, sessions: ['c_sock', 's_os', 'c_capstone'] },
    { id: 'cf_lab', name: 'Homelab', color: 'teal', icon: 'home', position: 1, createdAt: t, updatedAt: t, sessions: ['c_caddy', 's_backup', 'c_pbs', 'c_immich'] },
    { id: 'cf_bounty', name: 'Bounties', color: 'amber', icon: 'shield', position: 2, createdAt: t, updatedAt: t, sessions: [] },
  ];
  const gate = () => {
    if (!granted) ctx.fail(404, 'Not found');
  };
  const out = () => {
    const copy = structuredClone(list.sort((a, b) => a.position - b.position));
    ctx.emit({ type: 'chatfolders.updated', accountId: 'owner', folders: copy });
    return copy;
  };
  const find = (id: string) => list.find((f) => f.id === id) ?? ctx.fail(404, 'No such folder');
  const check = (b: Record<string, unknown>) => {
    if (b.name !== undefined && (typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > 60)) ctx.fail(400, 'name is required');
    if (b.color != null && !COLORS.includes(b.color as string)) ctx.fail(400, 'bad color');
    if (b.icon != null && !ICONS.includes(b.icon as string)) ctx.fail(400, 'bad icon');
  };

  ctx.on('GET', '/api/chat-folders', () => (gate(), structuredClone(list)));
  ctx.on('POST', '/api/chat-folders', ({ body }) => {
    gate();
    check({ name: body?.name ?? '', ...body });
    const f: ChatFolder = { id: ctx.uid('cf'), name: String(body.name).trim(), ...(body.color ? { color: body.color } : {}), ...(body.icon ? { icon: body.icon } : {}), position: list.length, createdAt: Date.now(), updatedAt: Date.now(), sessions: [] };
    list.push(f);
    out();
    return structuredClone(f);
  });
  ctx.on('PUT', '/api/chat-folders/order', ({ body }) => {
    gate();
    const ids: string[] = body?.ids ?? [];
    const order = [...ids.filter((i) => list.some((f) => f.id === i)), ...list.map((f) => f.id).filter((i) => !ids.includes(i))];
    for (const f of list) f.position = order.indexOf(f.id);
    return out();
  });
  ctx.on('PUT', '/api/chat-folders/items/:id', ({ params, body }) => {
    gate();
    const sid = params[0];
    if (!ctx.db.sessions.has(sid)) ctx.fail(404, 'No such chat');
    const to = body?.folderId as string | null;
    if (to) find(to);
    for (const f of list) f.sessions = f.sessions.filter((s) => s !== sid);
    if (to) find(to).sessions.unshift(sid);
    return out();
  });
  ctx.on('PATCH', '/api/chat-folders/:id', ({ params, body }) => {
    gate();
    check(body ?? {});
    const f = find(params[0]);
    if (body.name !== undefined) f.name = String(body.name).trim();
    if (body.color !== undefined) body.color === null ? delete f.color : (f.color = body.color);
    if (body.icon !== undefined) body.icon === null ? delete f.icon : (f.icon = body.icon);
    f.updatedAt = Date.now();
    out();
    return structuredClone(f);
  });
  ctx.on('DELETE', '/api/chat-folders/:id', ({ params }) => {
    gate();
    find(params[0]);
    list.splice(
      list.findIndex((f) => f.id === params[0]),
      1,
    );
    out();
    return { ok: true };
  });
}
