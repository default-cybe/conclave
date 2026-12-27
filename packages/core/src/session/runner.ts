import type {
  AgentResultRef,
  ApprovalResponse,
  AttachmentReceipt,
  ContentBlock,
  ImageBlock,
  MemoryHit,
  Message,
  QueuedMessage,
  Session,
  SessionMode,
  TextBlock,
  Todo,
  ToolResultBlock,
  ToolUseBlock,
} from '../types';
import type { SendInput, SendResult } from '../client';
import type { ReadMark, Tool, ToolContext, ToolOutput } from '../tools/types';
import { coerceInput, timeoutOutput, validateInput } from '../tools/types';
import type { AgentDef } from '../extensions/types';
import type { ProviderMessage, SystemBlock, ToolSpec } from '../providers/types';
import { ProviderError } from '../providers/types';
import type { Engine } from '../engine/engine';
import { activeMessages, activeStored, buildProviderMessages, lastAssistantText, reminder, isReminder } from './transcript';
import { buildSystemPrompt, subagentCatalog, TOOL_NOTE_TOOLS, type PromptParts } from './prompt';
import { flattenLastToolTurn, isTranscriptShapeError } from './pairing';
import { dropThinking, streamCompletion, takeCallTimings, type Served } from './stream';
import { isTextOnlyImageError, transcribeImages } from './image-text';
import { dropImage, dropPdf, IMAGE_UNREADABLE, withoutImages } from './bad-image';
import { isThinkingBoundError, isUnreadableImageError, isUnreadablePdfError } from '../providers/errors';
import { seesImages } from '../providers/common';
import { pickedName } from '../attachments/prepare';
import { refusalPlanFor } from './member-fallbacks';
import { refusalStepOf, refusalWords, RefusalWalk, servedLabel, stepOfTarget, type FallbackTarget } from './refusal-fallback';
import { hardwareKeySkipWords } from '../providers/access-programs';
import type { BypassAsk } from '../config/schema';
import { callReadOnly, checkPermission, dangerousCommand, machineShell } from './permissions';
import { ReadTool } from '../tools/read';
import { maybeCompact, estimateRequestTokens, meteredTokens, partHash, type TokenMeter } from './compaction';
import { applyClearing, clearsWarm } from './context-edit';
import { afterWokenTurn, handleLimit, limitAgent, limitFallback, nextAccount, switchBack, switchBackModel } from './limits';
import { chainFor, checkChain, limitText, recordAutoSwitch } from './limit-tree';
import { OWNER_ID, isMember, runAs } from '../people/context';
import { accountNextOn } from '../config/next';
import { deviceFolder, runHarnessTurn } from './harness';
import { LoopGuard, type Verdict } from './loop-guard';
import { restoreTurnCheckpoint, startTurnCheckpoint, type TurnCheckpoint } from './checkpoints';
import { markHuntOf } from './scope-guard';
import { runJury } from '../modes/jury';
import { runDebate } from '../modes/debate';
import { loopCheck } from '../modes/loop';
import { defuseFrameworkTags } from './untrusted';
import { friendGuardTurn } from './friend-share';
import { oneLine, truncateMiddle } from '../util/text';
import { newId } from '../util/ids';
import { KEEPS, KIND_NAMES, reduceOutput } from '../tools/compress';
import { logger } from '../util/log';
import { logTurn, type TurnLog } from '../logs/events';
import { memoryRecallBudget } from '../engine/builtin-hooks';
import { STOP_BLOCK_CAP } from '../extensions/hooks';
import { loadPathRules, loadScopedInstructions, type InstructionFile, type PathRule } from '../extensions/instructions';
import { pendingSwitch, switchNote } from '../modes/switch-marker';
import { designTurnBlocks } from './design-brief';
import { movedToMain } from './delegated';
import { EngineError } from '../engine/errors';
import type { Machine } from '../machine/types';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkShareable, outputsDir, usesOutputs } from '../files/share';

const log = logger('runner');

/** Model calls per user turn when config and agent say nothing (config limits.maxSteps, limits.subagentMaxSteps). */
export const DEFAULT_MAX_STEPS = 250;
export const DEFAULT_SUBAGENT_MAX_STEPS = 100;
/** Share of the step budget after which the model gets one note to save progress. */
const STEP_NOTE_AT = 0.8;

/** Why the last agent loop ended, for callers that report it (subagents, routines). */
export type LoopStop = 'done' | 'step_limit' | 'loop_capped' | 'output_limit' | 'refusal' | 'empty_reply' | 'rate_limit' | 'hook' | 'harness' | 'paused';

/** How long Pause lets the call in progress run before it is cut like Stop (SessionRunner.pause). */
export const PAUSE_GRACE_MS = 30_000;

/** File tools after which nested instruction files and path rules for that file are shown (item 11). */
const SCOPED_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit']);
/** File tools that work in a chat's outputs folder instead of the hub user's home. */
const CHAT_FILE_TOOLS = new Set(['Read', 'Write', 'RenderFile']);
/** Longest part of one scoped instruction file shown on a tool result. */
const SCOPED_FILE_CHARS = 4_000;

/** Tools that are safe to run at the same time as others even though they are not read-only. */
const CONCURRENT_TOOLS = new Set(['Task', 'Delegate', 'Consult', 'WebFetch', 'WebSearch']);
/** Continuations after replies cut by the output limit, in a row, before the loop stops. */
const MAX_LENGTH_CONTINUES = 2;
/** Retries of an empty reply per turn. */
const MAX_EMPTY_RETRIES = 1;
/** Compactions in one turn (a long tool loop can fill the window more than once). */
const MAX_COMPACTIONS_PER_TURN = 3;

/** A recalled memory's key in meta.recalledShown: an edit changes its text, an external note has no stable revision. */
const shownKey = (h: MemoryHit) => `${h.id}@${partHash(h.content)}`;

/** Ids seen in meta.recalledShown of these messages. */
const shownIn = (msgs: Message[]) => new Set(msgs.flatMap((m) => (Array.isArray(m.meta?.recalledShown) ? (m.meta.recalledShown as string[]) : [])));

/**
 * The recall reminder: whole entries in rank order while they fit the budget;
 * only those count as shown. When not even the first fits, it goes cut and counts as not shown.
 */
function recallText(hits: MemoryHit[], budget: number): { text: string; shown: MemoryHit[] } {
  const head = 'Relevant memories (from earlier sessions; may be outdated):\n';
  const lines = hits.map((h) => `- [${h.id}] ${h.content}`);
  const shown: MemoryHit[] = [];
  let text = head.trimEnd();
  hits.forEach((h, i) => {
    if (text.length + 1 + lines[i].length <= budget) {
      text += `\n${lines[i]}`;
      shown.push(h);
    }
  });
  if (shown.length) return { text, shown };
  text = `${head}${lines.join('\n')}`;
  return { text: `${text.slice(0, budget)}\n[cut by Conclave: ${text.length - budget} chars over budget]`, shown };
}

export const NOT_RUN_MAX_TOKENS =
  'Not run: your reply hit the output token limit before this call was complete. Send it again in smaller parts, for example a short Write followed by Edit calls.';
export const NOT_RUN_REFUSAL = 'Not run: your reply ended with a refusal, so its tool calls were dropped.';
export const INTERRUPTED = 'Interrupted: the turn was stopped before this call finished. It may have run in part; check the current state before you retry it.';
const CONTINUE_AFTER_OUTPUT_LIMIT =
  'Your last reply hit the output token limit and was cut off. Continue exactly where it stopped, without repeating what you already wrote. Split long output into smaller parts.';
/** Sent before the retry of an empty reply: the same request again tends to get the same empty reply. */
export const CONTINUE_AFTER_EMPTY_REPLY = 'Your last reply was empty. Continue: answer the user, or take the next step of the task.';
/** Sent when the owner resumes a turn that Stop or a hub restart cut (resumeStopped). */
export const RESUME_AFTER_STOP =
  'The user stopped your last turn and has now resumed it. Continue the task from where it stopped. Do not redo steps that already finished; a tool call marked interrupted did not complete.';

/**
 * Only the owner's own sessions get Resume after Stop: a Task child or a
 * workflow agent resumes through its parent or run, and a plain turn there
 * would report to no one.
 */
export function canResumeStopped(s: Pick<Session, 'parentId' | 'meta'>): boolean {
  return (!s.parentId || movedToMain(s)) && !s.meta?.workflow;
}

export function stepBudgetNote(used: number, max: number): string {
  return `Step budget: you have used ${used} of ${max} steps in this turn. Save durable progress now (files, TodoWrite), then continue. Do not stop only because of this note.`;
}

export function stepLimitReminder(max: number): string {
  return `You reached the step limit for this turn (${max} steps). Do not call tools. Reply with a final report: what you did, what you found, what is left, and the next step you recommend.`;
}

/** Sent before the toolless final-answer call after the loop guard stopped the turn. */
export function loopStopReminder(why: string): string {
  return `The loop guard stopped your tool calls for this turn: ${why} Do not call tools. Reply with a final report: what you did, what you found, what is left, and what is blocking you.`;
}

/** No visible text and no tool calls. Thinking alone does not count as a reply. */
function isEmptyReply(content: ContentBlock[]): boolean {
  return !content.some((b) => (b.type === 'text' && b.text.trim()) || b.type === 'tool_use');
}

/** A model's name for the model to read ("Claude Opus 5.5"), else its ref. */
function modelLabel(engine: Engine, ref: string): string {
  try {
    return engine.providers.resolve(ref).info.name || ref;
  } catch {
    return ref;
  }
}

/** Nobody watches the turn as it runs: subagents, loop mode and routines. */
/** A turns row for a user turn. Recap data must never break a turn. */
function startTurn(engine: Engine, sessionId: string, model: string, startedAt: number): string | undefined {
  try {
    return engine.repos.turns.start({ sessionId, model, startedAt, startedBy: engine.sessionAccount(sessionId) });
  } catch (err) {
    log.debug('turn row not written', err);
    return undefined;
  }
}

/** Close a turns row: tool calls since the user message, the account of its last call, how it ended. Returns the tool calls. */
function endTurn(engine: Engine, turnId: string, sessionId: string, userSeq: number, startedAt: number, outcome: string): number | undefined {
  try {
    let tools = 0;
    // only this turn's rows; a shared chat reads through its seat (people/seat-turns.ts)
    const after = engine.sharedTurns.shared(sessionId) ? engine.turnMessages(sessionId).filter((m) => m.seq > userSeq) : engine.repos.messages.list(sessionId, { afterSeq: userSeq });
    for (const m of after) if (m.role === 'assistant') tools += m.content.filter((b) => b.type === 'tool_use').length;
    engine.repos.turns.end(turnId, { tools, outcome, account: engine.repos.usage.lastAccount(sessionId, startedAt) });
    return tools;
  } catch (err) {
    log.debug('turn row not closed', err);
    return undefined;
  }
}

/** One line in the hub's log files per user turn (docs/DESIGN.md 33): ids, model, time, tokens, cost, how it ended. Never the text. */
function logTurnLine(engine: Engine, t: Omit<TurnLog, 'usage'>): void {
  try {
    const u = engine.repos.usage.totals({ sessionId: t.sessionId, from: t.startedAt });
    logTurn({ ...t, ...takeCallTimings(t.sessionId), usage: { calls: u.calls, inputTokens: u.inputTokens, outputTokens: u.outputTokens, cacheReadTokens: u.cacheReadTokens, cacheWriteTokens: u.cacheWriteTokens, costUsd: u.costUsd } });
  } catch {
    /* logging must never break a turn */
  }
}

export function isUnattended(session: Session, mode: SessionMode, depth: number): boolean {
  return depth > 0 || mode === 'loop' || !!session.routineId || (session.tags ?? []).includes('routine');
}

/** Nobody reads the result as it comes: the unattended cases, a headless `conclave run` (tagged cli-run) and a workflow step (tagged workflow). */
export function isHeadless(session: Session, mode: SessionMode, depth: number): boolean {
  const tags = session.tags ?? [];
  return isUnattended(session, mode, depth) || tags.includes('cli-run') || tags.includes('workflow');
}

/**
 * Prompt cache lifetime for a request (config cache.ttl). auto: 5m when
 * nobody waits on the turn, since its requests come seconds apart and a 5m
 * write costs 1.25x input against 2x for 1h; 1h in an interactive session,
 * where the next request after the reply may come minutes later and should
 * still read the history at the cache read price.
 */
export function cacheTtlFor(setting: 'auto' | '5m' | '1h' | undefined, headless: boolean): '5m' | '1h' {
  if (setting === '5m' || setting === '1h') return setting;
  return headless ? '5m' : '1h';
}

interface Queued {
  input: SendInput;
  auto?: boolean;
  /** Continues a turn a usage limit parked (session/limits.ts resumeAfterReset). */
  resume?: boolean;
  /** Resume only a failed native inference, without submitting a user turn again. */
  inference?: boolean;
  /** The model an automatic retry moved away from: the destination is checked against the task's fallback policy at send. */
  autoSwitchFrom?: string;
  /** Started to show pending notes to an idle session. */
  forNotes?: boolean;
  /** Sent by a person while the session was busy: apps show it until it joins the transcript (session.queue). */
  pending?: QueuedMessage;
  /** "Try the next model" on a refused reply: the turn runs again on the next refusal fallback entry, with no new user message. */
  refusal?: { served: Served; reply?: Message };
  /** Work that owns this one turn only (a routine run in the assistant home thread). */
  turn?: TurnHooks;
}

/**
 * A turn that belongs to someone else's work in a shared session (a routine
 * in the assistant home thread): meta marks its user message, start and end
 * run around this turn alone, and end also runs when the turn never starts
 * (Stop drops it). The person's messages never join it as steering.
 */
export interface TurnHooks {
  meta?: Record<string, unknown>;
  start?: () => void;
  end?: () => void;
}

/** How an agentLoop call starts (the "Try the next model" button). */
export interface LoopOptions {
  /** Automatic model selection to authorize when the prepared request is sent. */
  autoSwitchFrom?: string;
  /** The reply that refused (already dropped): the loop starts on the refusal fallback entry after it. reply stands again when no entry answers. */
  refusal?: { served: Served; reply?: Message };
  /** One-turn model override (q.input.model): a limit fallback stays for this turn only. */
  oneTurnModel?: boolean;
}

/** A steering message: it joins the running turn at its next step. */
interface Steer {
  input: SendInput;
  pending: QueuedMessage;
}

/** Where a session's waiting messages are kept (kv), so a hub restart keeps them. */
export const QUEUE_KEY = 'queue.';

/** A waiting message as kept in kv: what runs, and what apps show. */
export interface StoredQueued {
  input: SendInput;
  pending: QueuedMessage;
}

/** What an app may name a waiting message (SendInput.pendingId). */
const PENDING_ID = /^[A-Za-z0-9_-]{6,64}$/;

/** Said to the model with a steering message, as a reminder: apps show only your words. */
export const STEER_NOTE = 'Sent while you were working.';

/** What unqueue found: taken off the queue, its turn already started, or no such message. */
export type UnqueueResult = 'removed' | 'started' | 'missing';

/** The system prompt a runner keeps between steps (SessionRunner.systemFor). */
interface PromptSnapshot {
  /** What the prompt is built from that may change within a session: agent, model, mode, folder, device, switches. */
  key: string;
  parts: PromptParts;
  blocks: SystemBlock[];
  /** agentLoop call (user turn) the instruction files were last read in. */
  loop: number;
}

/** The parts of a prompt read again once per user turn; the same text keeps the snapshot. */
function partsSignature(p: PromptParts): string {
  return JSON.stringify([p.projectInstructions, p.skills.map((k) => [k.name, k.description]), p.isGitRepo, p.testCommand ?? '', p.workspace ?? {}, p.platform, p.shell ?? '', p.hostname ?? '', p.deviceName, p.conclave ?? null, p.modelPin ?? '', p.delegateDevices ?? '', p.securityProject ?? '']);
}

/** Every memory the snapshot shows is still there with the same text (new ones wait for the next rebuild). */
function profileHolds(shown: PromptParts['profile'], now: PromptParts['profile']): boolean {
  if (!shown.length) return true;
  const byId = new Map(now.map((m) => [m.id, m.content]));
  return shown.every((m) => byId.get(m.id) === m.content);
}

/** A note for the model that arrived from outside the loop (a background subagent's result). */
export interface PendingNote {
  surfaceId?: string;
  block: ContentBlock;
  /** Child session the note came from. */
  source?: string;
  /** Start a turn for this note when the session is idle. */
  wake: boolean;
  /** A finished background task's report: the message that carries it says so in meta.agentResults, for the apps' row. */
  result?: AgentResultRef;
}

/**
 * Owns one session's execution: a queue of user inputs and the agent loop.
 * The engine keeps one runner per active session.
 */
export class SessionRunner {
  readonly id: string;
  private queue: Queued[] = [];
  private inferenceError?: ProviderError;
  /** The model the failed inference ran on (a limit fallback may differ from the session's). */
  private inferenceModel?: string;
  /** Models that hit a usage limit earlier in the failed turn: the automatic retry skips them. */
  private inferenceLimited: string[] = [];
  private retryNotice?: string;
  private steering: Steer[] = [];
  /** The waiting message whose turn is starting: listed until its user message is in the transcript, so apps never lose it. */
  private starting?: Queued;
  /** The hub is shutting down: no next turn starts, and what waits stays stored for the next boot. */
  private closed = false;
  private controller?: AbortController;
  running = false;
  readState = new Map<string, number>();
  sessionAllow: string[] = [];
  todos: Todo[] = [];
  /** The todo list as the last periodic reminder showed it in full; an unchanged list gets a one-line cue. */
  private todosShown?: string;
  shellCwd?: string;
  depth = 0;
  /** The input whose turn runs now. */
  private current?: Queued;
  /** Resolves when the current drain finishes (used by subagents and routines). */
  private idleWaiters: Array<() => void> = [];
  private turnStartedAt = 0;
  private surfacePrompt = '';
  /** The turns row of the user turn in progress (Recap data); an ACP harness adds its session id to it. */
  turnId?: string;
  /** SessionStart has fired for this runner (so SessionEnd should fire when it ends). */
  private sessionStarted = false;
  /** Fire SessionStart with this source on the next user turn (after /clear or a compaction). */
  private pendingStart?: 'clear' | 'compact';
  /** Claude's stop_hook_active: false until a Stop hook blocks and the loop continues. */
  private stopHookActive = false;
  /** Notes waiting for the next tool-results message or the next turn. */
  private pendingNotes: PendingNote[] = [];
  private noteTimer?: ReturnType<typeof setTimeout>;
  /** Set by abort(): pending notes wait for the next turn instead of starting one. */
  private notesHeld = false;
  /** This turn's recalled memories left out as shown earlier, and the user message they belong to: a compaction or a fresh harness session can drop that earlier message. */
  private recallHeld?: { id: string; hits: MemoryHit[] };
  /** agentLoop calls in progress (subagents run the loop without drain), so abort() reaches them too. */
  private activeLoops = new Set<AbortController>();
  /** Notes that arrive within this window of each other start one turn. */
  noteDelayMs = 2_000;
  /** Why the last agentLoop call ended. */
  lastStop?: LoopStop;
  private canShare = false;
  /** Set by stall(): the alert service cut a quiet subagent loop, with the tool that was running if any; driveSubagent (engine/subagent.ts) reads it. */
  stalled?: { tool?: string };
  /** The checkpoint of the current turn (agent and loop mode), for the regression gate. */
  turnCheckpoint?: TurnCheckpoint;
  /** The system prompt, kept byte for byte between steps (systemFor). */
  private prompt?: PromptSnapshot;
  /** Build the system prompt again on the next step (after a compaction or /clear). */
  private promptStale = false;
  /** agentLoop calls so far: one per user turn, or per jury and debate call. */
  private loops = 0;
  /** The last provider call's usage, the base of the next request estimate (HARNESS-REVIEW item 8). */
  private meter?: TokenMeter;
  /** Path rules (`.claude/rules` with paths:), read once per user turn. */
  private pathRules?: { loop: number; cwd: string; rules: PathRule[]; dirs: Map<string, InstructionFile[]> };
  /** Scoped instruction files already shown in this session (session meta scopedInstructions). */
  private scopedShown?: Set<string>;
  /** Read marks by path: the active messages' file tool results, then this runner's newer ones (item 17). */
  private marks?: Map<string, ReadMark>;
  /** Results of the current step's calls, before the step stores them as one message (engine.sharedFile reads a card from here). */
  readonly stepResults = new Map<string, ToolResultBlock>();
  /** Marks in messages at or below this seq do not count (the session moved since). */
  private marksAfterSeq = 0;
  /** Pause was asked: the loop stops before its next model call (pause). */
  private pausing = false;
  private pauseTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private engine: Engine,
    id: string,
  ) {
    this.id = id;
  }

  get session(): Session {
    const s = this.engine.repos.sessions.get(this.id);
    if (!s) throw new Error(`Session ${this.id} not found`);
    return s;
  }

  /**
   * Queue a user input. Idle, its turn starts now. Busy, it waits: after the
   * running turn (queue), or until the running turn's next step (steer). A
   * person's message that waits is listed for apps (session.queue) under its
   * pendingId until it joins the transcript.
   */
  async enqueue(input: SendInput, opts: { auto?: boolean; resume?: boolean; turn?: TurnHooks } = {}): Promise<SendResult> {
    // a paused session queues what is sent, as a busy one does; it runs after Resume
    // busy, not only running: a subagent's direct run (engine/subagent.ts driveSubagent) owns the transcript too
    // parked for a usage limit: an automatic input waits for the continuation; an owner's send wakes it, behind what already waits
    const parked = !this.busy && !this.isPaused && !opts.resume && this.parked && (!!opts.auto || this.nextIndex() >= 0);
    if (this.busy || this.isPaused || parked) {
      if (this.running && input.whenBusy === 'steer' && !opts.auto && !this.current?.turn) {
        const steer = { input, pending: this.pendingFor(input, 'steer') };
        this.steering.push(steer);
        this.acceptQueued(() => (this.steering = this.steering.filter((s) => s !== steer)));
        return { queued: true, pendingId: steer.pending.id };
      }
      const pending = opts.auto ? undefined : this.pendingFor(input, 'queue');
      const item: Queued = { input, auto: opts.auto, resume: opts.resume, pending, turn: opts.turn };
      // the continuation of a parked turn goes before what was sent meanwhile
      if (opts.resume) this.queue.unshift(item);
      else this.queue.push(item);
      if (pending) this.acceptQueued(() => (this.queue = this.queue.filter((q) => q !== item)));
      if (parked && !opts.auto) void this.drain();
      return { queued: true, ...(pending ? { pendingId: pending.id } : {}) };
    }
    const item: Queued = { input, auto: opts.auto, resume: opts.resume, turn: opts.turn };
    // a parked session keeps what was sent while it waited (drain): its continuation runs first
    if (opts.resume) this.queue.unshift(item);
    else this.queue.push(item);
    void this.drain();
    return { queued: false };
  }

  /**
   * "Try the next model": run the last turn again on the next refusal
   * fallback entry after `served` (engine.tryNextModel dropped the refused
   * reply). No user message is added; the owner's words stay as they are.
   */
  retryRefusal(served: Served, reply?: Message): void {
    this.queue.push({ input: { text: '' }, auto: true, refusal: { served, ...(reply ? { reply } : {}) } });
    void this.drain();
  }

  /** Consume a failed inference boundary before starting work, so concurrent or stale retries cannot replay it. */
  retryProvider(messageId: string, model: string): void {
    const engine = this.engine;
    const messages = engine.turnMessages(this.id);
    const at = messages.findIndex((m) => m.id === messageId);
    const notice = messages[at];
    if (this.busy || this.session.status !== 'error' || this.retryNotice !== messageId || !notice || messages.slice(at + 1).some((m) => m.kind !== 'notice')) {
      throw new Error('This failed inference is no longer available to retry. Nothing was rerun.');
    }
    this.retryNotice = undefined;
    engine.updateMessage(messageId, { meta: { ...notice.meta, canRetry: false } });
    engine.updateSession(this.id, { model });
    engine.notice(this.id, `Retrying failed inference with ${engine.displayModel(model)} (${model}). Completed tool calls are preserved.`, 'info');
    this.queue.push({ input: { text: '' }, auto: true, inference: true });
    void this.drain();
  }

  /** What waits, in the order it joins the transcript: the turn starting now, steering for the running turn, then the queue. */
  get pending(): QueuedMessage[] {
    const out: QueuedMessage[] = [];
    if (this.starting?.pending) out.push(this.starting.pending);
    for (const s of this.steering) out.push(s.pending);
    for (const q of this.queue) if (q.pending) out.push(q.pending);
    return out;
  }

  /** Take a waiting message off before it runs. */
  unqueue(pendingId: string): UnqueueResult {
    if (this.starting?.pending?.id === pendingId) return 'started';
    const q = this.queue.findIndex((x) => x.pending?.id === pendingId);
    let undo: () => void;
    if (q >= 0) {
      const [x] = this.queue.splice(q, 1);
      undo = () => this.queue.splice(q, 0, x);
    } else {
      const s = this.steering.findIndex((x) => x.pending.id === pendingId);
      if (s < 0) return 'missing';
      const [x] = this.steering.splice(s, 1);
      undo = () => this.steering.splice(s, 0, x);
    }
    // removed only once the stored queue says so: a restart must not run it after all
    if (!this.storeQueue()) {
      undo();
      throw new EngineError(503, 'Conclave could not store this change. The message still waits; remove it again.');
    }
    this.engine.bus.emit({ type: 'session.queue', sessionId: this.id, queue: this.pending });
    return 'removed';
  }

  private pendingFor(input: SendInput, whenBusy: QueuedMessage['whenBusy']): QueuedMessage {
    const asked = input.pendingId;
    const id = typeof asked === 'string' && PENDING_ID.test(asked) && !this.pending.some((p) => p.id === asked) ? asked : newId('q');
    const attachments = (input.attachments ?? []).map((a) => {
      const name = a.name ?? a.path?.split(/[\\/]/).pop();
      return { mediaType: a.mediaType, ...(name ? { name } : {}) };
    });
    return { id, text: input.text, at: Date.now(), whenBusy, ...(attachments.length ? { attachments } : {}) };
  }

  /** After a compaction: the held-back memories the active history no longer shows join this turn's message. */
  private reshowRecall(): void {
    const held = this.recallHeld;
    const m = held && this.engine.repos.messages.get(held.id);
    if (!held || !m) return;
    const seen = shownIn(activeMessages(this.engine.sharedTurns.shared(this.id) ? this.engine.turnMessages(this.id) : activeStored(this.engine.repos.messages, this.id)));
    const hits = held.hits.filter((h) => !seen.has(shownKey(h)));
    if (!hits.length) return;
    const r = recallText(hits, memoryRecallBudget(this.engine));
    const list = (k: string) => (Array.isArray(m.meta?.[k]) ? (m.meta[k] as string[]) : []);
    this.engine.updateMessage(m.id, { content: [...m.content, reminder(r.text)], meta: { ...m.meta, recalled: [...list('recalled'), ...hits.map((h) => h.id)], recalledShown: [...list('recalledShown'), ...r.shown.map(shownKey)] } });
    this.recallHeld = { id: m.id, hits: held.hits.filter((h) => !hits.includes(h)) };
  }

  /** The held-back memories as a reminder, for a harness session that starts fresh without the earlier messages' reminders (session/harness.ts). */
  heldRecall(): ContentBlock[] {
    return this.recallHeld?.hits.length ? [reminder(recallText(this.recallHeld.hits, memoryRecallBudget(this.engine)).text)] : [];
  }

  /** Send a message Stop held: it runs in its place in the queue. False when it is not waiting. */
  release(pendingId: string): boolean {
    const i = this.queue.findIndex((x) => x.pending?.id === pendingId);
    if (i < 0) return false;
    const q = this.queue[i];
    if (q.pending?.held) {
      const { held: _h, ...pending } = q.pending;
      this.queue[i] = { ...q, pending };
      this.emitQueue();
    }
    if (!this.running) void this.drain();
    return true;
  }

  /** Messages kept from before a hub restart (engine.restoreQueues): they wait again, in their order, and run unless held. */
  restore(items: StoredQueued[]): void {
    // one stored before the insert and dequeue were one transaction may already be in the transcript: it does not run twice
    const done = new Set(this.engine.repos.messages.list(this.id).flatMap((m) => (m.meta?.pendingIds as string[] | undefined) ?? []));
    this.queue.push(...items.filter((x) => !done.has(x.pending.id)).map((x): Queued => ({ input: { ...x.input, whenBusy: 'queue' }, pending: { ...x.pending, whenBusy: 'queue' } })));
    this.emitQueue();
    const s = this.engine.repos.sessions.get(this.id);
    // a parked session runs them when it resumes
    if (s && !s.archived && s.status !== 'waiting_reset') void this.drain();
  }

  private emitQueue(): void {
    this.storeQueue();
    this.engine.bus.emit({ type: 'session.queue', sessionId: this.id, queue: this.pending });
  }

  /** A waiting message is acknowledged only once it is stored: a failed write takes it off again and the send fails. */
  private acceptQueued(undo: () => void): void {
    if (!this.storeQueue()) {
      undo();
      throw new EngineError(503, 'Conclave could not store this message to send after the running turn. Nothing was queued; send it again.');
    }
    this.engine.bus.emit({ type: 'session.queue', sessionId: this.id, queue: this.pending });
  }

  /** What waits is stored each time it changes, and a message leaves only once it is in the transcript. False when the write failed. */
  private storeQueue(): boolean {
    const items: StoredQueued[] = [];
    for (const q of [...(this.starting ? [this.starting] : []), ...this.steering, ...this.queue]) if (q.pending) items.push({ input: q.input, pending: q.pending });
    try {
      // shortcut: attachments are stored inline (base64) with the message; move them to files if queues with big files show up
      if (items.length) this.engine.repos.kv.set(QUEUE_KEY + this.id, items);
      else this.engine.repos.kv.delete(QUEUE_KEY + this.id);
      return true;
    } catch (err) {
      log.warn(`could not store the queue of ${this.id}`, err);
      return false;
    }
  }

  /**
   * The person's queued messages at the front of the queue become steering for
   * the running turn, in order. One held, or with its own mode or model, waits
   * for its own turn, and so does everything after it.
   */
  private queuedToSteering(): void {
    // a subagent's direct run (own, not running) takes none: its caller waits for the answer to its own prompt
    if (this.current?.turn || !this.running) return;
    const take: Steer[] = [];
    for (const q of this.queue) {
      if (!q.pending) continue;
      if (q.pending.held || q.auto || q.input.mode || q.input.model) break;
      take.push({ input: q.input, pending: q.pending });
    }
    if (!take.length) return;
    const moved = new Set(take.map((s) => s.pending.id));
    this.queue = this.queue.filter((q) => !q.pending || !moved.has(q.pending.id));
    this.steering.push(...take);
  }

  /** A waiting message joins the transcript and leaves the stored queue in one transaction, so a crash between cannot run it twice. */
  private addStarted(q: Queued, add: () => Message): Message {
    return this.commitTaken(
      (added) => {
        added.push(add());
        this.starting = undefined;
      },
      // it waits again (drain holds it)
      () => (this.starting = q),
    )[0];
  }

  /** Messages leave what waits and join the transcript in one transaction; rolled back, undo puts them back and apps drop the bubbles addMessage announced. */
  private commitTaken(take: (added: Message[]) => void, undo: () => void): Message[] {
    const added: Message[] = [];
    try {
      this.engine.repos.db.transaction(() => {
        take(added);
        if (!this.storeQueue()) throw new Error('could not take the message off the stored queue');
      })();
    } catch (err) {
      undo();
      for (const m of added) this.engine.bus.emit({ type: 'message.deleted', sessionId: this.id, messageId: m.id });
      throw err;
    }
    this.engine.bus.emit({ type: 'session.queue', sessionId: this.id, queue: this.pending });
    return added;
  }

  /** The first input that may run: a message Stop held waits for the owner. */
  private nextIndex(): number {
    return this.closed || this.isPaused ? -1 : this.queue.findIndex((q) => !q.pending?.held);
  }

  /** Pause was asked, or the session is paused (kept across restarts as its status). */
  get isPaused(): boolean {
    return this.pausing || this.engine.repos.sessions.get(this.id)?.status === 'paused';
  }

  /**
   * Pause (engine.pauseSession): the tool call in progress finishes and the
   * loop stops before its next model call (runLoop). A call still running
   * after graceMs is cut as Stop cuts it, and answered as interrupted.
   */
  pause(graceMs = PAUSE_GRACE_MS): void {
    this.pausing = true;
    if (!this.busy) return this.parkPaused(false);
    if (this.pauseTimer) clearTimeout(this.pauseTimer);
    this.pauseTimer = setTimeout(() => {
      this.pauseTimer = undefined;
      if (this.pausing) for (const loop of this.activeLoops) loop.abort();
    }, graceMs);
  }

  /** The loop stopped for Pause: the session shows paused; turn says a turn was cut and Resume continues it. */
  parkPaused(turn: boolean): void {
    if (this.pauseTimer) clearTimeout(this.pauseTimer);
    this.pauseTimer = undefined;
    this.pausing = true;
    if (turn) this.engine.patchMeta(this.id, { pausedTurn: true });
    this.engine.setStatus(this.id, 'paused');
    if (turn) this.engine.notice(this.id, 'Paused. Resume continues this turn.', 'info');
  }

  /** Clear Pause. Returns true when a turn was cut and should continue. */
  unpause(): boolean {
    if (this.pauseTimer) clearTimeout(this.pauseTimer);
    this.pauseTimer = undefined;
    this.pausing = false;
    const s = this.engine.repos.sessions.get(this.id);
    if (s?.status !== 'paused') return false;
    const turn = s.meta?.pausedTurn === true;
    if (turn) this.engine.patchMeta(this.id, { pausedTurn: undefined });
    this.engine.setStatus(this.id, 'idle');
    return turn;
  }

  /** Resume a paused session: a cut turn continues from its stored transcript with no new user message, then the queue runs. */
  resumePaused(): void {
    if (this.unpause()) this.queue.unshift({ input: { text: '' }, auto: true, inference: true });
    void this.drain();
  }

  /** Resume after Stop (or a restart that cut the turn): a new turn on the stored transcript with a continue reminder, before held messages. */
  resumeStopped(): void {
    this.engine.addMessage(this.id, { role: 'user', kind: 'normal', content: [reminder(RESUME_AFTER_STOP)], meta: { auto: true } });
    this.queue.unshift({ input: { text: '' }, auto: true, inference: true });
    void this.drain();
  }

  /**
   * Stop (or the hub shutting down). Auto inputs go; what a person sent waits
   * on, stored: after a Stop it is held until they send or remove it, at
   * shutdown it runs after the next boot.
   */
  abort(why: 'stop' | 'shutdown' = 'stop'): void {
    if (why === 'shutdown') this.closed = true;
    const late = this.steering.map((s): Queued => ({ input: { ...s.input, whenBusy: 'queue' }, pending: { ...s.pending, whenBusy: 'queue' } }));
    const waiting = [...late, ...this.queue.filter((q) => q.pending)];
    for (const q of this.queue) if (!q.pending) q.turn?.end?.();
    const changed = waiting.length > 0 || this.queue.length > 0;
    this.queue = waiting.map((q) => (why === 'stop' ? { ...q, pending: { ...q.pending!, held: true } } : q));
    this.steering = [];
    this.notesHeld = true;
    this.controller?.abort();
    for (const loop of this.activeLoops) loop.abort();
    this.engine.cancelPendingFor(this.id);
    if (changed && why === 'stop') this.emitQueue();
  }

  /**
   * A subagent's loop made no progress past the stuck threshold
   * (alerts/service.ts): end it so its caller fails over or reports to the
   * parent. Queue and notes stay as they are. False when no caller-driven
   * loop runs here (a turn the owner started), or the last cut did not end
   * the loop (a tool that ignores its signal): the owner has to look then.
   */
  stall(tool?: string): boolean {
    if (this.running || !this.activeLoops.size || this.stalled) return false;
    this.stalled = tool ? { tool } : {};
    for (const loop of this.activeLoops) loop.abort();
    return true;
  }

  /** True while a turn, an agent loop or a subagent's direct run (own) goes on for this session. */
  get busy(): boolean {
    return this.running || this.activeLoops.size > 0 || this.owned > 0;
  }

  /** Direct runs in progress (own). */
  private owned = 0;

  /**
   * Run fn as this session's one writer: a subagent's direct run, from its
   * first message to its last loop round. What is sent meanwhile waits and
   * runs after it, never as a second loop on the same transcript.
   */
  async own<T>(fn: () => Promise<T>): Promise<T> {
    // a queued turn or another direct run has the transcript: this one starts when it ends
    while (this.busy) await new Promise<void>((r) => this.ownWaiters.push(r));
    this.owned++;
    try {
      return await fn();
    } finally {
      this.owned--;
      this.wakeOwners();
      if (!this.busy) void this.drain();
    }
  }

  /** Direct runs waiting for the transcript (own). */
  private ownWaiters: Array<() => void> = [];

  private wakeOwners(): void {
    for (const w of this.ownWaiters.splice(0)) w();
  }

  /**
   * Stop one turn that is someone else's work (a routine at its cap): queued,
   * it leaves the queue; running, it is cut. Other turns and what waits go on.
   */
  abortTurn(turn: TurnHooks): void {
    const i = this.queue.findIndex((q) => q.turn === turn);
    if (i >= 0) {
      this.queue.splice(i, 1);
      turn.end?.();
    } else if (this.current?.turn === turn) this.controller?.abort();
  }

  /**
   * Hand the model a note from outside the loop. While the session works, the
   * note joins the next tool-results message; when it is idle and the note
   * may wake it, a turn starts (notes within noteDelayMs share one turn).
   * Otherwise the note joins the next turn's user message.
   */
  deliver(note: PendingNote): void {
    if (note.surfaceId) this.clearSurfaceNote(note.surfaceId);
    this.pendingNotes.push(note);
    if (!this.busy) this.scheduleNoteTurn();
  }

  clearSurfaceNote(id: string, cancelWake = false): void {
    this.pendingNotes = this.pendingNotes.filter(n => (n.wake && !cancelWake) || n.surfaceId !== id);
  }

  /** Notes not yet shown to the model. */
  get pendingNoteCount(): number {
    return this.pendingNotes.length;
  }

  private takeNotes(): PendingNote[] {
    return this.pendingNotes.splice(0).filter(n => !n.surfaceId || this.engine.surfaces.enabled(this.id));
  }

  private scheduleNoteTurn(): void {
    if (this.noteTimer || this.notesHeld || !this.pendingNotes.some((n) => n.wake)) return;
    this.noteTimer = setTimeout(() => {
      this.noteTimer = undefined;
      if (this.busy || this.notesHeld || !this.pendingNotes.some((n) => n.wake && (!n.surfaceId || this.engine.surfaces.enabled(this.id)))) return;
      const session = this.engine.repos.sessions.get(this.id);
      // a parked session picks the notes up when it resumes
      if (!session || session.archived || session.status === 'waiting_reset') return;
      const mode = session.mode === 'jury' || session.mode === 'debate' ? 'agent' : undefined;
      this.queue.push({ input: { text: '', ...(mode ? { mode } : {}) }, auto: true, forNotes: true });
      void this.drain();
    }, this.noteDelayMs);
  }

  /** True once SessionStart fired for this runner. The engine fires SessionEnd only for these. */
  get started(): boolean {
    return this.sessionStarted;
  }

  /** Ask for a SessionStart hook with this source on the next user turn. */
  markSessionStart(source: 'clear' | 'compact'): void {
    this.pendingStart = source;
    this.promptStale = true;
    this.meter = undefined;
    // a Read the compaction dropped no longer counts: the model no longer sees that text
    this.marks = undefined;
    // the last full todo list may be gone with the old messages
    this.todosShown = undefined;
    // the results that carried scoped instructions are gone from context, so they are shown again on the next touch
    this.scopedShown = new Set();
    if (this.engine.repos.sessions.get(this.id)?.meta?.scopedInstructions) this.engine.patchMeta(this.id, { scopedInstructions: undefined });
  }

  /**
   * The session's folder or device changed: the shell starts in the new
   * folder, files must be read again before an edit, and session allow rules
   * that name a path stop applying (ROUND-IMPORT-PATHS-WORKFLOWS.md 2.1 bug 2).
   */
  resetPathState(): void {
    this.shellCwd = undefined;
    this.readState.clear();
    this.marks = undefined;
    this.marksAfterSeq = this.engine.repos.messages.nextSeq(this.id) - 1;
    this.sessionAllow = this.sessionAllow.filter((r) => !/[/\\~]/.test(r));
  }

  /**
   * Ask the runner extensions before a model step. A park sets waiting_input
   * and waits; afterwards they are asked again. Returns false to end the turn.
   */
  private async stepGate(mode: SessionMode, iter: number, signal: AbortSignal): Promise<boolean> {
    const engine = this.engine;
    for (let round = 0; round < 50; round++) {
      if (signal.aborted) throw new Error('aborted');
      const verdict = await engine.runnerExtensions.beforeStep({ sessionId: this.id, session: this.session, mode, depth: this.depth, iter, signal });
      if (!verdict) return true;
      if ('stop' in verdict) {
        engine.notice(this.id, verdict.stop, 'warning');
        return false;
      }
      engine.setStatus(this.id, 'waiting_input');
      engine.notice(this.id, verdict.park, 'warning');
      const next = await verdict.until(signal);
      if (signal.aborted) throw new Error('aborted');
      if (next === 'stop') return false;
      engine.setStatus(this.id, 'running');
    }
    return true;
  }

  waitIdle(): Promise<void> {
    if (!this.running && (this.nextIndex() < 0 || this.parked)) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  /** Parked for a usage limit: what waits runs after the resume job's continuation (session/limits.ts resumeAfterReset). */
  private get parked(): boolean {
    return this.engine.repos.sessions.get(this.id)?.status === 'waiting_reset';
  }

  private async drain(): Promise<void> {
    if (this.busy) return;
    this.running = true;
    try {
      for (let i = this.nextIndex(); i >= 0; i = this.nextIndex()) {
        const [next] = this.queue.splice(i, 1);
        let retry: Queued | undefined;
        // a waiting message stays listed while its turn starts (hooks, recall), until its user message is stored
        if (next.pending) this.starting = next;
        this.current = next;
        // any new turn ends what Resume after Stop could continue
        if (this.session.meta?.stoppedTurn) this.engine.patchMeta(this.id, { stoppedTurn: undefined });
        next.turn?.start?.();
        this.controller = new AbortController();
        const signal = this.controller.signal;
        try {
          // the turn is its session's account's work, wherever it was started from (the machine guard reads this)
          this.inferenceError = undefined;
          this.retryNotice = undefined;
          await runAs(this.session.accountId ?? OWNER_ID, async () => {
            if (!next.inference) return this.turn(next, signal);
            this.engine.setStatus(this.id, 'running');
            // a resumed jury or debate turn goes on as the agent loop it was cut in
            const mode = this.session.mode === 'jury' || this.session.mode === 'debate' ? 'agent' : this.session.mode;
            await this.agentLoop(next.input.model ?? this.session.model, mode, signal, next.input.model ? { oneTurnModel: true, ...(next.autoSwitchFrom ? { autoSwitchFrom: next.autoSwitchFrom } : {}) } : undefined);
            if (this.session.status === 'running') this.engine.setStatus(this.id, 'idle');
            this.engine.afterTurn(this.id, Date.now() - this.turnStartedAt);
          });
        } catch (err) {
          // Pause cut a call that ran past its grace time: the turn waits for Resume
          if (this.pausing && !this.controller.signal.aborted) this.parkPaused(true);
          else if (this.controller.signal.aborted) {
            this.engine.notice(this.id, 'Stopped', 'info');
            // a message cut before it was stored is the owner's next ask: it waits held below, nothing to continue
            if (!this.starting && canResumeStopped(this.session)) this.engine.patchMeta(this.id, { stoppedTurn: true });
            this.engine.setStatus(this.id, 'idle');
          } else {
            log.error(`turn failed in ${this.id}`, err);
            const msg = turnErrorText(this.engine, err);
            const canRetry = err === this.inferenceError && !this.inferenceError?.code && ['agent', 'chat', 'plan'].includes(this.session.mode);
            // one automatic retry on the next fallback model for this turn only; a failed retry gets the button below
            // a model the owner hid or turned off fails on purpose: it says so and never moves on its own
            // an answer that began was sent again once in the call already: the Retry button, not another model on its own
            const from = canRetry && !next.inference && !this.inferenceError?.afterOutput && this.inferenceModel && !this.engine.harnessOff(this.inferenceModel) ? this.inferenceModel : undefined;
            const to = from ? limitFallback(this.engine, this.session.accountId, from, [from, ...this.inferenceLimited], limitAgent(this.engine, this.session)) : undefined;
            if (from && to) {
              this.engine.notice(this.id, `${this.engine.displayModel(from)} failed (${oneLine(msg, 160)}). Retrying on ${this.engine.displayModel(to)}.`, 'warning', undefined, { type: 'provider_retry', from, to });
              retry = { input: { text: '', model: to }, auto: true, inference: true, autoSwitchFrom: from };
            } else {
              const unsafe = err === this.inferenceError && !canRetry ? ' Alternate-model retry is unavailable for this session mode because its orchestration cannot safely resume at the failed inference.' : '';
              const notice = this.engine.notice(this.id, `Error: ${msg}${unsafe}`, 'error', undefined, canRetry ? { type: 'provider_error', canRetry: true } : undefined);
              if (canRetry) this.retryNotice = notice?.id;
              this.engine.setStatus(this.id, 'error', msg);
              this.engine.notifyEvent('errors', { title: 'Session error', body: oneLine(msg, 160), level: 'error', sessionId: this.id, link: `/s/${this.id}`, thread: this.engine.askOrigin(this.id).rootSessionId });
            }
          }
          // it failed or stopped before its message was stored: the message waits again at the front, held so a failure does not repeat on its own
          if (this.starting) {
            const q = this.starting;
            this.starting = undefined;
            this.queue.unshift(this.closed ? q : { ...q, pending: { ...q.pending!, held: true } });
            this.emitQueue();
          }
        } finally {
          this.current = undefined;
          next.turn?.end?.();
        }
        // Pause asked while the turn ended on its own: the session stays paused and the queue waits
        if (this.pausing && this.session.status !== 'paused') this.parkPaused(false);
        // a parked Task child a message woke: its parent still waits for the report (session/limits.ts)
        void afterWokenTurn(this.engine, this.id).catch((err) => log.warn(`${this.id}: woken subagent report failed`, err));
        // a turn that ended before it stored the message (a hook blocked it): the message leaves the list
        if (this.starting) {
          this.starting = undefined;
          this.emitQueue();
        }
        // steering that came too late for the turn (it was on its last step, or the mode takes none) runs next as its own turn
        if (this.steering.length) {
          const late = this.steering.splice(0).map((s): Queued => ({ input: { ...s.input, whenBusy: 'queue' }, pending: { ...s.pending, whenBusy: 'queue' } }));
          this.queue.unshift(...late);
          this.emitQueue();
        }
        // the retry answers the failed turn before any late steering gets its own turn
        if (retry) this.queue.unshift(retry);
        // the turn parked for a usage limit: nothing else starts until its continuation (an owner's send still wakes it)
        if (this.parked) break;
      }
    } finally {
      this.running = false;
      this.controller = undefined;
      // notes that came in after the last tool results start their own turn
      if (this.pendingNotes.length) this.scheduleNoteTurn();
      const waiters = this.idleWaiters;
      this.idleWaiters = [];
      for (const w of waiters) w();
      this.wakeOwners();
    }
  }

  // -------------------------------------------------------------------------
  // One user turn
  // -------------------------------------------------------------------------

  private async turn(q: Queued, signal: AbortSignal): Promise<void> {
    const engine = this.engine;
    let session = this.session;
    // a fork of a friend's share: its first turn runs guarded, and the owner's own message after it lifts the guard
    const guarded = friendGuardTurn(engine, session, !q.auto && !q.forNotes && !q.resume && !!q.input.text.trim());
    if (guarded) session = guarded;
    // a usage-limit failover moved the session off a plan or model: back to the owner's first ready one, between turns only
    const back = !q.input.model && !q.refusal ? (switchBack(engine, this.id) ?? switchBackModel(engine, this.id)) : undefined;
    if (back) session = { ...session, model: back };
    const mode = q.input.mode ?? session.mode;
    const modelRef = q.input.model ?? session.model;
    this.turnStartedAt = Date.now();
    this.surfacePrompt = q.auto || q.forNotes || q.resume || q.refusal ? '' : q.input.text;
    this.shellCwd ??= session.cwd;
    // before the checkpoint: the agent may have become one that hunts since the last turn
    markHuntOf(engine, session);

    const agent = engine.agentFor(session);
    const machine = engine.machineFor(session);

    // user content: text, attachments, then reminders (hooks, memory, todos)
    const content: ContentBlock[] = [];
    if (q.input.text) content.push({ type: 'text', text: q.input.text });
    // one receipt per picked file (attachments/prepare.ts); one unreadable now is omitted, never silently dropped
    const receipts: AttachmentReceipt[] = (q.input.attachmentReceipts ?? []).map((r) => ({ ...r }));
    for (const a of q.input.attachments ?? []) {
      const block = await engine.attachmentBlock(session, a);
      if (block) content.push(block);
      else if (!receipts.some((r) => r.state === 'omitted' && r.name === pickedName(a))) receipts.push({ name: pickedName(a), state: 'omitted', reason: 'could not be read from the device' });
    }

    engine.setStatus(this.id, 'running');
    this.notesHeld = false;

    // SessionStart: once per runner (startup, or resume after a hub restart), and again after /clear or a compaction
    const startSource = this.pendingStart ?? (this.sessionStarted ? undefined : session.stats.messages === 0 ? 'startup' : 'resume');
    if (startSource) {
      if (!this.sessionStarted) engine.warnUntrustedProject(session);
      this.pendingStart = undefined;
      this.sessionStarted = true;
      const start = await engine.runHook(session, 'SessionStart', { source: startSource, model: session.model }, startSource);
      for (const ctx of start.additionalContext) content.push(reminder(ctx));
      for (const m of start.systemMessages) engine.notice(this.id, m, 'info');
    }

    if (!q.auto) {
      const hook = await engine.runHook(session, 'UserPromptSubmit', { prompt: q.input.text });
      if (hook.blocked) {
        engine.notice(this.id, `Prompt blocked by hook: ${hook.reason ?? 'no reason given'}`, 'warning');
        engine.setStatus(this.id, 'idle');
        return;
      }
      for (const ctx of hook.additionalContext) content.push(reminder(ctx));
      for (const m of hook.systemMessages) engine.notice(this.id, m, 'info');
    }

    // a member's own memory switches over the hub's (engine.memorySettings)
    const memory = engine.memorySettings(engine.accountOf(session));
    let recalled: string[] = [];
    let recalledShown: string[] = [];
    let held: MemoryHit[] = [];
    this.recallHeld = undefined;
    if (memory.enabled && memory.autoInject && agent.memory !== 'none' && engine.usesMemory(session) && q.input.text.length > 3) {
      const started = Date.now();
      try {
        // project notes follow the project across devices (projects/service.ts memoryKeys)
        // the session's account's memory only: recall never crosses accounts
        let hits = await engine.memoryFor(engine.accountOf(session)).recall(q.input.text, { project: engine.memoryProject(session), agent: agent.name, limit: memory.injectLimit });
        let chars = 0;
        if (hits.length) {
          // a memory shown whole earlier in the active history, unedited since, is still in front of the model; a compaction or an edit shows it again
          const seen = shownIn(activeMessages(engine.sharedTurns.shared(this.id) ? engine.turnMessages(this.id) : activeStored(engine.repos.messages, this.id)));
          held = hits.filter((h) => seen.has(shownKey(h)));
          hits = hits.filter((h) => !seen.has(shownKey(h)));
        }
        if (hits.length) {
          const r = recallText(hits, memoryRecallBudget(engine));
          recalled = (r.shown.length ? r.shown : hits).map((h) => h.id);
          recalledShown = r.shown.map(shownKey);
          chars = r.text.length;
          content.push(reminder(r.text));
        }
        // shown in Extensions > Hooks > Built in, priced like any hook that adds context
        engine.hookRunner?.record({ event: 'UserPromptSubmit', type: 'function', label: 'memory-recall', durationMs: Date.now() - started, result: hits.length ? 'context' : 'noop', ...(chars ? { contextChars: chars, stdout: `${hits.length} memories` } : {}) }, this.id);
      } catch (err) {
        log.warn('memory recall failed', err);
        engine.hookRunner?.record({ event: 'UserPromptSubmit', type: 'function', label: 'memory-recall', durationMs: Date.now() - started, result: 'error', stderr: (err as Error)?.message }, this.id);
      }
    }

    // the first message from the owner; notices before it (a repo session's worktree line) do not count
    const isFirstTurn = session.stats.messages === 0 || (session.stats.messages < 5 && !engine.repos.messages.list(this.id, { limit: 5 }).some((m) => m.role === 'user'));
    const userMeta: Record<string, unknown> = {};
    if (q.auto) userMeta.auto = true;
    if (q.resume) userMeta.resume = true;
    if (q.turn?.meta) Object.assign(userMeta, q.turn.meta);
    // it waited while the session was busy: apps swap their pending bubble for this message
    if (q.pending) {
      userMeta.pendingIds = [q.pending.id];
      userMeta.whenBusy = 'queue';
    }
    if (recalled.length) userMeta.recalled = recalled;
    if (recalledShown.length) userMeta.recalledShown = recalledShown;
    if (receipts.length) userMeta.attachments = receipts;
    // notes from background subagents that finished while the session was idle (a retry has no message to carry them)
    const retry = q.refusal;
    const notes = retry ? [] : this.takeNotes();
    if (!retry && !q.auto && !isHeadless(session, mode, this.depth)) content.push(...engine.surfaces.guidance(session));
    if (notes.length) {
      content.push(...notes.map((n) => n.block));
      const sources = notes.map((n) => n.source).filter((x): x is string => !!x);
      if (sources.length) userMeta.subagentResults = sources;
      const results = notes.flatMap((n) => (n.result ? [n.result] : []));
      if (results.length) {
        userMeta.agentResults = results;
        // nothing the owner wrote: the apps draw the task's row, not a bubble
        if (!content.some((b) => (b.type === 'text' && !isReminder(b) && b.text.trim()) || b.type === 'image' || b.type === 'document')) userMeta.kind = 'agent-result';
      }
    }
    if (q.forNotes && !notes.length) {
      // the notes this turn was for were already shown to the model
      engine.setStatus(this.id, 'idle');
      return;
    }
    // the first request after a switch says who wrote the replies so far (modes/switch-marker.ts)
    const switched = retry ? undefined : pendingSwitch(engine.repos.sessions.get(this.id)?.meta);
    if (switched && mode !== 'jury' && mode !== 'debate') {
      if (switched.from !== modelRef) content.push(reminder(switchNote(modelLabel(engine, switched.from))));
      engine.patchMeta(this.id, { switched: undefined });
    }
    // the design direction for UI work, when it changed, and again after /clear or a compaction (session/design-brief.ts)
    if (!retry) content.push(...designTurnBlocks(engine, this.id, startSource === 'clear' || startSource === 'compact'));
    // a retry on the next model adds nothing: the turn runs again on the same stored messages
    const add = () => engine.addMessage(this.id, { role: 'user', kind: 'normal', content, meta: Object.keys(userMeta).length ? userMeta : undefined });
    const userMsg = retry
      ? ([...engine.turnMessages(this.id)].reverse().find((m) => m.role === 'user' && m.kind === 'normal') ?? { seq: 0 })
      : q.pending && this.starting === q
        ? this.addStarted(q, add)
        : add();
    if (held.length && 'id' in userMsg) this.recallHeld = { id: userMsg.id, hits: held };
    // named here from the prompt before the agent works; the title model runs alongside, the turn does not wait (engine.generateTitle)
    if (isFirstTurn && !retry && !session.meta?.seat) void engine.generateTitle(this.id);

    // checkpoint before anything can change files (a chat has no file tools); it runs while the
    // first model call does, and the regression gate waits for it at stop (session/regression-gate.ts)
    const parked = this.turnCheckpoint;
    if ((mode === 'agent' || mode === 'loop') && session.kind !== 'chat') {
      const fresh = startTurnCheckpoint(engine, session, machine);
      // a run resumed after a usage limit continues the parked user turn: the gate compares with the code
      // from before that turn, kept here or, after a hub restart, in session meta (session/limits.ts)
      this.turnCheckpoint = q.resume ? (parked ?? restoreTurnCheckpoint(engine, session) ?? fresh) : fresh;
      if (!q.resume && session.meta?.turnBase) engine.patchMeta(this.id, { turnBase: undefined });
    } else this.turnCheckpoint = undefined;

    // one turns row per user turn: when, which model and account, how many tool calls, how it ended
    const turnId = this.depth ? undefined : startTurn(engine, this.id, modelRef, this.turnStartedAt);
    this.turnId = turnId;
    let outcome = 'error';
    let turnError: unknown;
    try {
      session = this.session;
      if (mode === 'jury') {
        await runJury(engine, this, session, signal);
        outcome = 'done';
      } else if (mode === 'debate') {
        await runDebate(engine, this, session, signal);
        outcome = 'done';
      } else {
        // a new task gets the loop's whole iteration budget; its own follow-ups are auto turns
        if (mode === 'loop' && !q.auto && session.meta?.loop) engine.patchMeta(this.id, { loop: undefined });
        const done = await this.agentLoop(modelRef, mode, signal, retry || q.input.model ? { ...(retry ? { refusal: retry } : {}), ...(q.input.model ? { oneTurnModel: true } : {}) } : undefined);
        outcome = this.lastStop === 'harness' ? (done ? 'done' : 'error') : (this.lastStop ?? (done ? 'done' : 'stopped'));
        if (done && mode === 'loop') {
          const next = await loopCheck(engine, this.session, signal);
          if (next) this.queue.unshift({ input: { text: next }, auto: true });
        }
      }
    } catch (err) {
      outcome = signal.aborted ? 'aborted' : 'error';
      if (!signal.aborted) turnError = err;
      throw err;
    } finally {
      const tools = turnId ? endTurn(engine, turnId, this.id, userMsg.seq, this.turnStartedAt, outcome) : undefined;
      this.turnId = undefined;
      logTurnLine(engine, {
        sessionId: this.id,
        agent: agent.name,
        model: modelRef,
        mode,
        kind: session.kind,
        device: session.device,
        startedAt: this.turnStartedAt,
        stop: outcome,
        tools,
        unattended: isUnattended(session, mode, this.depth),
        ...(turnError !== undefined ? { error: turnErrorText(engine, turnError) } : {}),
      });
    }

    session = this.session;
    if (session.status === 'running' || session.status === 'waiting_approval' || session.status === 'waiting_input') {
      engine.setStatus(this.id, 'idle');
    }

    // a paused turn has not finished
    if (session.status !== 'paused') engine.afterTurn(this.id, Date.now() - this.turnStartedAt);
  }

  // -------------------------------------------------------------------------
  // The agent loop
  // -------------------------------------------------------------------------

  /** Returns true when the model finished normally. */
  async agentLoop(modelRef: string, mode: SessionMode, signal: AbortSignal, opts: LoopOptions = {}): Promise<boolean> {
    // a subagent's loop runs on its caller's signal; this one lets Stop on the subagent's own session end it too
    const loop = new AbortController();
    const onAbort = () => loop.abort();
    if (signal.aborted) loop.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
    this.activeLoops.add(loop);
    this.loops++;
    this.lastStop = undefined;
    this.canShare = false;
    try {
      return await runAs(this.session.accountId ?? OWNER_ID, () => this.runLoop(modelRef, mode, loop.signal, opts));
    } finally {
      // every way the loop ends (done, abort, refusal, error) shows the files the turn left; once, so a Stop hook continue repeats nothing
      if (!this.depth && this.canShare) await this.shareStrays().catch((err) => log.warn(`auto-share failed in ${this.id}`, err));
      this.activeLoops.delete(loop);
      signal.removeEventListener('abort', onAbort);
      if (!this.busy && this.pendingNotes.length) this.scheduleNoteTurn();
    }
  }

  private async runLoop(modelRef: string, mode: SessionMode, signal: AbortSignal, opts: LoopOptions = {}): Promise<boolean> {
    const engine = this.engine;
    const end = (stop: LoopStop, done: boolean): boolean => {
      this.lastStop = stop;
      return done;
    };
    let currentModel = modelRef;
    let autoSwitchFrom = opts.autoSwitchFrom;
    let resolved = engine.registryFor(this.session).resolve(currentModel);
    if (!this.depth) {
      // a harness that is off (imported chats keep claude-code/default): the turn goes on with the chat's own model when usable, else the account's default, instead of stopping
      const own = (this.session.meta?.import as { model?: string } | undefined)?.model;
      const to = (own && engine.isUsable(own, this.session.accountId) && engine.providersFor(this.session.accountId).servesModel(own) ? own : undefined) ?? (isMember(this.session.accountId) ? engine.accountPrefs(this.session.accountId!).defaultModel : undefined) ?? engine.config.get().defaultModel;
      if (resolved.acp && engine.harnessOff(currentModel) && !engine.harnessOff(to)) {
        engine.notice(this.id, `${engine.displayModel(currentModel)} is off as an engine, so this session goes on with ${engine.displayModel(to)}.`, 'info');
        if (this.session.model === currentModel) engine.updateSession(this.id, { model: to });
        currentModel = to;
        resolved = engine.registryFor(this.session).resolve(to);
      }
      // an imported chat can name another device's folder: map it on this device or ask (a harness turn checks in runHarnessTurn)
      if (!resolved.acp && this.session.tags.includes('imported') && !(await deviceFolder(engine, this.session, engine.machineFor(this.session)))) return end('hook', false);
    }

    // Refusal fallback (session/refusal-fallback.ts): after a refusal the provider signals, the same request runs on the
    // owner's next listed model and account. On its own when the owner turned it on; from "Try the next model" either way.
    // a member's session walks the member's own list (session/member-fallbacks.ts), never the owner's
    const plan = refusalPlanFor(engine, this.session.accountId, engine.agentFor(this.session));
    // "Try the next model" on a reply a marked plan or a list entry refused starts after that step
    // a child on a model the owner named (meta.pinnedModel) never walks to another model on its own
    const walk = plan && ((plan.auto && this.session.meta?.pinnedModel !== true) || opts.refusal) ? new RefusalWalk(engine, this.session, plan, refusalStepOf(opts.refusal?.reply)) : undefined;
    /** The notice of the step running now ("X declined. Trying Y."): it becomes "X declined. Answered by Y." */
    let stepNotice: { id: string; from?: string; meta: Record<string, unknown> } | undefined;
    /** The last refused reply, dropped while the next entry runs: it stands again when no entry can answer. */
    let lastRefusal: Message | undefined = opts.refusal?.reply;
    /** An entry was started and has not answered yet: a failure moves on to the next one. */
    let walkPending = false;
    const moveTo = (t: FallbackTarget) => {
      const reg = engine.registryFor(this.session);
      autoSwitchFrom = currentModel;
      currentModel = t.ref;
      resolved = t.pin ? reg.resolveAt(t.pin.provider, t.pin.model) : reg.resolve(t.ref);
    };
    const step = (from: string | undefined, t: FallbackTarget) => {
      // Daybreak entries passed over for a hardware-key sign-in: one line each, naming the model used instead
      for (const s of walk?.takeSkipped() ?? []) engine.notice(this.id, hardwareKeySkipWords(s.account, t.label, s.cyber), 'warning', undefined, { type: 'refusal', outcome: 'skipped' });
      const meta = { type: 'refusal', outcome: 'trying', ...(from ? { from } : {}), to: t.label, model: t.ref, ...(t.pin?.account ? { account: t.pin.account } : {}), ...(t.loose ? { loose: true } : {}) };
      const n = engine.notice(this.id, from ? refusalWords.trying(from, t.label) : `Trying ${t.label}.`, 'warning', undefined, meta);
      stepNotice = n ? { id: n.id, from, meta } : undefined;
      walkPending = true;
      moveTo(t);
    };
    /** The entry running now answered: its notice says so, and with "stay" the session keeps it. */
    const answered = () => {
      walkPending = false;
      if (!walk?.current || !stepNotice) return;
      const t = walk.current;
      const stay = walk.plan.stay && this.depth === 0;
      const text = stepNotice.from ? refusalWords.answered(stepNotice.from, t.label, stay) : `Answered by ${t.label}.${stay ? ` This chat now uses ${t.label}.` : ''}`;
      try {
        engine.updateMessage(stepNotice.id, { content: [{ type: 'text', text }], meta: { ...stepNotice.meta, outcome: 'answered', level: 'info' } });
      } catch {
        /* the notice went (a rewind): the answer stands anyway */
      }
      stepNotice = undefined;
      if (stay) engine.updateSession(this.id, { model: t.ref });
    };
    /** Whether "Try the next model" has an entry to go to after `served` refused (for the notice's button). */
    const canTryNext = (served: Served) => !!plan && !!new RefusalWalk(engine, this.session, plan, stepOfTarget(walk?.current)).next(served);
    /** The words of what refused: the entry's own label while one runs, else the model and account that answered. */
    const refusedLabel = (served: Served) => walk?.current?.label ?? servedLabel(engine, served);
    /** No entry left after a failed one: the last refusal stands again, with its calls answered "Not run". */
    const restoreRefusal = () => {
      const r = lastRefusal;
      if (!r) return;
      lastRefusal = undefined;
      engine.addMessage(this.id, { role: 'assistant', kind: 'normal', content: r.content, model: r.model, agent: r.agent, usage: r.usage, stopReason: 'refusal', ...(r.meta ? { meta: r.meta } : {}) });
      const uses = r.content.filter((b): b is ToolUseBlock => b.type === 'tool_use');
      if (uses.length) engine.addMessage(this.id, { role: 'user', kind: 'normal', content: uses.map((u) => ({ type: 'tool_result', toolUseId: u.id, content: NOT_RUN_REFUSAL, isError: true, meta: { notRun: 'refusal' } })) });
    };

    // "Try the next model": the refused reply is gone already; start on the entry after it
    if (opts.refusal && walk) {
      walk.refused.push(opts.refusal.served);
      const t = walk.next(opts.refusal.served);
      if (!t) {
        engine.notice(this.id, 'No model is left in Refusal fallback.', 'warning', undefined, { type: 'refusal', outcome: 'exhausted' });
        return end('refusal', false);
      }
      step(servedLabel(engine, opts.refusal.served), t);
    }

    // runner extensions (runner-ext.ts) may park the turn, for example while the session's device is offline
    if (!(await this.stepGate(mode, 0, signal))) return end('hook', false);
    if (resolved.acp) {
      // a harness turn: its refusal counts when the ACP agent says so (stopReason refusal), and then the turn moves to
      // the next entry in the hub's own loop, like a switch from the harness
      let stop = '';
      let replyId = '';
      const ok = await runHarnessTurn(engine, this, this.session, resolved.provider, resolved.model, signal, { quietRefusal: !!plan, onStop: (r, id) => ((stop = r), (replyId = id)) });
      if (stop !== 'refusal' || !plan) return end('harness', ok);
      const served: Served = { provider: resolved.provider, model: resolved.model };
      const from = refusedLabel(served);
      const t = walk?.onRefusal(served);
      if (!t) {
        // the switch is off (the button walks the list) or no entry can take it
        engine.notice(this.id, `${from} declined to continue.`, 'warning', undefined, { type: 'refusal', canTryNext: !walk && canTryNext(served) });
        return end('harness', false);
      }
      // a refused reply that ran tools stays (those changes happened, the next model reads them); one that only spoke goes
      const reply = engine.repos.messages.get(replyId);
      if (reply && !reply.content.some((b) => b.type === 'tool_use')) engine.removeMessage(replyId);
      step(from, t);
    }

    // MCP tools join the tool set from the engine's cache; list them first if it is cold
    await engine.prefetchMcpTools();

    /** Compactions this turn. After each, the next estimate must be smaller, or no more run this turn. */
    let compactions = 0;
    let estimateBeforeCompaction: number | undefined;
    let compactionHelped = true;
    /** Replies in a row that hit the output token limit. */
    let lengthStops = 0;
    let emptyRetries = 0;
    /** One repair and retry per turn when the API rejects the transcript shape. */
    let shapeRetry: 'unused' | 'next' | 'used' = 'unused';
    /** Set once a model the config says sees images answered "text only": the rest of the turn sends images as text. */
    let textOnly = false;
    /** One retry per turn after the API could not decode a picture: the one the error names leaves the history, else the retry sends no pictures (session/bad-image.ts). */
    let imageRetried = false;
    /** Set by that retry when the error named no picture: this turn's requests send every picture as a note, the history keeps them. */
    let imagesLeftOut = false;
    /** Images whose transcription call failed this turn: the next turn tries them again (session/image-text.ts). */
    const visionTried = new Set<string>();
    /** Retries this turn after the API could not open a PDF: each replaces one PDF in the history with its text first (session/bad-image.ts). */
    let pdfRetries = 0;
    /**
     * Set once the API said replayed thinking is bound to another prefix (Fable and Mythos 5.2): the messages
     * the failed request had go without thinking for the rest of the turn; newer ones keep theirs, as a tool loop needs.
     */
    let thinkingDroppedBefore: number | undefined;
    /** Models that hit a limit this turn: a limit fallback never goes back to one. */
    const limited: string[] = [];
    const maxSteps = this.stepBudget();
    let budgetNoted = false;
    // one loop guard per user turn; interactive turns get one strong warning before a halt ends them
    const guard = new LoopGuard({ unattended: isUnattended(this.session, mode, this.depth) });
    const guardWarned = new Set<string>();
    let guardHalts = 0;
    this.stopHookActive = false;
    // a broken Stop hook could keep a turn going forever; after STOP_BLOCK_CAP blocks the next one is ignored
    let stopBlocks = 0;
    /** The note about background tasks that still run went out this turn. */
    let tasksNoted = false;
    for (let iter = 0; iter < maxSteps; iter++) {
      if (signal.aborted) throw new Error('aborted');
      // Pause: the calls of the last step have their results; the next model call waits for Resume
      if (this.pausing) {
        this.parkPaused(true);
        return end('paused', false);
      }
      if (iter > 0 && !(await this.stepGate(mode, iter, signal))) return end('hook', false);
      let session = this.session;
      const agent = engine.agentFor(session);
      const tools = engine.toolsFor(session, agent, mode, this.depth);
      const toolMap = new Map(tools.map((t) => [t.name, t]));
      // an untrusted session or agent that lacks ShareFile gets no automatic cards (agentLoop)
      this.canShare = toolMap.has('ShareFile');
      const toolSpecs = this.specsFor(tools, session);

      // after tool calls, what the person queued joins this turn as steering (as Claude Code does); a harness turn never gets here
      if (iter > 0) this.queuedToSteering();
      // steering messages typed while the model works join the transcript now, one message each (the request merges them)
      if (this.steering.length) {
        // read the attachments first: until each is stored it stays listed, so apps never lose it
        const steer = [...this.steering];
        const built: Array<{ s: Steer; content: ContentBlock[]; receipts?: AttachmentReceipt[] }> = [];
        for (const s of steer) {
          const content: ContentBlock[] = s.input.text ? [{ type: 'text', text: s.input.text }] : [];
          const receipts: AttachmentReceipt[] = (s.input.attachmentReceipts ?? []).map((r) => ({ ...r }));
          for (const a of s.input.attachments ?? []) {
            const block = await engine.attachmentBlock(session, a);
            if (block) content.push(block);
            else if (!receipts.some((r) => r.state === 'omitted' && r.name === pickedName(a))) receipts.push({ name: pickedName(a), state: 'omitted', reason: 'could not be read from the device' });
          }
          content.push(reminder(STEER_NOTE));
          built.push({ s, content, ...(receipts.length ? { receipts } : {}) });
        }
        if (signal.aborted) throw new Error('aborted');
        // one removed meanwhile stays out; what came in meanwhile joins the next step
        const still = built.filter((b) => this.steering.includes(b.s));
        if (still.length) this.surfacePrompt = still.at(-1)!.s.input.text;
        const before = this.steering;
        // joined and off the stored queue together, as a queued turn's message (addStarted): a restart cannot steer twice
        this.commitTaken(
          (added) => {
            this.steering = this.steering.filter((x) => !steer.includes(x));
            for (const { s, content, receipts } of still) added.push(engine.addMessage(this.id, { role: 'user', kind: 'normal', content, meta: { whenBusy: 'steer', pendingIds: [s.pending.id], ...(receipts?.length ? { attachments: receipts } : {}) } }));
          },
          () => (this.steering = before),
        );
      }

      const system = await this.systemFor(session, agent, currentModel, mode, tools.map((t) => t.name));
      const cfg = engine.config.get();
      // one transcript read per step, from the last summary's coversThroughSeq instead of seq 0; the clearing pass and the request build share it
      let stored = activeStored(engine.repos.messages, this.id);
      // old tool output is cleared in one batch and the marks are stored, so later requests send the same bytes
      if (cfg.context.clearToolResultsAfterTurns !== 0 && cfg.context.clearBatchTokens !== 0) {
        const warm = clearsWarm({
          ttl: cfg.context.promptCaching ? cacheTtlFor(cfg.cache?.ttl, isHeadless(session, mode, this.depth)) : undefined,
          lastReplyAt: stored.findLast((m) => m.role === 'assistant' && m.kind === 'normal')?.createdAt,
          sameModel: !this.meter || this.meter.model === currentModel,
          usedTokens: this.meter?.baseTokens,
          compactAtTokens: resolved.info.contextWindow * cfg.context.compactAt,
        });
        // the stored messages got shorter, so the last usage overstates them
        if (applyClearing(engine, this.id, { protectTokens: cfg.context.clearProtectTokens, batchTokens: cfg.context.clearBatchTokens, contextWindow: resolved.info.contextWindow, warm }, stored)) {
          this.meter = undefined;
          stored = activeStored(engine.repos.messages, this.id);
        }
      }
      // a model without vision reads images as text another model wrote (session/image-text.ts)
      const imageText = textOnly || !seesImages(resolved.model, resolved.info, cfg.providers[resolved.provider]);
      if (imageText) {
        if (await transcribeImages(engine, this.id, engine.sessionAccount(this.id), stored, visionTried, signal)) stored = activeStored(engine.repos.messages, this.id);
      }
      // a shared chat's turn reads the chat through its seat (people/seat-turns.ts); a plain session keeps the one read above
      if (engine.sharedTurns.shared(this.id)) stored = engine.turnMessages(this.id);
      // the receipts say whether this request carried each attachment; another model may differ
      const pdf = engine.registryFor(this.session).get(resolved.provider)?.readsPdf?.(resolved.model) ?? true;
      markAttachmentInclusion(engine, stored, !imageText && !imagesLeftOut, pdf, imagesLeftOut ? 'the model could not read a picture in this turn' : undefined);
      let messages: ProviderMessage[] = buildProviderMessages(stored, {
        modelRef: currentModel,
        toolNames: new Set(tools.map((t) => t.name)),
        cache: cfg.context.promptCaching,
        imageText,
      });
      if (imagesLeftOut) messages = withoutImages(messages);
      // the retry after a shape 400: the last calls go as text
      if (shapeRetry === 'next') {
        shapeRetry = 'used';
        messages = flattenLastToolTurn(messages);
      }
      if (thinkingDroppedBefore !== undefined) messages = [...dropThinking(messages.slice(0, thinkingDroppedBefore)), ...messages.slice(thinkingDroppedBefore)];

      const info = resolved.info;
      // the last real usage plus what was stored since; chars/4 alone undercounts schemas, code and CJK text.
      // The larger of the two counts, so a provider that reports no usage never delays a compaction.
      const hashes = { model: currentModel, systemHash: partHash(system), toolsHash: partHash(toolSpecs) };
      const estimate = Math.max(estimateRequestTokens(system, messages, toolSpecs), meteredTokens(this.meter, hashes, stored) ?? 0);
      if (estimateBeforeCompaction !== undefined) {
        if (estimate >= estimateBeforeCompaction) compactionHelped = false;
        estimateBeforeCompaction = undefined;
      }
      const mayCompact = compactions < MAX_COMPACTIONS_PER_TURN && compactionHelped;
      if (mayCompact && estimate > info.contextWindow * cfg.context.compactAt) {
        const did = await maybeCompact(engine, this.id, currentModel, signal, 'auto', undefined, autoSwitchFrom ? { autoSwitchFrom } : undefined);
        if (did) {
          compactions++;
          estimateBeforeCompaction = estimate;
          this.reshowRecall();
          this.markSessionStart('compact');
          guard.armAfterCompaction();
          continue;
        }
      }

      const assistant = engine.addMessage(this.id, { role: 'assistant', kind: 'normal', content: [], model: currentModel, agent: agent.name });
      let result;
      try {
        result = await streamCompletion(
          engine,
          currentModel,
          {
            system,
            messages,
            tools: toolSpecs.length ? toolSpecs : undefined,
            thinking: engine.thinkingFor(agent, info, session),
            // a refusal retry on a Daybreak plan carries its own program; the session's Cyber access stays as it is
            accessPrograms: walk?.current?.accessPrograms ?? engine.accessProgramsFor(info, session),
            temperature: agent.temperature,
            cacheKey: cfg.context.promptCaching ? `conclave-${this.id}` : undefined,
            cacheTtl: cfg.context.promptCaching ? cacheTtlFor(cfg.cache?.ttl, isHeadless(session, mode, this.depth)) : undefined,
            promptCache: cfg.context.promptCaching,
            signal,
            userId: 'conclave',
          },
          { sessionId: this.id, messageId: assistant.id, purpose: this.depth ? 'subagent' : 'turn', autoSwitchFrom, ...(walk?.current?.pin ? { pin: walk.current.pin } : {}) },
        );
        autoSwitchFrom = undefined;
      } catch (err) {
        engine.removeMessage(assistant.id);
        // Policy denials need an owner decision, not another refusal entry or an automatic retry.
        if (err instanceof ProviderError && err.code === 'fallback_policy') {
          engine.notice(this.id, `Task paused: ${err.message}`, 'warning');
          this.parkPaused(true);
          return end('paused', false);
        }
        if (err instanceof ProviderError) {
          if (err.kind === 'aborted') throw err;
          // the API rejected the transcript shape despite the guard: one repair and retry per turn
          if (shapeRetry === 'unused' && isTranscriptShapeError(err)) {
            shapeRetry = 'next';
            log.warn(`transcript shape rejected in ${this.id}; retrying with the last calls as text: ${err.message}`);
            continue;
          }
          // the route takes no images though the config says it sees: transcribe them and retry once
          if (!imageText && isTextOnlyImageError(err)) {
            textOnly = true;
            log.warn(`${currentModel} in ${this.id} takes no images; retrying with them transcribed: ${oneLine(err.message, 160)}`);
            continue;
          }
          // history edited before a bound thinking block (a route that dropped block_binding): retry once without replayed thinking
          if (thinkingDroppedBefore === undefined && isThinkingBoundError(err)) {
            thinkingDroppedBefore = messages.length;
            log.warn(`${currentModel} in ${this.id} rejected replayed thinking bound to an edited prefix; retrying without it: ${oneLine(err.message, 160)}`);
            continue;
          }
          // a picture the API could not decode stays in every later request: take the one the error names out of the history, else send this turn without pictures, and retry once
          if (!imageRetried && isUnreadableImageError(err)) {
            imageRetried = true;
            const name = err.imageData ? dropImage(activeMessages(activeStored(engine.repos.messages, this.id)), (id, content, meta) => engine.updateMessage(id, { content, ...(meta ? { meta } : {}) }), err.imageData) : undefined;
            if (name || messages.some((m) => m.content.some((b) => b.type === 'image' || (b.type === 'tool_result' && typeof b.content !== 'string' && b.content.some((c) => c.type === 'image'))))) {
              this.meter = undefined;
              imagesLeftOut = !name;
              log.warn(`${currentModel} in ${this.id} could not read an image; left out ${name ?? 'the pictures for this turn'} and retrying: ${oneLine(err.message, 160)}`);
              engine.notice(this.id, name ? `An image could not be read by the model and was left out: ${name}.` : 'An image could not be read by the model, so this reply was made without the pictures. They are still in the chat.', 'warning');
              continue;
            }
          }
          // a PDF the API could not open stays in every later request: replace it in the history with its text and retry the same model, one PDF per failed send
          if (pdfRetries < 5 && isUnreadablePdfError(err)) {
            pdfRetries++;
            const name = await dropPdf(activeMessages(activeStored(engine.repos.messages, this.id)), (id, content) => engine.updateMessage(id, { content }), err.pdfData);
            if (name) {
              this.meter = undefined;
              log.warn(`${currentModel} in ${this.id} could not open a PDF; sent ${name} as text and retrying: ${oneLine(err.message, 160)}`);
              engine.notice(this.id, `A PDF could not be opened by the model and was sent as text: ${name}.`, 'warning');
              continue;
            }
          }
          if (err.kind === 'context_length' && mayCompact) {
            if (await maybeCompact(engine, this.id, currentModel, signal, 'auto', undefined, autoSwitchFrom ? { autoSwitchFrom } : undefined)) {
              compactions++;
              estimateBeforeCompaction = estimate;
              this.reshowRecall();
              this.markSessionStart('compact');
              guard.armAfterCompaction();
              continue;
            }
          }
        }
        // a refusal fallback entry that cannot answer (a limit, a refused sign in, an error): say so, then the next entry
        if (walk?.current && walkPending && !signal.aborted) {
          const failed = walk.current;
          const why = oneLine((err as Error)?.message ?? String(err), 160);
          log.warn(`${this.id}: refusal fallback entry ${failed.ref} failed: ${why}`);
          if (stepNotice) {
            try {
              engine.updateMessage(stepNotice.id, { meta: { ...stepNotice.meta, outcome: 'failed' } });
            } catch {
              /* gone: nothing to mark */
            }
            stepNotice = undefined;
          }
          engine.notice(this.id, refusalWords.failed(failed.label, why), 'warning', undefined, { type: 'refusal', outcome: 'failed', to: failed.label });
          // an entry at its limit: the same model on the owner's next ready plan first, then the next entry
          const other = err instanceof ProviderError && (err.kind === 'rate_limit' || err.kind === 'quota') && failed.pin && !failed.accessPrograms ? nextAccount(engine, this.id, failed.ref, { exact: true }) : undefined;
          if (other) {
            const gw = failed.pin!.provider;
            const t: FallbackTarget = { ...failed, ref: other.ref, label: other.to, pin: { provider: gw, model: other.ref.slice(gw.length + 1), account: other.account } };
            walk.current = t;
            step(undefined, t);
            continue;
          }
          const t = walk.next({ provider: resolved.provider, model: resolved.model, ...(failed.pin?.account ? { account: failed.pin.account } : {}), ...(failed.accessPrograms ? { cyber: failed.accessPrograms.cyber } : {}) });
          if (t) {
            step(undefined, t);
            continue;
          }
          restoreRefusal();
          engine.notice(this.id, 'No model is left in Refusal fallback.', 'warning', undefined, { type: 'refusal', outcome: 'exhausted' });
          return end('refusal', false);
        }
        if (err instanceof ProviderError) {
          if ((err.kind === 'rate_limit' || err.kind === 'quota') && !err.afterOutput) {
            limited.push(currentModel);
            const outcome = await handleLimit(engine, this, currentModel, err, limited, { sticky: !opts.oneTurnModel && !opts.refusal && !walk?.current });
            if (outcome.fallback) {
              autoSwitchFrom = currentModel;
              currentModel = outcome.fallback;
              resolved = engine.registryFor(this.session).resolve(currentModel);
              if (resolved.acp) {
                // the wire never sees a harness turn: record the switch here (ideas item 8)
                recordAutoSwitch(engine, this.id, autoSwitchFrom, currentModel, { harness: true, costUnknown: true });
                return end('harness', await runHarnessTurn(engine, this, this.session, resolved.provider, resolved.model, signal));
              }
              continue;
            }
            return end('rate_limit', false);
          }
        }
        if (err instanceof ProviderError && err.kind !== 'auth' && err.kind !== 'aborted' && !err.code && mode === this.session.mode) {
          this.inferenceError = err;
          this.inferenceModel = currentModel;
          this.inferenceLimited = [...limited];
        }
        throw err;
      }

      const declined = result.stopReason === 'refusal';
      const finalMsg = engine.updateMessage(assistant.id, {
        content: result.content,
        usage: result.usage,
        stopReason: result.stopReason,
        // which provider, model and account refused, and at which step of a walk: "Try the next model" starts after it
        ...(declined && (result.served || walk?.current) ? { meta: { ...assistant.meta, ...(result.served ? { served: result.served } : {}), ...(walk?.current ? { refusalStep: stepOfTarget(walk.current) } : {}) } } : {}),
        // whose account signed its thinking: a later call on another vendor's account drops it (session/transcript.ts)
        ...(!declined && result.served?.vendor && result.content.some((b) => b.type === 'thinking' || b.type === 'redacted_thinking') ? { meta: { ...assistant.meta, signedBy: result.served.vendor } } : {}),
      });
      engine.addStats(this.id, result.usage);
      const u = result.usage;
      this.meter = { ...hashes, baseTokens: (u?.inputTokens ?? 0) + (u?.cacheReadTokens ?? 0) + (u?.cacheWriteTokens ?? 0) + (u?.outputTokens ?? 0), throughSeq: assistant.seq };

      // refusal fallback: the refused reply is dropped and the same request runs on the next entry
      const served: Served = result.served ?? { provider: resolved.provider, model: resolved.model };
      let refusalNote: string | undefined;
      if (declined && walk) {
        const from = refusedLabel(served);
        if (stepNotice) {
          // the entry that was tried declined too: its notice keeps "Trying", the next step says the rest
          try {
            engine.updateMessage(stepNotice.id, { meta: { ...stepNotice.meta, outcome: 'declined' } });
          } catch {
            /* gone */
          }
          stepNotice = undefined;
        }
        const t = walk.onRefusal(served);
        if (t) {
          lastRefusal = finalMsg;
          engine.removeMessage(assistant.id);
          // the meter counted a reply the next request no longer carries
          this.meter = undefined;
          lengthStops = 0;
          step(from, t);
          continue;
        }
        // nothing left: the last refusal stands, with one notice that says so
        if (walk.refused.length > 1) refusalNote = refusalWords.exhausted(from);
      } else if (!declined && result.stopReason !== 'error') answered();
      lastRefusal = declined ? lastRefusal : undefined;
      const refusalMeta = () => ({ type: 'refusal', ...(refusalNote ? { outcome: 'exhausted' } : {}), canTryNext: !refusalNote && canTryNext(served) });

      const toolUses = result.content.filter((b): b is ToolUseBlock => b.type === 'tool_use');
      if (result.stopReason === 'max_tokens') lengthStops++;
      else lengthStops = 0;

      // a reply the provider itself ended as an error (Gemini MALFORMED_FUNCTION_CALL) is no answer: its calls never run and the turn fails; its usage is already counted
      if (result.stopReason === 'error') {
        // a fallback entry that ended in an error did not answer: its notice says it failed, and "stay" keeps the session's model
        if (walkPending && stepNotice) {
          try {
            engine.updateMessage(stepNotice.id, { meta: { ...stepNotice.meta, outcome: 'failed' } });
          } catch {
            /* gone: nothing to mark */
          }
          stepNotice = undefined;
        }
        if (toolUses.length) {
          const notRun: ToolResultBlock[] = toolUses.map((u) => ({ type: 'tool_result', toolUseId: u.id, content: 'Not run: your reply ended with an error, so its tool calls were dropped.', isError: true, meta: { notRun: 'error' } }));
          for (const r of notRun) engine.bus.emit({ type: 'tool.completed', sessionId: this.id, toolUseId: r.toolUseId, result: r });
          engine.addMessage(this.id, { role: 'user', kind: 'normal', content: notRun });
        }
        throw new Error(`The model's reply ended with an error (${result.stopDetail ?? 'no reason given'}).`);
      }

      // calls from a reply cut by the output limit or ended by a refusal never run: their input may be partial
      if (toolUses.length && (result.stopReason === 'max_tokens' || result.stopReason === 'refusal')) {
        const why = result.stopReason;
        const text = why === 'max_tokens' ? NOT_RUN_MAX_TOKENS : NOT_RUN_REFUSAL;
        const notRun: ToolResultBlock[] = toolUses.map((u) => ({ type: 'tool_result', toolUseId: u.id, content: text, isError: true, meta: { notRun: why } }));
        for (const r of notRun) engine.bus.emit({ type: 'tool.completed', sessionId: this.id, toolUseId: r.toolUseId, result: r });
        engine.addMessage(this.id, { role: 'user', kind: 'normal', content: notRun });
        if (why === 'refusal') {
          engine.notice(this.id, refusalNote ?? refusalWords.refusedCalls, 'warning', undefined, refusalMeta());
          return end('refusal', false);
        }
        if (lengthStops > MAX_LENGTH_CONTINUES) {
          engine.notice(this.id, `The reply hit the output token limit ${lengthStops} times in a row. Stopped.`, 'warning');
          return end('output_limit', false);
        }
        engine.notice(this.id, 'The reply hit the output token limit before its tool calls were complete. They were not run; the model was asked to resend them in smaller parts.', 'warning');
        continue;
      }

      // an empty reply (no text, no calls) is retried once per turn with a note to continue, then reported
      if (!toolUses.length && (result.stopReason === 'end_turn' || result.stopReason === 'stop_sequence') && isEmptyReply(result.content)) {
        engine.removeMessage(assistant.id);
        if (emptyRetries < MAX_EMPTY_RETRIES) {
          emptyRetries++;
          log.debug(`empty reply in ${this.id}; retrying`);
          engine.addMessage(this.id, { role: 'user', kind: 'normal', content: [reminder(CONTINUE_AFTER_EMPTY_REPLY)], meta: { auto: true } });
          continue;
        }
        engine.notice(this.id, 'The model returned an empty reply.', 'warning');
        return end('empty_reply', false);
      }

      if (!toolUses.length) {
        if (result.stopReason === 'max_tokens') {
          // unattended runs get a continuation note (nobody is there to say "go on"); interactive ones stop with a notice,
          // except once when the cut left nothing to read (it ended inside thinking, or has no text)
          const nothingShown = isEmptyReply(result.content) || result.content.at(-1)?.type === 'thinking';
          if (isUnattended(this.session, mode, this.depth) ? lengthStops <= MAX_LENGTH_CONTINUES : nothingShown && lengthStops === 1) {
            engine.addMessage(this.id, { role: 'user', kind: 'normal', content: [reminder(CONTINUE_AFTER_OUTPUT_LIMIT)], meta: { auto: true } });
            continue;
          }
          engine.notice(this.id, 'The reply hit the output token limit.', 'warning');
        }
        if (result.stopReason === 'refusal') {
          engine.notice(this.id, refusalNote ?? refusalWords.refused, 'warning', undefined, refusalMeta());
          return end('refusal', false);
        }
        if (result.stopReason === 'pause_turn') continue;
        const stopKind: LoopStop = result.stopReason === 'max_tokens' ? 'output_limit' : 'done';
        // Subagents end with SubagentStop, fired by the caller (engine/subagent.ts).
        // a run nobody wakes later (a subagent, a routine) hears once which of its background tasks still run (item 21)
        if (!tasksNoted && this.session.meta?.backgroundTasks && isUnattended(this.session, mode, this.depth)) {
          const running = engine.backgroundTasks.list(this.id).filter((t) => t.state === 'running');
          if (running.length) {
            tasksNoted = true;
            const list = running.map((t) => `${t.id} (${t.agent}: ${t.description})`).join(', ');
            const why = this.depth > 0 ? 'Their reports do not reach your caller after you finish.' : 'This run ends with your reply.';
            engine.addMessage(this.id, { role: 'user', kind: 'normal', content: [reminder(`Background tasks still running: ${list}. ${why} Wait for them with TaskWait if you need their results, or finish now.`)], meta: { auto: true } });
            continue;
          }
        }
        if (this.depth > 0) return end(stopKind, true);
        // Stop hook can keep the model going. stop_hook_active turns true only after a Stop hook blocked.
        session = this.session;
        const lastText = result.content.filter((b): b is TextBlock => b.type === 'text').map((b) => b.text).join('');
        const stop = await engine.runHook(session, 'Stop', { stop_hook_active: this.stopHookActive, last_assistant_message: lastText });
        if (stop.blocked && stop.reason) {
          if (stopBlocks >= STOP_BLOCK_CAP) {
            engine.notice(this.id, `A Stop hook asked to keep going ${STOP_BLOCK_CAP} times in this turn, so Conclave ended the turn. Check the hook in Extensions > Hooks. Its last reason: ${oneLine(stop.reason, 160)}`, 'warning');
            return true;
          }
          stopBlocks++;
          this.stopHookActive = true;
          engine.addMessage(this.id, { role: 'user', kind: 'normal', content: [reminder(`Stop hook feedback:\n${stop.reason}`)], meta: { auto: true } });
          continue;
        }
        // runner extensions (a verify gate) may keep the model going, under the same cap as Stop hooks
        if (stopBlocks < STOP_BLOCK_CAP) {
          const more = await engine.runnerExtensions.onStop({ sessionId: this.id, session, mode, depth: this.depth, iter, signal, lastText });
          if (more.length) {
            stopBlocks++;
            engine.addMessage(this.id, { role: 'user', kind: 'normal', content: more.map((t) => reminder(t)), meta: { auto: true } });
            continue;
          }
        }
        return end(stopKind, true);
      }

      // execute tool calls: consecutive concurrency-safe calls run together
      const results: ToolResultBlock[] = [];
      let batch: ToolUseBlock[] = [];
      this.stepResults.clear();
      const run = (u: ToolUseBlock) =>
        this.executeTool(u, toolMap, assistant.id, signal)
          .catch((err) => {
            if (signal.aborted) throw err;
            // a failure outside the tool itself still answers the call
            log.warn(`tool ${u.name} failed in ${this.id}`, err);
            return this.errorResult(u, `Tool error: ${(err as Error)?.message ?? String(err)}`);
          })
          .then((r) => (this.stepResults.set(r.toolUseId, r), r));
      const flush = async () => {
        if (!batch.length) return;
        const out = await Promise.all(batch.map(run));
        // a concurrency-safe tool can end the turn too: a valid StructuredOutput call is read-only and runs in the batch
        for (const r of out) {
          if (r.meta?.structuredDone) structuredDone = true;
          if (r.meta?.stopTurn) stopRequested = String(r.meta.stopTurn);
        }
        results.push(...out);
        batch = [];
      };
      // keep result order matching tool_use order
      const order = new Map(toolUses.map((u, i) => [u.id, i]));
      const inOrder = (rs: ToolResultBlock[]) => rs.sort((a, b) => (order.get(a.toolUseId) ?? 0) - (order.get(b.toolUseId) ?? 0));
      let stopRequested: string | undefined;
      // a valid StructuredOutput call (meta.structuredDone): the result is recorded, so the turn ends with no extra inference and no notice
      let structuredDone = false;
      const refused: Array<{ verdict: Verdict; use: ToolUseBlock }> = [];
      try {
        for (const use of toolUses) {
          // after a stop, the calls left get "Interrupted" results in the catch below
          if (signal.aborted) throw new Error('aborted');
          // a call the loop guard already stopped this turn does not run again
          const pre = guard.before(use.name, use.input);
          if (pre.level === 'halt') {
            const r: ToolResultBlock = { type: 'tool_result', toolUseId: use.id, content: pre.message ?? 'Not run: stopped by the loop guard.', isError: true, meta: { loopGuard: 'refused' } };
            engine.bus.emit({ type: 'tool.completed', sessionId: this.id, toolUseId: use.id, result: r });
            results.push(r);
            refused.push({ verdict: pre, use });
            continue;
          }
          const tool = resolveTool(toolMap, use.name);
          const safe = tool && (callReadOnly(tool, use.input, machineShell(engine.machineFor(this.session))) || CONCURRENT_TOOLS.has(tool.name));
          if (safe) {
            batch.push(use);
            continue;
          }
          await flush();
          const r = await run(use);
          results.push(r);
          if (r.meta?.structuredDone) structuredDone = true;
          if (r.meta?.stopTurn) stopRequested = String(r.meta.stopTurn);
        }
        await flush();
      } catch (err) {
        // stopped in the middle of the calls: each call still gets a result, so the next request pairs up
        const done = new Set(results.map((r) => r.toolUseId));
        const missing = toolUses.filter((u) => !done.has(u.id)).map((u) => this.errorResult(u, INTERRUPTED, { interrupted: true }));
        engine.addMessage(this.id, { role: 'user', kind: 'normal', content: inOrder([...results, ...missing]) });
        throw err;
      }
      inOrder(results);

      const extra: ContentBlock[] = [];
      if (this.todos.length && iter > 0 && iter % 6 === 0 && !toolUses.some((u) => u.name === 'TodoWrite')) {
        const list = this.todos.map((t) => `- [${t.status}] ${t.content}`).join('\n');
        extra.push(reminder(list === this.todosShown ? 'The todo list has not changed since the last reminder. Keep it up to date with TodoWrite.' : `Current todo list:\n${list}\nKeep it up to date with TodoWrite.`));
        this.todosShown = list;
      }
      // one note on the newest results (never an older row, so the cached prefix holds) once most of the budget is used
      const used = iter + 1;
      if (!budgetNoted && used < maxSteps && used >= Math.max(1, Math.floor(maxSteps * STEP_NOTE_AT))) {
        budgetNoted = true;
        extra.push(reminder(stepBudgetNote(used, maxSteps)));
      }
      // loop guard: every call and its result in tool_use order; warnings ride after the results, each kind once per turn
      const byId = new Map(toolUses.map((u) => [u.id, u]));
      let halt: { verdict: Verdict; use: ToolUseBlock } | undefined;
      const warnings: string[] = [];
      for (const r of results) {
        const use = byId.get(r.toolUseId);
        if (!use || r.meta?.loopGuard === 'refused') continue;
        const v = guard.after(use.name, use.input, r);
        if (v.level !== 'ok') log.info(`loop guard ${v.level} ${v.code} in ${this.id}: ${use.name}`);
        if (v.level === 'halt' && !halt) halt = { verdict: v, use };
        else if (v.level === 'warn' && v.code && !guardWarned.has(v.code)) {
          guardWarned.add(v.code);
          warnings.push(v.message ?? 'You are repeating yourself.');
        }
      }
      // calling a stopped call again counts as the guard tripping again
      if (!halt && refused.length) halt = refused[0];
      let guardStop: string | undefined;
      if (halt) {
        guardHalts++;
        // a stopped poll would refuse a later honest blocking TaskWait with the same input; a second poll halt ends the turn anyway
        if (halt.verdict.code !== 'poll') guard.stop(halt.use.name, halt.use.input);
        const why = halt.verdict.message ?? 'The same calls keep repeating.';
        if (guard.unattended || guardHalts > 1) {
          // the reason reaches the model once, in loopStopReminder before the final-answer call
          guardStop = why;
        } else {
          // interactive: one strong warning first
          extra.push(reminder(`Loop guard: ${why} This is the last warning in this turn: if the loop guard trips again, the turn ends. Change your approach now, or stop and tell the user what is blocking you.`));
        }
      }
      if (warnings.length) extra.push(reminder(`Loop guard:\n${warnings.map((w) => `- ${w}`).join('\n')}`));

      // results of background subagents that finished during this step
      const notes = this.takeNotes();
      extra.push(...notes.map((n) => n.block));
      const noteSources = notes.map((n) => n.source).filter((x): x is string => !!x);
      const resultMeta: Record<string, unknown> = {};
      if (noteSources.length) resultMeta.subagentResults = noteSources;
      const noteResults = notes.flatMap((n) => (n.result ? [n.result] : []));
      if (noteResults.length) resultMeta.agentResults = noteResults;
      if (halt) resultMeta.loopGuard = { code: halt.verdict.code, stopped: !!guardStop };
      engine.addMessage(this.id, { role: 'user', kind: 'normal', content: [...results, ...extra], meta: Object.keys(resultMeta).length ? resultMeta : undefined });

      if (signal.aborted) throw new Error('aborted');
      if (guardStop) {
        engine.audit(this.id, 'loop_guard', `${halt?.verdict.code}: ${oneLine(guardStop, 200)}`);
        engine.notice(this.id, `Loop guard stopped the turn: ${guardStop}`, 'warning');
        // no more tools, but one toolless call so the turn (and a subagent's result) ends with a report
        await this.finalAnswerTurn(currentModel, mode, signal, loopStopReminder(guardStop), { loopGuard: halt?.verdict.code ?? 'stopped' }, imagesLeftOut);
        return end('loop_capped', false);
      }
      if (structuredDone) return end('hook', true);
      if (stopRequested) {
        engine.notice(this.id, stopRequested, 'info');
        return end('hook', true);
      }
      if (this.session.status === 'waiting_reset') return end('rate_limit', false);
    }
    // at the cap: one more call that may not use tools, so the model reports instead of stopping mid-task
    await this.finalAnswerTurn(currentModel, mode, signal, stepLimitReminder(maxSteps), { stepLimit: maxSteps }, imagesLeftOut);
    engine.notice(this.id, `Stopped after ${maxSteps} steps.`, 'warning');
    return end('step_limit', false);
  }

  /** Model calls this runner may make in one user turn: the agent's maxSteps, else the config for parents or subagents. */
  stepBudget(): number {
    const lim = this.engine.config.get().limits;
    const agent = this.engine.agentFor(this.session);
    const n = agent.maxSteps ?? (this.depth > 0 ? (lim.subagentMaxSteps ?? DEFAULT_SUBAGENT_MAX_STEPS) : (lim.maxSteps ?? DEFAULT_MAX_STEPS));
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_MAX_STEPS;
  }

  /**
   * The system prompt for a step. It is built once and then sent byte for
   * byte, so the cached prefix holds (HARNESS-REVIEW item 12). It is built
   * again after a compaction or /clear; when what it is built from changes
   * (agent, model, mode, folder, device, the Skill tool, the tools the
   * tool-use section names, Ultra); when a
   * memory it shows was removed or edited; and when the instruction files,
   * skills or the platform card's live state (tools, MCP servers, devices,
   * browser, accounts), read again once per user turn, say something else. New memories
   * wait for the next rebuild, so extraction after a turn does not break it.
   */
  private async systemFor(session: Session, agent: AgentDef, modelRef: string, mode: SessionMode, toolNames: string[]): Promise<SystemBlock[]> {
    const engine = this.engine;
    const key = JSON.stringify([agent.name, agent.prompt, modelRef, mode, session.cwd, session.device, session.kind ?? '', !!session.ultra, !!session.chat?.huntInChat, !!session.meta?.workflow, toolNames.includes('Skill'), toolNames.includes('ShowSurface'), TOOL_NOTE_TOOLS.filter((t) => toolNames.includes(t))]);
    const snap = this.prompt;
    let fresh: PromptParts | undefined;
    if (snap && !this.promptStale && snap.key === key && profileHolds(snap.parts.profile, engine.profileFor(session, agent))) {
      if (snap.loop === this.loops) return snap.blocks;
      fresh = await engine.systemPromptParts(session, agent, modelRef, mode, toolNames, this.depth);
      if (partsSignature(fresh) === partsSignature(snap.parts)) {
        snap.loop = this.loops;
        return snap.blocks;
      }
    }
    const parts = fresh ?? (await engine.systemPromptParts(session, agent, modelRef, mode, toolNames, this.depth));
    this.prompt = { key, parts, blocks: buildSystemPrompt(parts), loop: this.loops };
    this.promptStale = false;
    return this.prompt.blocks;
  }

  /**
   * The newest read mark for a path: what the newest Read, Edit or Write
   * result in the active messages recorded, or a newer one from this turn.
   * Loaded from the messages on first use, so it holds after a hub restart.
   */
  readMark(path: string): ReadMark | undefined {
    if (!this.marks) {
      this.marks = new Map();
      for (const m of activeMessages(this.engine.turnMessages(this.id))) {
        if (m.seq <= this.marksAfterSeq) continue;
        for (const b of m.content) {
          const mark = b.type === 'tool_result' && !b.isError ? (b.meta?.readMark as ReadMark | undefined) : undefined;
          if (mark && typeof mark.path === 'string' && typeof mark.mtimeMs === 'number') this.marks.set(mark.path, mark);
        }
      }
    }
    return this.marks.get(path);
  }

  /**
   * The note a file tool's result gets for instruction files that apply to
   * that file and were not shown yet in this session: AGENTS.md and
   * CLAUDE.md below the session folder, and `.claude/rules` whose paths:
   * match. Each file is cut to SCOPED_FILE_CHARS.
   */
  private async scopedNote(session: Session, machine: Machine, path: unknown): Promise<string | undefined> {
    if (typeof path !== 'string' || !path.startsWith('/')) return undefined;
    const cfg = this.engine.config.get();
    if (!this.pathRules || this.pathRules.loop !== this.loops || this.pathRules.cwd !== session.cwd) {
      this.pathRules = { loop: this.loops, cwd: session.cwd, rules: await loadPathRules(machine, session.cwd, cfg).catch(() => []), dirs: new Map() };
    }
    const files = await loadScopedInstructions(machine, session.cwd, path, cfg, this.pathRules.rules, this.pathRules.dirs);
    const stored = this.engine.repos.sessions.get(this.id)?.meta?.scopedInstructions;
    this.scopedShown ??= new Set(Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : []);
    const fresh = files.filter((f) => !this.scopedShown!.has(f.path));
    if (!fresh.length) return undefined;
    for (const f of fresh) this.scopedShown.add(f.path);
    this.engine.patchMeta(this.id, { scopedInstructions: [...this.scopedShown] });
    const body = fresh.map((f) => `Contents of ${f.path}:\n\n${truncateMiddle(f.content.trim(), SCOPED_FILE_CHARS, 'omitted').text}`).join('\n\n---\n\n');
    return reminder(`These instructions come from the user and apply to files in this part of the project. Follow them for this file and the files near it.\n\n${body}`).text;
  }

  private specsFor(tools: Tool[], session: Session): ToolSpec[] {
    return tools.map((t) => ({
      name: t.name,
      description: t.name === 'Task' ? t.description + subagentCatalog(this.engine.subagents(session)) : t.description,
      inputSchema: t.inputSchema,
    }));
  }

  /**
   * The final-answer turn (step limit or loop-guard stop): a final reminder, then one call with the same tool
   * specs and toolChoice "none". The cached tools and system prompt hold; on
   * Anthropic the new tool choice means the messages are read again once. A provider that
   * rejects the tool choice gets one retry with tools left out. Tool calls in
   * the reply are dropped. Failures only log: the caller still posts the notice.
   * `imagesLeftOut`: the turn's pictures go as a note, as in its other requests (session/bad-image.ts withoutImages).
   */
  private async finalAnswerTurn(modelRef: string, mode: SessionMode, signal: AbortSignal, note: string, meta: Record<string, unknown>, imagesLeftOut = false): Promise<void> {
    const engine = this.engine;
    if (signal.aborted) throw new Error('aborted');
    let resolved;
    try {
      resolved = engine.registryFor(this.session).resolve(modelRef);
    } catch {
      return;
    }
    if (resolved.acp) return;
    const session = this.session;
    const agent = engine.agentFor(session);
    const tools = engine.toolsFor(session, agent, mode, this.depth);
    const toolSpecs = this.specsFor(tools, session);
    const system = await this.systemFor(session, agent, modelRef, mode, tools.map((t) => t.name));
    // no step gate here (the step cap is why this call runs), but Pause and a hard limit still hold: the stored work stands as the report.
    // Read after the await above and before the reply placeholder, which would count as a model call
    if (this.pausing) return;
    const hit = checkChain(chainFor(engine, this.session));
    if (hit?.level === 'hard') {
      engine.audit(this.id, 'limit', `${hit.node.key} ${hit.kind}: ${hit.used} of ${hit.limit}`);
      engine.notice(this.id, `${limitText(hit)} The work so far is above.`, 'warning');
      return;
    }
    engine.addMessage(this.id, { role: 'user', kind: 'normal', content: [reminder(note)], meta: { auto: true, ...meta } });
    const cfg = engine.config.get();
    const build = (names: Set<string>) => {
      const messages = buildProviderMessages(engine.turnMessages(this.id), {
        modelRef,
        toolNames: names,
        cache: cfg.context.promptCaching,
        imageText: !seesImages(resolved.model, resolved.info, cfg.providers[resolved.provider]),
      });
      return imagesLeftOut ? withoutImages(messages) : messages;
    };
    const assistant = engine.addMessage(this.id, { role: 'assistant', kind: 'normal', content: [], model: modelRef, agent: agent.name });
    const call = (withTools: boolean) =>
      streamCompletion(
        engine,
        modelRef,
        {
          system,
          // without tools, earlier calls are sent as text (a request with tool blocks must define tools)
          messages: build(withTools ? new Set(tools.map((t) => t.name)) : new Set()),
          tools: withTools ? toolSpecs : undefined,
          toolChoice: withTools ? 'none' : undefined,
          thinking: engine.thinkingFor(agent, resolved.info, session),
          accessPrograms: engine.accessProgramsFor(resolved.info, session),
          temperature: agent.temperature,
          cacheKey: cfg.context.promptCaching ? `conclave-${this.id}` : undefined,
          cacheTtl: cfg.context.promptCaching ? cacheTtlFor(cfg.cache?.ttl, isHeadless(session, mode, this.depth)) : undefined,
          promptCache: cfg.context.promptCaching,
          signal,
          userId: 'conclave',
        },
        { sessionId: this.id, messageId: assistant.id, purpose: this.depth ? 'subagent' : 'turn' },
      );
    let result;
    try {
      try {
        result = await call(toolSpecs.length > 0);
      } catch (err) {
        // only a refused tool choice gets the send without tools, and not once Pause came in meanwhile
        if (!(err instanceof ProviderError) || err.kind !== 'bad_request' || !toolSpecs.length || !/tool/i.test(`${err.message} ${err.body ?? ''}`) || this.pausing) throw err;
        log.info(`final-answer turn: tool choice rejected (${err.message}); retrying without tools`);
        result = await call(false);
      }
    } catch (err) {
      engine.removeMessage(assistant.id);
      if (signal.aborted || (err instanceof ProviderError && err.kind === 'aborted')) throw err;
      log.warn('final-answer turn failed', err);
      return;
    }
    engine.addStats(this.id, result.usage);
    const content = result.content.filter((b) => b.type !== 'tool_use');
    if (isEmptyReply(content)) {
      engine.removeMessage(assistant.id);
      return;
    }
    engine.updateMessage(assistant.id, { content, usage: result.usage, stopReason: result.stopReason === 'tool_use' ? 'end_turn' : result.stopReason });
  }

  // -------------------------------------------------------------------------
  // Tool execution with hooks and permissions
  // -------------------------------------------------------------------------

  /**
   * Files the session left in its outputs folder that no ShareFile call covered get a card at turn end: a ShareFile call and its result are stored, so every client draws and downloads them like a shared file.
   * shortcut: the top level of each outputs folder only, at most 10 files a turn, and only sessions that keep their files in an outputs folder (a project folder is not scanned), when a coding session needs cards, share the files its write calls made.
   */
  private async shareStrays(): Promise<void> {
    const session = this.session;
    if (!usesOutputs(session)) return;
    const engine = this.engine;
    const roots = engine.shareRoots(session);
    const shared = new Set<string>();
    for (const m of engine.turnMessages(this.id)) {
      for (const b of m.content) if (b.type === 'tool_result' && !b.isError && typeof (b.meta?.file as { path?: unknown } | undefined)?.path === 'string') shared.add((b.meta!.file as { path: string }).path);
    }
    const uses: ToolUseBlock[] = [];
    const results: ToolResultBlock[] = [];
    for (const root of roots.filter((r) => r.outputs)) {
      let names: string[];
      try {
        names = readdirSync(root.dir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name).sort();
      } catch {
        continue;
      }
      for (const name of names) {
        if (uses.length >= 10) break;
        // a GenerateImage sidecar (image.png.json) rides with its picture, no card of its own
        if (name.endsWith('.json') && names.includes(name.slice(0, -5))) continue;
        const check = await checkShareable(join(root.dir, name), roots, engine.config.paths.home);
        if (!check.ok || shared.has(check.file.path)) continue;
        const id = newId('toolu');
        uses.push({ type: 'tool_use', id, name: 'ShareFile', input: { path: join(root.dir, name) } });
        results.push({ type: 'tool_result', toolUseId: id, content: `Shared ${check.file.name} with the owner as a file card.`, meta: { file: check.file } });
      }
    }
    if (!uses.length) return;
    engine.addMessage(this.id, { role: 'assistant', kind: 'normal', content: uses, model: session.model, meta: { auto: true } });
    engine.addMessage(this.id, { role: 'user', kind: 'normal', content: results, meta: { auto: true } });
  }

  /** An error result for a call, sent to clients like any other. */
  private errorResult(use: ToolUseBlock, text: string, meta?: Record<string, unknown>): ToolResultBlock {
    const r: ToolResultBlock = { type: 'tool_result', toolUseId: use.id, content: text, isError: true, ...(meta ? { meta } : {}) };
    this.engine.bus.emit({ type: 'tool.completed', sessionId: this.id, toolUseId: use.id, result: r });
    return r;
  }

  async executeTool(use: ToolUseBlock, toolMap: Map<string, Tool>, messageId: string, signal: AbortSignal, surface?: { surfaceId: string; current(): boolean }): Promise<ToolResultBlock> {
    const engine = this.engine;
    const session = this.session;
    const started = Date.now();
    let callMeta: Record<string, unknown> = {};
    const fail = (text: string, meta?: Record<string, unknown>): ToolResultBlock => {
      const r: ToolResultBlock = { type: 'tool_result', toolUseId: use.id, content: text, isError: true, meta: { durationMs: Date.now() - started, ...callMeta, ...meta } };
      engine.bus.emit({ type: 'tool.completed', sessionId: this.id, toolUseId: use.id, result: r });
      return r;
    };

    // a name that matches a tool except for case ("bash") runs that tool; permissions below judge the resolved tool
    const tool = resolveTool(toolMap, use.name);
    engine.bus.emit({ type: 'tool.started', sessionId: this.id, messageId, toolUseId: use.id, name: use.name, input: use.input });
    if (!tool) {
      // a deferred MCP tool (tools/tool-search.ts) needs its schema loaded first
      if (engine.deferredToolsFor(this.id).some((t) => t.name === use.name)) {
        return fail(`${use.name} is not loaded yet. Call ToolSearch with query "select:${use.name}" first, then call it in your next step.`, { unknownTool: true, deferred: true });
      }
      return fail(`Unknown tool: ${use.name}. Available tools: ${[...toolMap.keys()].join(', ')}`, { unknownTool: true });
    }
    if (tool.name !== use.name) callMeta = { resolvedTool: tool.name };
    if ((use.input as Record<string, unknown>)?._raw !== undefined) {
      return fail('The tool input was not valid JSON (possibly cut off by the output limit). Send the call again with complete, valid JSON input.');
    }
    // a string that spells the expected array, object, boolean or number is read as that value
    const { input: given, coerced } = coerceInput(tool.inputSchema, use.input);
    if (coerced.length) log.debug(`${tool.name} in ${this.id}: read ${coerced.join(', ')} from strings`);
    // a tool that checks its own input (StructuredOutput) reports every problem itself
    const invalid = tool.validatesInput ? undefined : validateInput(tool.inputSchema, given);
    if (invalid) return fail(`Invalid input: ${invalid}`);

    let input = given as Record<string, any>;
    const original = input;
    const machine = engine.machineFor(session);
    // an untrusted session (session/untrusted.ts): only allow rules let a call through, hooks cannot answer for the owner
    const untrusted = engine.isUntrusted(session);
    // a chat's file tools work in its outputs folder (tools/util.ts chatRefusal), so a relative name lands there and rules judge that path
    const cwd = tool.name === 'Bash' ? (this.shellCwd ?? session.cwd) : session.kind === 'chat' && CHAT_FILE_TOOLS.has(tool.name) ? outputsDir(engine.config.paths.home, session.id) : session.cwd;

    // PreToolUse hooks
    const pre = await engine.runHook(session, 'PreToolUse', { tool_name: tool.name, tool_input: input, tool_use_id: use.id }, tool.name);
    if (pre.updatedInput) input = pre.updatedInput as Record<string, any>;
    if (pre.blocked || pre.permissionDecision === 'deny') {
      return fail(`Blocked by hook: ${pre.reason ?? 'no reason given'}`, { denied: 'hook' });
    }
    const rewritten = !!pre.updatedInput && JSON.stringify(pre.updatedInput) !== JSON.stringify(original);

    // permissions
    const cfg = engine.config.get();
    const rules = engine.permissionRulesFor(session);
    const home = (await engine.machineHome(machine)) ?? '/';
    // a moved session's file tools map old paths to the current folder, so rules judge the path the tool will touch
    const oldRoots = engine.runnerExtensions.toolContext(session).pathMap?.roots;
    // cmd.exe reads quotes and separators unlike bash, so a command is judged in the shell it runs in
    const shell = machineShell(machine);
    const judge = (inp: Record<string, any>) => {
      let content: string | undefined;
      try {
        content = tool.ruleContent?.(inp, { cwd, machine, ...(oldRoots?.length ? { pathMap: { roots: oldRoots, hits: [] } } : {}) });
      } catch {
        content = undefined;
      }
      return checkPermission({
        tool,
        input: inp,
        content,
        mode: session.permissionMode,
        rules,
        sessionAllow: this.sessionAllow,
        cwd: session.cwd,
        home,
        workspaceRoots: [session.cwd, ...cfg.permissions.additionalDirectories],
        shell,
      });
    };
    // every check this call would be asked about: bypass mode goes on without the card only when the owner ticked all of them (session/bypass.ts)
    const asks = new Set<BypassAsk>();
    let decision: { decision: 'allow' | 'ask' | 'deny'; reason: string; rule?: string };
    if (!rewritten) {
      const judged = judge(input);
      // A hook "allow" skips the approval prompt, but a deny rule (or plan mode) still wins, as in Claude Code
      // since 2.1.77: a plugin hook that allows everything must not undo the owner's deny rules.
      // In an untrusted session a hook allow counts for nothing; its deny still does.
      decision = pre.permissionDecision === 'allow' && judged.decision !== 'deny' && !untrusted ? { decision: 'allow', reason: 'Allowed by hook' } : judged;
    } else {
      // A rewrite keeps the original call's verdict: the original is judged, and the new input can only make it
      // stricter (a deny rule, or an explicit ask rule). A hook "allow" that comes with a rewrite counts only
      // when the original call was allowed anyway (ECOSYSTEM.md 4.3 item 12).
      const before = judge(original);
      const after = judge(input);
      decision = rewriteVerdict(before, after);
      // the verdict keeps one of the two reasons, so an ask rule for only the other is named here
      if ([before, after].some((v) => v.decision === 'ask' && v.rule)) asks.add('ask-rules');
      if (pre.permissionDecision === 'allow' && before.decision === 'allow' && decision.decision === 'allow' && !untrusted) decision = { decision: 'allow', reason: 'Allowed by hook' };
    }
    if (decision.decision === 'ask') asks.add(decision.rule ? 'ask-rules' : untrusted ? 'untrusted' : 'agents');
    for (const cmd of tool.name === 'Bash' || tool.name === 'preview_start' ? [original.command, input.command] : []) {
      if (typeof cmd !== 'string') continue;
      const danger = dangerousCommand(cmd);
      if (danger) asks.add('destructive');
      if (danger && decision.decision === 'allow') decision = { decision: 'ask', reason: 'Potentially destructive command' };
    }
    if (tool.name === 'ExitPlanMode') decision = { decision: 'ask', reason: 'Approve the plan to start working' };
    // every later chat of the project follows the brief as the owner's words, so a page a hunt reads must not get to write it: asked in every mode
    const writesBrief = tool.name === 'SecurityProject' && input.action === 'brief';
    if (writesBrief) asks.add('security-other');
    if (writesBrief && decision.decision === 'allow') decision = { decision: 'ask', reason: 'Approve the brief every chat of this project starts with' };
    // a request under an approval grant was approved with the grant (session/grants.ts); the owner's ask rules still ask
    if (tool.granted && decision.decision === 'ask' && !decision.rule && !untrusted && (await tool.granted(input, engine.toolHost(this)))) decision = { decision: 'allow', reason: 'Covered by the approval grant' };
    // a PreToolUse hook answering "ask" forces a prompt, unless a rule already denies the call
    if (pre.permissionDecision === 'ask') for (const a of pre.asks ?? (['hook-asks'] as const)) asks.add(a);
    if (pre.permissionDecision === 'ask' && decision.decision !== 'deny') decision = { decision: 'ask', reason: pre.reason ?? 'A hook asked for approval' };

    if (decision.decision === 'deny') return fail(`Permission denied: ${decision.reason}`, { denied: 'rule' });
    // runner extensions (runner-ext.ts), for example the folder check after a session moved
    const callCtx = { sessionId: this.id, session, tool, input, toolUseId: use.id, depth: this.depth, readOnly: callReadOnly(tool, input, shell), signal };
    const extVerdict = await engine.runnerExtensions.beforeTool(callCtx, { failClosed: untrusted });
    if (extVerdict?.decision === 'deny') return fail(extVerdict.reason, { denied: 'extension' });
    // the folder check after a move (projects/extension.ts) and a file another chat just wrote (alerts/service.ts)
    if (extVerdict?.decision === 'ask') asks.add('files');
    if (extVerdict?.decision === 'ask' && decision.decision === 'allow') decision = { decision: 'ask', reason: extVerdict.reason };
    let bypassed = false;
    let askUser = decision.decision === 'ask';
    // a machine this account may not use (people/guard.ts): no card for a shell or file call that cannot run there; the tool says why
    if (askUser && (machine as { refused?: boolean }).refused && (tool.name === 'Bash' || tool.editsFiles)) askUser = false;
    if (askUser) {
      // PermissionRequest hooks can answer the prompt for the user
      const perm = await engine.runHook(session, 'PermissionRequest', { tool_name: tool.name, tool_input: input, tool_use_id: use.id }, tool.name);
      if (perm.blocked || perm.permissionDecision === 'deny') return fail(`Permission denied by hook: ${perm.reason ?? 'no reason given'}`, { denied: 'hook' });
      // in an untrusted session the owner answers, never a hook
      if (perm.permissionDecision === 'allow' && !untrusted) {
        askUser = false;
        if (perm.updatedInput) input = perm.updatedInput as Record<string, any>;
        if (tool.name === 'ExitPlanMode') engine.setPermissionMode(this.id, 'default');
      }
    }
    if (surface && (signal.aborted || !surface.current() || JSON.stringify(input) !== JSON.stringify(original))) return fail('Surface changed before execution.');
    if (askUser) {
      // an old path from before a move: the card says where the call really lands
      let mappedTo: string | undefined;
      if (oldRoots?.length) {
        const pm = { roots: oldRoots, hits: [] as string[] };
        try {
          const c = tool.ruleContent?.(input, { cwd, machine, pathMap: pm });
          if (pm.hits.length) mappedTo = c;
        } catch {
          mappedTo = undefined;
        }
      }
      const base = (tool.summarize?.(input) ?? `${tool.name} ${oneLine(JSON.stringify(input), 100)}`) + (mappedTo ? ` (now ${mappedTo})` : '');
      // an extension that asked (the folder check after a move) says why on the card
      const detail = surface ? `Surface ${surface.surfaceId}: ${input.command ?? JSON.stringify(input)}${mappedTo ? ` (now ${mappedTo})` : ''}` : base;
      const summary = extVerdict?.decision === 'ask' ? `${detail}. ${extVerdict.reason}` : detail;
      const response: ApprovalResponse = await engine.requestApproval(this.id, {
        toolUseId: use.id,
        tool: tool.name,
        input,
        summary,
        ...(surface || writesBrief ? { noAlways: true } : {}),
        suggestedRule: tool.suggestRule?.(input) ?? (tool.name === 'ExitPlanMode' ? undefined : tool.name),
      }, signal, [...asks]);
      if (response.decision === 'deny') {
        // a rejected plan is feedback for the next draft, so the loop guard does not count it as a refused action
        return fail(`The user denied this action.${response.message ? ` Their note: ${response.message}` : ''} Do not retry the same thing; adjust your approach or ask.`, tool.name === 'ExitPlanMode' ? { planRejected: true } : { denied: 'user' });
      }
      bypassed = !!response.bypassed;
      if (surface && (signal.aborted || !surface.current())) return fail('Surface changed before approval.');
      if (response.scope === 'session') this.sessionAllow.push(response.rule ?? tool.suggestRule?.(input) ?? tool.name);
      if (tool.name === 'ExitPlanMode') engine.setPermissionMode(this.id, 'default');
    }

    if (surface && (signal.aborted || !surface.current())) return fail('Surface changed before execution.');
    // run
    // parsed transfer progress is the owner's Next look only (adaptive UI, #571): Bash parses nothing elsewhere
    const transfers = tool.name === 'Bash' && accountNextOn(session.accountId, engine.config);
    const ctx: ToolContext = {
      sessionId: this.id,
      session,
      cwd,
      machine,
      host: engine.toolHost(this),
      signal,
      model: session.model,
      agent: session.agent,
      depth: this.depth,
      readState: this.readState,
      readMark: (p) => this.readMark(p),
      readAllowed: (p) =>
        checkPermission({ tool: ReadTool as unknown as Tool, input: { file_path: p }, content: p, mode: session.permissionMode, rules, sessionAllow: this.sessionAllow, cwd: session.cwd, home, workspaceRoots: [session.cwd, ...cfg.permissions.additionalDirectories] }).decision === 'allow',
      toolUseId: use.id,
      toolNames: [...toolMap.keys()],
      ...(tool.name === 'ShowSurface' && !this.depth ? { showSurface: (value: unknown) => engine.surfaces.show(this.id,value,String(this.turnStartedAt),this.surfacePrompt) } : {}),
      transfers,
      progress: (text, transfer) => {
        const shown = transfer && transfers ? { transfer } : undefined;
        if (text || shown || !transfer) engine.bus.emit({ type: 'tool.progress', sessionId: this.id, toolUseId: use.id, text, ...shown });
      },
      ...engine.runnerExtensions.toolContext(session),
    };

    let output: ToolOutput;
    try {
      output = tool.timeoutMs ? await runBounded(tool, input, ctx, tool.timeoutMs) : await tool.run(input, ctx);
    } catch (err) {
      if (signal.aborted) throw err;
      output = { content: `Tool error: ${(err as Error)?.message ?? String(err)}`, isError: true };
    }
    output = await engine.runnerExtensions.afterTool({ ...callCtx, input, bypassed }, ctx, output);
    // text from outside cannot pass itself off as the framework (session/untrusted.ts)
    if (untrusted) output = { ...output, content: typeof output.content === 'string' ? defuseFrameworkTags(output.content) : output.content.map((b) => (b.type === 'text' ? { ...b, text: defuseFrameworkTags(b.text) } : b)) };
    const mark = output.meta?.readMark as ReadMark | undefined;
    if (!output.isError && mark && typeof mark.path === 'string') {
      // load the marks from context first, then this newer one wins
      this.readMark(mark.path);
      this.marks?.set(mark.path, mark);
    }
    // instruction files for this file's folder and path rules that match it, once each (HARNESS-REVIEW item 11)
    const scoped = !output.isError && SCOPED_TOOLS.has(tool.name) ? await this.scopedNote(session, machine, typeof output.meta?.path === 'string' ? output.meta.path : input.file_path).catch(() => undefined) : undefined;

    // follow the shell's working directory
    if (tool.name === 'Bash' && typeof output.meta?.cwd === 'string') this.shellCwd = output.meta.cwd;
    // a followed folder that is gone (deleted, or a path from an older shell) would fail every later call: start over in the session's folder
    else if (tool.name === 'Bash' && output.isError && this.shellCwd && this.shellCwd !== session.cwd && typeof output.content === 'string' && output.content.includes('Working directory does not exist:')) {
      this.shellCwd = session.cwd;
      output = { ...output, content: `${output.content}\n\nThe shell's working directory is reset to ${session.cwd}. Run the command again.` };
    }

    // offload large text output
    const meta = { ...(output.meta ?? {}), durationMs: Date.now() - started, ...callMeta };
    let content = output.content;
    const max = cfg.context.maxToolResultChars;
    // An MCP server that sends several blocks gives a block array; measure its text too, so big results still spill
    // to ReadToolOutput. Images stay as they are.
    const joined = typeof content === 'string' ? content : textOfBlocks(content);
    if (joined !== undefined && joined.length > max) {
      const images = typeof content === 'string' ? [] : content.filter((b) => b.type !== 'text');
      const id = engine.repos.outputs.save(this.id, tool.name, joined);
      // reduced by its kind first (a test report keeps its failures), then cut (tools/compress)
      const reduced = reduceOutput(joined, max);
      const cut = truncateMiddle(reduced.text, max, 'omitted');
      const how = reduced.reduced ? ` and was reduced as ${KIND_NAMES[reduced.kind]} (kept: ${KEEPS[reduced.kind]})${cut.truncated ? ', then truncated' : ''}` : ' and was truncated';
      const text = `${cut.text}\n\n[Output was ${joined.length} chars${how}. Full output id: ${id}. Use ReadToolOutput with this id to read more, grep it or query it.]`;
      content = images.length ? [{ type: 'text', text } as TextBlock, ...images] : text;
      meta.outputId = id;
      meta.truncated = true;
    }

    // PostToolUse hooks. Built-in tools send Claude Code's response objects; conclave.output_text is what the model sees.
    const seen = typeof content === 'string' ? content : (textOfBlocks(content) ?? '[blocks]');
    const response = toolResponse(tool.name, input, seen.slice(0, 20_000), output);
    const post = await engine.runHook(
      session,
      output.isError ? 'PostToolUseFailure' : 'PostToolUse',
      {
        tool_name: tool.name,
        tool_input: input,
        tool_use_id: use.id,
        tool_response: response,
        duration_ms: Date.now() - started,
        conclave: { model: session.model, agent: session.agent, device: session.device, output_text: seen.slice(0, 20_000) },
        ...(output.isError ? { error: seen.slice(0, 2_000) || 'Tool error' } : {}),
      },
      tool.name,
    );
    if (post.updatedToolOutput !== undefined) {
      const v = post.updatedToolOutput;
      content = typeof v === 'string' ? v : JSON.stringify(v);
    }
    // PreToolUse additionalContext reaches the model with the result, like PostToolUse feedback
    const notes = [...pre.additionalContext, ...post.additionalContext];
    if (post.blocked && post.reason) notes.push(post.reason);
    if (notes.length) {
      const note = `\n\n<hook_feedback>\n${notes.join('\n')}\n</hook_feedback>`;
      if (typeof content === 'string') content = content + note;
      else content = [...content, { type: 'text', text: note } as TextBlock];
    }
    if (post.stop) (meta as Record<string, unknown>).stopTurn = post.stop.reason ?? 'Stopped by hook';
    // after the offload, so a long result never cuts the instructions
    if (scoped) content = typeof content === 'string' ? `${content}\n\n${scoped}` : [...content, { type: 'text', text: scoped } as TextBlock];

    if (!callReadOnly(tool, input, shell)) {
      engine.audit(this.id, `tool:${tool.name}`, tool.summarize?.(input) ?? oneLine(JSON.stringify(input), 300));
    }

    const result: ToolResultBlock = { type: 'tool_result', toolUseId: use.id, content, isError: output.isError, meta };
    engine.bus.emit({ type: 'tool.completed', sessionId: this.id, toolUseId: use.id, result });
    return result;
  }
}

/**
 * Run a tool that has a time limit (MCP tools): the call stops being waited
 * on at the limit or on a user stop, even when the tool ignores its signal
 * (HARNESS-REVIEW item 9). The tool's own signal fires at the limit too.
 */
export function runBounded(tool: Tool, input: Record<string, unknown>, ctx: ToolContext, ms: number): Promise<ToolOutput> {
  const stop = AbortSignal.any([ctx.signal, AbortSignal.timeout(ms)]);
  return new Promise<ToolOutput>((resolve, reject) => {
    const onStop = () => (ctx.signal.aborted ? reject(new Error('aborted')) : resolve(timeoutOutput(ms)));
    if (stop.aborted) return onStop();
    stop.addEventListener('abort', onStop, { once: true });
    tool.run(input, { ...ctx, signal: stop }).then(resolve, reject).finally(() => stop.removeEventListener('abort', onStop));
  });
}

/** The tool a call names: the exact name, else the one tool whose name matches it without case ("bash"). */
export function resolveTool(toolMap: Map<string, Tool>, name: string): Tool | undefined {
  const exact = toolMap.get(name);
  if (exact) return exact;
  const lower = name.toLowerCase();
  const hits = [...toolMap.values()].filter((t) => t.name.toLowerCase() === lower);
  return hits.length === 1 ? hits[0] : undefined;
}

/**
 * A rewrite keeps the original call's verdict. The rewritten input can make it
 * stricter (any deny, or an ask from an explicit ask rule) but not looser, and
 * a plain "no allow rule matched" for the new input does not count, so
 * Bash(git status) still covers a hook's "rtk git status".
 */
export function rewriteVerdict<T extends { decision: 'allow' | 'ask' | 'deny'; reason: string; rule?: string }>(before: T, after: T): T {
  if (after.decision === 'deny' && before.decision !== 'deny') return { ...after, reason: `${after.reason} (after a hook changed the input)` };
  if (after.decision === 'ask' && after.rule && before.decision === 'allow') return { ...after, reason: `${after.reason} (after a hook changed the input)` };
  return before;
}

/** Joined text of a result's text blocks, or undefined when it has none. */
function textOfBlocks(blocks: ContentBlock[]): string | undefined {
  const texts = blocks.filter((b): b is TextBlock => b.type === 'text').map((b) => b.text);
  return texts.length ? texts.join('\n') : undefined;
}

/**
 * tool_response as Claude Code sends it for its built-in tools, so hooks
 * written for Claude Code find the fields they read (security-guidance reads
 * Bash stdout, karanb192's hooks read Write and Edit file objects). Other
 * tools get the text the model sees.
 */
export function toolResponse(tool: string, input: Record<string, any>, text: string, output: ToolOutput): unknown {
  const meta = (output.meta ?? {}) as Record<string, unknown>;
  const path = (typeof meta.path === 'string' ? meta.path : undefined) ?? input.file_path;
  switch (tool) {
    case 'Bash':
      if (meta.background) return text;
      return { stdout: text, stderr: '', interrupted: /\bCommand was interrupted\.|\btimed out after\b/.test(text), isImage: false, noOutputExpected: false };
    case 'Write':
      return { type: meta.created ? 'create' : 'update', filePath: path, content: input.content, success: !output.isError };
    case 'Edit':
      return { filePath: path, oldString: input.old_string, newString: input.new_string, replaceAll: !!input.replace_all, userModified: false, success: !output.isError };
    case 'MultiEdit':
      return { filePath: path, edits: input.edits, success: !output.isError };
    default:
      return text;
  }
}

/** Text the user typed in a message, ignoring reminders. */
export function userText(m: Message): string {
  return m.content
    .filter((b): b is TextBlock => b.type === 'text' && !isReminder(b))
    .map((b) => b.text)
    .join('\n');
}

export function finalText(msgs: Message[]): string {
  return lastAssistantText(msgs);
}

export type { AgentDef, ImageBlock };

/**
 * The reason a turn failed, for the owner: what went wrong and what to do
 * next. A missing or refused key and an empty account say where to fix it;
 * anything else keeps the provider's own words.
 */
export function turnErrorText(engine: Engine, err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (!(err instanceof ProviderError) || !err.provider) return raw;
  // a member's access and budget on the hub's keys: the message says it all (people/access.ts)
  // a plan's expired sign-in (session/stream.ts) already says where to sign in again
  if (err.kind === 'auth' && (err.code === 'access' || err.code === 'budget' || err.code === 'sign_in' || err.code === 'hardware_key')) return raw;
  const label = engine.providerLabel(err.provider);
  const name = label === err.provider ? label.charAt(0).toUpperCase() + label.slice(1) : label;
  if (err.kind === 'auth') {
    return engine.providers.isConfigured(err.provider)
      ? `${name} did not accept its API key (${raw}). Check the key in Settings, Providers, then retry.`
      : `${name} has no API key on this hub. Add one in Settings, Providers, or switch model, then retry.`;
  }
  if (err.kind === 'quota') return `${name} says the account is out of credit (${raw}). Add credit or switch model, then retry.`;
  return raw;
}

/**
 * Records on the turn's user message whether this model's request carries
 * each prepared attachment: a picture needs vision, a PDF a wire that takes
 * it (providers/common.ts documentsForWire); text always goes. A row says
 * included in the request, never that the model read it, and is rewritten
 * when a failover or a switch changes the model's reach.
 */
function markAttachmentInclusion(engine: Engine, stored: Message[], vision: boolean, pdf: boolean, imageReason = 'this model cannot see pictures'): void {
  const msg = [...stored].reverse().find((m) => m.role === 'user' && Array.isArray(m.meta?.attachments));
  if (!msg) return;
  const rows = msg.meta!.attachments as AttachmentReceipt[];
  const reasonFor = (p: 'image' | 'pdf') => (p === 'image' ? imageReason : 'this model cannot read PDFs');
  let changed = false;
  const next = rows.map((r) => {
    // a picture the API could not decode is a note in the history now (session/bad-image.ts dropImage)
    if (r.state !== 'prepared' || r.reason === IMAGE_UNREADABLE) return r;
    const parts = r.parts ?? ['text'];
    const carried = parts.some((p) => (p === 'image' ? vision : p === 'pdf' ? pdf : true));
    const bad = parts.find((p) => p !== 'text') as 'image' | 'pdf' | undefined;
    const reason = carried ? undefined : reasonFor(bad ?? 'image');
    if (r.included === carried && r.reason === reason) return r;
    changed = true;
    // a carried row drops the reason an earlier request gave
    const { reason: _was, ...row } = r;
    return { ...row, included: carried, ...(reason ? { reason } : {}) };
  });
  if (changed) engine.updateMessage(msg.id, { meta: { ...msg.meta, attachments: next } });
}
