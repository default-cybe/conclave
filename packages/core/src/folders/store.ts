/**
 * Chat folders: folders a person makes to hold chats from any project folder
 * or device. A chat lives in at most one folder; deleting a folder keeps its
 * chats. The tables are made here with CREATE TABLE IF NOT EXISTS, as
 * projects/store.ts does, so no shared migration index is needed.
 */
import type { ChatFolder, ChatFolderPatch } from '../client/folders';
import type { Db } from '../storage/db';
import { newId } from '../util/ids';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS chat_folders (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT,
  icon TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_folders_account ON chat_folders(account_id, position);
CREATE TABLE IF NOT EXISTS chat_folder_items (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  folder_id TEXT NOT NULL REFERENCES chat_folders(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  added_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_folder_items_folder ON chat_folder_items(folder_id);
`;

export type { ChatFolder, ChatFolderPatch };

export const FOLDER_COLORS = ['violet', 'blue', 'teal', 'green', 'amber', 'orange', 'red', 'pink', 'gray'] as const;
export const FOLDER_ICONS = ['folder', 'star', 'code', 'shield', 'book', 'flask', 'home', 'briefcase', 'image', 'music'] as const;

/** Most folders one account may have. */
export const FOLDER_LIMIT = 200;

type Row = Record<string, any>;

export class ChatFolderStore {
  constructor(readonly db: Db) {
    db.exec(SCHEMA);
  }

  list(accountId: string): ChatFolder[] {
    const rows = this.db.query('SELECT * FROM chat_folders WHERE account_id = ? ORDER BY position, created_at').all(accountId) as Row[];
    const items = this.db.query('SELECT session_id, folder_id FROM chat_folder_items WHERE account_id = ? ORDER BY added_at DESC').all(accountId) as Row[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      ...(r.color ? { color: r.color } : {}),
      ...(r.icon ? { icon: r.icon } : {}),
      position: r.position,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      sessions: items.filter((i) => i.folder_id === r.id).map((i) => i.session_id as string),
    }));
  }

  get(accountId: string, id: string): ChatFolder | undefined {
    return this.list(accountId).find((f) => f.id === id);
  }

  create(accountId: string, input: { name: string; color?: string; icon?: string }, now = Date.now()): ChatFolder {
    const n = this.db.query('SELECT COUNT(*) AS n FROM chat_folders WHERE account_id = ?').get(accountId) as Row | null;
    if ((n?.n ?? 0) >= FOLDER_LIMIT) throw new Error(`At most ${FOLDER_LIMIT} folders`);
    const id = newId('cf');
    const max = this.db.query('SELECT MAX(position) AS m FROM chat_folders WHERE account_id = ?').get(accountId) as Row | null;
    this.db
      .query('INSERT INTO chat_folders (id, account_id, name, color, icon, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, accountId, input.name, input.color ?? null, input.icon ?? null, (max?.m ?? -1) + 1, now, now);
    return this.get(accountId, id)!;
  }

  update(accountId: string, id: string, patch: ChatFolderPatch, now = Date.now()): ChatFolder | undefined {
    const f = this.get(accountId, id);
    if (!f) return undefined;
    const color = patch.color === null ? null : (patch.color ?? f.color ?? null);
    const icon = patch.icon === null ? null : (patch.icon ?? f.icon ?? null);
    this.db.query('UPDATE chat_folders SET name = ?, color = ?, icon = ?, updated_at = ? WHERE id = ? AND account_id = ?').run(patch.name ?? f.name, color, icon, now, id, accountId);
    return this.get(accountId, id);
  }

  /** Delete the folder only: its chats stay, unfiled. */
  remove(accountId: string, id: string): boolean {
    return this.db.transaction(() => {
      this.db.query('DELETE FROM chat_folder_items WHERE folder_id = ? AND account_id = ?').run(id, accountId);
      return this.db.query('DELETE FROM chat_folders WHERE id = ? AND account_id = ?').run(id, accountId).changes > 0;
    })();
  }

  /** New order: ids not named keep their place after the named ones. */
  reorder(accountId: string, ids: string[]): ChatFolder[] {
    const all = this.list(accountId).map((f) => f.id);
    const order = [...ids.filter((i) => all.includes(i)), ...all.filter((i) => !ids.includes(i))];
    const q = this.db.query('UPDATE chat_folders SET position = ? WHERE id = ? AND account_id = ?');
    this.db.transaction(() => order.forEach((id, i) => q.run(i, id, accountId)))();
    return this.list(accountId);
  }

  /** Put a chat in a folder (moving it out of any other), or out of every folder with null. */
  file(accountId: string, sessionId: string, folderId: string | null, now = Date.now()): void {
    // one transaction: a failed insert never leaves the chat out of its old folder
    this.db.transaction(() => {
      this.db.query('DELETE FROM chat_folder_items WHERE session_id = ? AND account_id = ?').run(sessionId, accountId);
      if (folderId) this.db.query('INSERT INTO chat_folder_items (session_id, folder_id, account_id, added_at) VALUES (?,?,?,?)').run(sessionId, folderId, accountId, now);
    })();
  }
}
