/** Chat folder DTOs (folders/store.ts, server routes-folders.ts), pure so apps can import them. */
export interface ChatFolder {
  id: string;
  name: string;
  color?: string;
  icon?: string;
  position: number;
  createdAt: number;
  updatedAt: number;
  /** Session ids in this folder, newest added first. */
  sessions: string[];
}

export interface ChatFolderPatch {
  name?: string;
  color?: string | null;
  icon?: string | null;
}
