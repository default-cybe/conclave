/**
 * Security project DTOs (security/projects.ts, tools/security-project.ts, server routes-review.ts), pure so apps can import them.
 * A project is one target: a hunt folder on a device. Every Security session of the account in that folder belongs to it,
 * so its chats share the scope file, the findings, the entry points, the sweeps and the notes.
 */
import type { Bug } from './bugs';
import type { ReviewRow, ReviewSurface } from './review';

export interface SecurityProject {
  id: string;
  name: string;
  device: string;
  cwd: string;
  /** What every chat of the project is told first: the goal, accounts to use, what to leave alone. */
  brief: string;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

/** GET /api/security/projects: the caller's own, last worked in first. */
export interface SecurityProjectList {
  items: Array<SecurityProject & { sessions: number; running: number; confirmed: number; partial: number; entries: number; lastAt: number }>;
}

/** POST /api/security/projects. Makes the folder and its scope.yaml when they are missing; an existing scope.yaml is never changed. */
export interface SecurityProjectInput {
  name: string;
  device: string;
  cwd: string;
  brief?: string;
  /** Hosts or globs the owner typed, for a new scope.yaml. */
  inScope?: string[];
  outOfScope?: string[];
}

/** PATCH /api/security/projects/:id. `updatedAt` is that of the copy the change was made from: 409 when the project changed since. */
export type SecurityProjectPatch = Partial<Pick<SecurityProject, 'name' | 'brief' | 'archived' | 'updatedAt'>>;

/** scope.yaml as the scope guard reads it. `none`: no file. `offline`: the device cannot be read now. */
export interface SecurityScopeView {
  state: 'ok' | 'none' | 'bad' | 'offline';
  /** Why it is bad. */
  why?: string;
  files: string[];
  programs: string[];
  inScope: string[];
  outOfScope: string[];
  lab: string[];
  expires?: string;
}

/** One class a hunt swept: `checked` under `sites` is a partial sweep. */
export interface SecuritySweep {
  huntClass: string;
  sites: number;
  checked: number;
  leads: number;
  sessionId: string;
  at: number;
}

export interface SecurityProjectSession {
  id: string;
  title: string;
  status: string;
  model: string;
  createdAt: number;
  updatedAt: number;
  findings: number;
}

/** GET /api/security/projects/:id. */
export interface SecurityProjectDetail {
  project: SecurityProject;
  scope: SecurityScopeView;
  /** Newest worked in first. Never an incognito or shared one. */
  sessions: SecurityProjectSession[];
  /** Newest first, at most FINDINGS_MAX. */
  findings: ReviewRow[];
  /** More findings than were sent. */
  more: boolean;
  surface: ReviewSurface[];
  /** The newest sweep of each hunt class. */
  sweeps: SecuritySweep[];
  /** Bug dashboard rows whose target is the project's name, case aside. */
  bugs: Bug[];
}

export const PROJECT_TEXT_MAX = { name: 80, cwd: 1000, brief: 4000, host: 253 } as const;
export const PROJECT_HOSTS_MAX = 100;
export const FINDINGS_MAX = 500;
