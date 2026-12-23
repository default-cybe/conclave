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
  /** Id of the mail account whose plus addresses its chats sign test accounts up with; empty or absent for none. */
  inbox?: string;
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
export type SecurityProjectPatch = Partial<Pick<SecurityProject, 'name' | 'brief' | 'inbox' | 'archived' | 'updatedAt'>>;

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
  /** When live hosts may be tested, in words, one per scope file that limits it. */
  hours?: string[];
  /** The program's own headers, "Name: value". */
  headers?: string[];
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
  /** What was tested, clean results included, newest first. Absent from an older hub, as retests. */
  tests?: SecurityTest[];
  /** Every retest of a finding or bug, newest first. */
  retests?: SecurityRetest[];
  /** The test accounts its chats act as, with no secret in them. */
  logins?: SecurityLogin[];
}

/** One role login as the hub shows it. */
export interface SecurityLogin {
  id: string;
  /** What a chat calls it, one word like tenant-b. */
  label: string;
  /** Hosts or globs it may be sent to. */
  hosts: string[];
  username: string;
  /** Names of the headers it sets; their values are never sent back. */
  headers: string[];
  /** A password is saved. */
  password: boolean;
  updatedAt: number;
}

/** POST /api/security/projects/:id/logins, and PATCH .../logins/:loginId, where a field left out stays. The values are write only. */
export interface SecurityLoginInput {
  label?: string;
  hosts?: string[];
  username?: string;
  headers?: Record<string, string>;
  /** null removes it. */
  password?: string | null;
}

export const LOGIN_MAX = { logins: 10, headers: 20, value: 8000, username: 256 } as const;

/** `blocked`: a guard answered before the check under test could. */
export const TEST_RESULTS = ['clean', 'vulnerable', 'blocked', 'unclear'] as const;
export const RETEST_RESULTS = ['still', 'fixed', 'unclear'] as const;

/** The newest test of one entry point for one weakness as one role. */
export interface SecurityTest {
  entry: string;
  /** A hunt class or a CWE. */
  weakness: string;
  /** The role login's label, or '' for none. */
  role: string;
  result: (typeof TEST_RESULTS)[number];
  evidence: string;
  sessionId: string;
  at: number;
}

export interface SecurityRetest {
  id: string;
  /** The finding's or the bug's id. */
  subject: string;
  result: (typeof RETEST_RESULTS)[number];
  evidence: string;
  sessionId: string;
  at: number;
}

export const TEST_TEXT_MAX = { entry: 300, weakness: 60, role: 60, evidence: 1000 } as const;

export const PROJECT_TEXT_MAX = { name: 80, cwd: 1000, brief: 4000, host: 253 } as const;
export const PROJECT_HOSTS_MAX = 100;
export const FINDINGS_MAX = 500;
