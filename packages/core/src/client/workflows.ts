/**
 * Workflow engine DTOs (docs/design/ROUND-IMPORT-PATHS-WORKFLOWS.md 3.17,
 * docs/WORKFLOWS.md). The hub side is packages/core/src/workflows.
 */

export type WorkflowRunStatus = 'queued' | 'running' | 'paused' | 'waiting_reset' | 'interrupted' | 'done' | 'failed' | 'stopped' | 'budget';
export type WorkflowCallState = 'queued' | 'running' | 'done' | 'failed' | 'skipped' | 'cached' | 'parked';
export type WorkflowCallKind = 'agent' | 'check' | 'citation' | 'workflow' | 'ask';
/** Where a workflow came from. inline: a script the Workflow tool or the API sent. account: a member's own, under <home>/accounts/<id>/workflows. */
export type WorkflowSource = 'builtin' | 'plugin' | 'user' | 'project' | 'claude-code' | 'inline' | 'account';
export type WorktreeState = 'live' | 'kept' | 'removed' | 'merged' | 'discarded';

export interface WorkflowPhaseDto {
  title: string;
  detail?: string;
  model?: string;
}

/** A workflow's declared arg, for launch forms (meta.args). */
export type WorkflowArgType = 'string' | 'number' | 'boolean';
export interface WorkflowArgFieldDto {
  type: WorkflowArgType;
  description?: string;
  [key: string]: unknown;
}

/** The script's `export const meta`. Unknown keys are kept. */
export interface WorkflowMetaDto {
  name: string;
  description: string;
  whenToUse?: string;
  phases?: WorkflowPhaseDto[];
  /** Declared args the script reads as `args`; drives the typed launch form. */
  args?: Record<string, WorkflowArgFieldDto>;
  /** 'conclave': the script uses the Conclave layer (opts.conclave, lib, meta.permissions) and does not run in Claude Code. */
  runtime?: string;
  permissions?: { allow?: string[]; deny?: string[] };
  [key: string]: unknown;
}

/** GET /api/workflows: one row of the library. */
export interface WorkflowSummary {
  /** The name, or plugin:name for plugin workflows. */
  id: string;
  name: string;
  description: string;
  whenToUse?: string;
  phases: WorkflowPhaseDto[];
  source: WorkflowSource;
  path?: string;
  /** False when the script uses the Conclave layer. */
  portable: boolean;
  /** False when the script cannot load here; error says why. */
  runnable: boolean;
  error?: string;
  /** The declared args of meta, when the script has any: the launch form is built from it. */
  argsSchema?: Record<string, WorkflowArgFieldDto>;
  lastRun?: { id: string; status: WorkflowRunStatus; createdAt: number; finishedAt?: number };
}

/** A saved args preset for one workflow (GET /api/workflows/:id/presets). */
export interface WorkflowPreset {
  id: string;
  workflow: string;
  name: string;
  args: unknown;
  createdAt: number;
}

export interface WorkflowDetail extends WorkflowSummary {
  script: string;
  meta?: WorkflowMetaDto;
}

export interface WorkflowCall {
  seq: number;
  kind: WorkflowCallKind;
  label?: string;
  phase?: string;
  agentType?: string;
  model?: string;
  effort?: string;
  state: WorkflowCallState;
  attempt: number;
  childSessionId?: string;
  /** The workflow() call this call ran under. */
  parentSeq?: number;
  lastTool?: string;
  /** A running call whose agent waits on the owner (a tool approval). */
  waiting?: 'approval';
  promptPreview?: string;
  resultPreview?: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  worktree?: { branch: string; path?: string; commit?: string; state: WorktreeState; files?: number };
  /** Why it failed or was skipped. */
  error?: string;
  queuedAt?: number;
  startedAt?: number;
  finishedAt?: number;
  /** Script lines of the call site, innermost first: maps the call to a graph node (client/graph.ts nodeOf). */
  at?: number[];
  /** The model word the call asked for (deep, a provider/model) and where it came from (#419). */
  askedModel?: string;
  modelSource?: ModelSource;
  /** The call started on another family because its own route was busy (#419). */
  overflow?: CallOverflow;
  /** Time it waited for a run or hub slot and host admission before it started. */
  queueMs?: number;
}

/** A run's own #419 controls (run view): other families when busy, priority on the routes, live agents at once. Unset follows the hub. */
export interface RunControls {
  overflow?: boolean;
  priority?: 'low' | 'normal' | 'high';
  concurrency?: number;
}

/** A call whose model request waits on a route now (#419). */
export interface RunWait {
  seq: number;
  route: string;
  label: string;
  /** Requests ahead of it in line. */
  ahead: number;
  /** The route is backing off for this long. */
  pauseMs?: number;
}

/** Where an agent's model came from (#419); only `tier` may move to another family. */
export type ModelSource = 'tier' | 'explicit' | 'pin' | 'profile' | 'inherited';

/** An agent that started on the same tier in another family: from, to, why, and the home route then. */
export interface CallOverflow {
  from: string;
  to: string;
  reason: 'full' | 'cooling' | 'quota';
  waitMs: number;
  at: number;
  /** cooling: when the home route is back. */
  until?: number;
  /** The home route's label ("Claude plans"). */
  fromLabel?: string;
  /** Requests waiting on the home route then. */
  queued?: number;
}

/** One route gate (#419, limits/routes.ts RouteSnapshot). */
export interface RouteDto {
  key: string;
  label: string;
  limit: number;
  ceiling: number;
  ready: number;
  inFlight: number;
  queued: number;
  p50Ms: number;
  p95Ms: number;
  waitMs: number;
  state: 'learning' | 'ok' | 'full' | 'backing_off' | 'cooling';
  until?: number;
  reason?: string;
  rateLimitsHour: number;
  overflowsHour: number;
  retries: number;
  retryBudget: number;
}

/** GET /api/workflows/routes. */
export interface WorkflowRoutesDto {
  adaptive: boolean;
  routes: RouteDto[];
  host: {
    load1: number;
    cores: number;
    memAvailable: number;
    memTotal: number;
    rss: number;
    at: number;
    commands: { running: number; waiting: number; cap: number };
    /** Background commands agents left running; absent on hubs before 0.4.133. */
    background?: Array<{ id: string; sessionId: string; command: string; startedAt: number }>;
    admission: { waiting: number; busy: boolean };
  } | null;
  liveAgents: number;
  hubMax: number;
  /** prev: the old maximums the one-time migration cleared, until Undo or dismiss. */
  migration: { done: boolean; prev?: Partial<Record<'concurrency' | 'hubMax', number>> };
}

export interface WorkflowCounts {
  agents: number;
  queued: number;
  running: number;
  done: number;
  cached: number;
  failed: number;
  skipped: number;
  parked: number;
}

export interface WorkflowRun {
  id: string;
  name: string;
  description?: string;
  source: WorkflowSource;
  status: WorkflowRunStatus;
  /** The session that started it (the Workflow tool's session), if any. */
  sessionId?: string;
  device: string;
  cwd: string;
  phases: WorkflowPhaseDto[];
  /** Index into phases of the current phase, -1 before the first phase() call. */
  phaseIndex: number;
  phaseTitle?: string;
  /** tokens: output tokens; inputTokens: fresh input plus cache writes (cache reads are left out); calls: agent() calls. */
  budget?: { tokens?: number; costUsd?: number; inputTokens?: number; calls?: number };
  /** The run's own #419 controls, when any is set (PATCH /api/workflows/runs/:id/controls). */
  controls?: RunControls;
  /** Calls waiting on a route now (#419): the route, its label, the call's place in line and any backoff. */
  waits?: RunWait[];
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  counts: WorkflowCounts;
  /** Path of the saved script on the hub, for scriptPath reruns. */
  scriptPath?: string;
  portable: boolean;
  background?: boolean;
  /**
   * The Workflow tool call (tool_use id) that started the run, when an agent
   * started it. A session's live card matches its tool call to the run with
   * it on the first workflow.run event, before the call returns.
   */
  toolUseId?: string;
  parentRunId?: string;
  resumedFrom?: string;
  /** waiting_reset: when the parked calls run again. */
  resumeAt?: number;
  error?: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
}

export interface WorkflowLogLine {
  n: number;
  ts: number;
  text: string;
}

export type FindingVerdict = 'fixed' | 'dismissed' | 'ignored';

export interface WorkflowFinding {
  id: string;
  runId: string;
  workflow: string;
  project?: string;
  findingKey: string;
  file?: string;
  line?: number;
  title: string;
  priority?: string;
  proven: boolean;
  votes?: unknown;
  verdict?: FindingVerdict;
  reason?: string;
  data?: Record<string, unknown>;
  createdAt: number;
  decidedAt?: number;
}

export interface WorkflowRunDetail {
  run: WorkflowRun;
  meta?: WorkflowMetaDto;
  calls: WorkflowCall[];
  logs: WorkflowLogLine[];
  result?: unknown;
  findings: WorkflowFinding[];
  /** Findings refuted by verifiers divided by findings checked, when the run had a panel. */
  refutedRate?: number;
}

/** One agent in a WorkflowStatus answer. */
export interface WorkflowStatusAgent {
  seq: number;
  label: string;
  state: WorkflowCallState;
  /** Time it ran: to now while running, start to finish once it ended. Absent while queued. */
  elapsedMs?: number;
  /** The tool it called last, while running. */
  lastTool?: string;
  /** It waits on the owner (a tool approval). */
  waiting?: 'approval';
  error?: string;
}

/**
 * A run as it stands, for the WorkflowStatus tool (tools/workflow-status.ts),
 * which renders it as text for the model. The run's own account only.
 */
export interface WorkflowStatusView {
  runId: string;
  name: string;
  status: WorkflowRunStatus;
  /** Going in this hub process now. */
  live: boolean;
  background: boolean;
  /** The session that started it. */
  sessionId?: string;
  /** -1 before the first phase() call. */
  phaseIndex: number;
  /**
   * The script's phases in order, then any a call named that the meta did
   * not list, then "(no phase)" for agents that ran outside every phase.
   * state is by position: phases before the current one are done.
   */
  phases: Array<{ title: string; state: 'done' | 'current' | 'pending'; agents: WorkflowStatusAgent[] }>;
  counts: WorkflowCounts;
  tokens: { input: number; output: number };
  costUsd: number;
  /** tokens: output tokens; inputTokens: fresh input plus cache writes (cache reads are left out); calls: agent() calls. */
  budget?: { tokens?: number; costUsd?: number; inputTokens?: number; calls?: number };
  /** The run's own error, then each failed or skipped call's (the newest 50 when there are more). */
  errors: Array<{ seq?: number; label?: string; error: string }>;
  /** All errors, including those left out of errors. */
  errorCount: number;
  /** The last log lines, oldest first. */
  logs: WorkflowLogLine[];
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  /** Time it ran: to now while going, start to finish once it ended. */
  elapsedMs?: number;
  /** waiting_reset: when parked calls run again. */
  resumeAt?: number;
}

export interface StartWorkflowInput {
  /** A library workflow by id. */
  name?: string;
  /** An inline script. */
  script?: string;
  /** A script saved on the hub (a run's scriptPath, or under ~/.conclave/workflows). */
  scriptPath?: string;
  args?: unknown;
  sessionId?: string;
  device?: string;
  cwd?: string;
  /** tokens: output tokens; inputTokens: fresh input plus cache writes (cache reads are left out); calls: agent() calls. */
  budget?: { tokens?: number; costUsd?: number; inputTokens?: number; calls?: number };
  resumeFromRunId?: string;
  /** Return at once; the result reaches the session as a <workflow_result> reminder. */
  background?: boolean;
}

export interface WorkflowRunsQuery {
  sessionId?: string;
  status?: WorkflowRunStatus;
  name?: string;
  limit?: number;
}

export type WorktreeAction = 'diff' | 'merge' | 'cherry-pick' | 'discard';

export interface WorktreeActionResult {
  ok: boolean;
  state: WorktreeState;
  /** The diff for 'diff', or the command output. */
  output: string;
}

/** Keep a race's winner: apply its branch to the run's checkout, or open a pull request from the session's branch with it. */
export type KeepWinnerHow = 'apply' | 'pr';

/** The race block a race run returns in its result. */
export interface RaceResult {
  /** The winning call's number, or null when no racer passed the check. */
  winner: number | null;
  reasons: string[];
  arms: Array<{ arm: string; ran: boolean; passed: boolean; seq?: number; model?: string; files?: number; score?: number }>;
}

export interface KeepWinnerResult {
  ok: boolean;
  output: string;
  /** The losers' branches deleted after the winner was kept. */
  discarded: number;
  pr?: { number: number; url: string };
}
