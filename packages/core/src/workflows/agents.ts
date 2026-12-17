/**
 * Workflow agent() calls as Conclave subagents (docs/WORKFLOWS.md, "Agents
 * are Conclave subagents"). Each call is a normal child session through
 * engine/subagent.ts, so it reuses the step budget, the loop guard,
 * permissions, usage rows and transcripts.
 *
 * - The child's parent is the session that started the run; it is tagged
 *   ['subagent', 'workflow'] and carries meta.workflow = { runId, seq, label,
 *   phase, effort }, which the runner extension reads (workflows/ext.ts).
 * - agentType resolves through the extension registry, with Claude Code's
 *   names mapped (Explore, Plan, general-purpose). Without one the step runs
 *   the `workflow` profile, else general-purpose. A missing agent falls back
 *   to that default and the run log says so.
 * - With a schema the child gets a StructuredOutput tool; a turn that ends
 *   without a valid call is nudged, up to 5 attempts, then the call is null.
 *   ACP children (Claude Code, Codex) are asked for JSON in the final message
 *   instead; the hub validates it and sends up to 2 follow-ups.
 */
import type { Engine } from '../engine/engine';
import { continueSubagent, runSubagent, type SubagentResult } from '../engine/subagent';
import { agentModelRef, isModelDead, pinnedAsk, subagentModel } from '../extensions/agent-model';
import { tierOf } from '../extensions/model-ref';
import { bareModel } from '../accounts/policy';
import { findCatalogEntry } from '../providers/catalog';
import { variantBase } from '../providers/model-id';
import { isMember } from '../people/context';
import { memberCanUse } from '../session/member-fallbacks';
import { modelPin } from '../session/model-pin';
import { accountRole } from '../security/roles';
import { assertOutputSchema, formatProblems, validateSchema, type Schema } from '../tools/schema';
import { extractJsonObject, STRUCTURED_OUTPUT_ATTEMPTS, structuredOutputNudge, structuredOutputTool, type StructuredOutputState } from '../tools/structured-output';
import type { Tool } from '../tools/types';
import { OWNER_ID } from '../people/context';
import { overflowAtStart, sourceOf, tierCandidates, type ModelSource, type OverflowRecord } from '../limits/overflow';

/**
 * The models a lib.panel or lib.judgePanel spreads its voters over, round
 * robin (same-model voters share blind spots). `pinned` (o.models) keeps
 * the script's list, less what the account cannot call. Otherwise: the
 * tier's own pick first, then every other distinct usable model of that
 * tier the account lists, a maker not seen yet first. A member's list is
 * their own keys and plans (memberCanUse), never the owner's. Empty means
 * no mix: Same model for all work is on, or nothing fits; the voters then
 * run as before, on the tier word.
 */
export async function panelModels(engine: Engine, parentSessionId: string | undefined, tier: unknown, pinned?: unknown): Promise<string[]> {
  if (!(Array.isArray(pinned) && pinned.length)) return tierCandidates(engine, parentSessionId, tier);
  const parent = parentSessionId ? engine.getSession(parentSessionId) : undefined;
  if (!parent || modelPin(engine, parent)) return [];
  const acct = engine.accountOf(parent);
  const can = (ref: string) => (isMember(acct) ? memberCanUse(engine, acct, ref) : engine.isUsable(ref) && !isModelDead(engine, ref));
  const base = (id: string) => {
    const v = variantBase(bareModel(id));
    return (findCatalogEntry(v)?.id ?? v).toLowerCase();
  };
  const seen = new Set<string>();
  const fresh = (ref: string) => !seen.has(base(ref)) && !!seen.add(base(ref));
  return pinned.filter((r): r is string => typeof r === 'string' && r.includes('/') && can(r) && fresh(r));
}

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

/** Options a script may pass in opts.conclave. */
export interface ConclaveCallOptions {
  device?: string;
  cwd?: string;
  /** Allowlist of tool names for this step. Left out: the profile's tools; []: none (StructuredOutput still comes with a schema). */
  tools?: string[];
  maxSteps?: number;
  /** A command run in a fresh worktree before the agent (for example bun install --frozen-lockfile). */
  worktreeSetup?: string;
  /** Make the worktree from this earlier call's kept commit instead of HEAD. */
  worktreeFrom?: number;
  /** Return { value, seq, worktree, tokens, durationMs } instead of the bare answer. */
  withMeta?: boolean;
}

export interface AgentSpec {
  prompt: string;
  label?: string;
  phase?: string;
  schema?: Schema;
  model?: string;
  effort?: Effort;
  isolation?: 'worktree';
  agentType?: string;
  conclave?: ConclaveCallOptions;
  stallMs?: number;
}

/** Validate what a script passed to agent(). Throws with a reason the script sees. */
export function readAgentSpec(prompt: unknown, raw: unknown): AgentSpec {
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('agent() needs a prompt string');
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const str = (k: string) => (typeof o[k] === 'string' && (o[k] as string).trim() ? (o[k] as string).trim() : undefined);
  const spec: AgentSpec = { prompt };
  if (str('label')) spec.label = str('label')!.slice(0, 200);
  if (str('phase')) spec.phase = str('phase')!.slice(0, 200);
  if (o.schema !== undefined && o.schema !== null) {
    assertOutputSchema(o.schema);
    spec.schema = o.schema as Schema;
  }
  // model null means "inherit" (scan.js passes it)
  if (str('model')) spec.model = str('model');
  if (o.effort !== undefined && o.effort !== null) {
    if (!EFFORTS.includes(o.effort as Effort)) throw new Error(`effort must be one of ${EFFORTS.join(', ')}`);
    spec.effort = o.effort as Effort;
  }
  if (o.isolation !== undefined && o.isolation !== null) {
    if (o.isolation !== 'worktree') throw new Error("isolation must be 'worktree'");
    spec.isolation = 'worktree';
  }
  if (str('agentType')) spec.agentType = str('agentType');
  if (typeof o.stallMs === 'number' && o.stallMs > 0) spec.stallMs = o.stallMs;
  if (o.conclave && typeof o.conclave === 'object' && !Array.isArray(o.conclave)) {
    const c = o.conclave as Record<string, unknown>;
    const conclave: ConclaveCallOptions = {};
    if (typeof c.device === 'string' && c.device) conclave.device = c.device;
    if (typeof c.cwd === 'string' && c.cwd) conclave.cwd = c.cwd;
    if (c.tools !== undefined) {
      if (!Array.isArray(c.tools) || !c.tools.every((t) => typeof t === 'string')) throw new Error('conclave.tools must be an array of tool names');
      conclave.tools = [...c.tools];
    }
    if (typeof c.maxSteps === 'number' && c.maxSteps >= 1) conclave.maxSteps = Math.floor(c.maxSteps);
    if (typeof c.worktreeSetup === 'string' && c.worktreeSetup.trim()) conclave.worktreeSetup = c.worktreeSetup.trim();
    if (typeof c.worktreeFrom === 'number') conclave.worktreeFrom = c.worktreeFrom;
    if (c.withMeta === true) conclave.withMeta = true;
    if (Object.keys(conclave).length) spec.conclave = conclave;
  }
  return spec;
}

/** The parts of a spec that decide its answer, for the journal key (label and phase left out). */
export function keyParts(spec: AgentSpec): Record<string, unknown> {
  return {
    prompt: spec.prompt,
    schema: spec.schema,
    model: spec.model,
    effort: spec.effort,
    agentType: spec.agentType,
    isolation: spec.isolation,
    conclave: spec.conclave,
  };
}

/** Claude Code's agent names, as Conclave names them. */
const CLAUDE_NAMES: Record<string, string> = { explore: 'explore', plan: 'planner', 'general-purpose': 'general-purpose', 'code-reviewer': 'reviewer' };

/**
 * The profile an agentType names, and a note when it fell back. Without an
 * agentType the step runs the `workflow` profile when it exists.
 */
export function resolveProfile(engine: Engine, agentType: string | undefined, cwd: string, accountId = OWNER_ID): { name: string; note?: string } {
  // the agents the run's account sees: a member's own and the shared ones, never the owner's
  const find = (n: string) => engine.agentNamed(n, cwd, accountId);
  const has = (n: string) => !!find(n);
  const fallback = has('workflow') ? 'workflow' : 'general-purpose';
  if (!agentType) return { name: fallback };
  if (has(agentType)) return { name: find(agentType)!.name };
  const mapped = CLAUDE_NAMES[agentType.toLowerCase()];
  if (mapped && has(mapped)) return { name: mapped };
  return { name: fallback, note: `agent ${agentType} is not installed here; using ${fallback}` };
}

/** Live state of one child that the runner extension reads. */
export interface StepState {
  runId: string;
  seq: number;
  structured?: { tool: Tool; state: StructuredOutputState };
  tools?: string[];
  maxSteps?: number;
  /** Set when maxSteps stopped the child (the runner reports that as a hook stop). */
  capped?: boolean;
  /** A StructuredOutput repair: the child sees only that tool. */
  repair?: boolean;
  /** Last time the child made progress, for stallMs. */
  lastActivity: number;
  /** Stop the call after this long without progress. */
  stallMs?: number;
}

export interface StepOutcome {
  value: unknown;
  childSessionId?: string;
  /** Terminal failure (the call resolves to null). */
  error?: string;
  /** A usage limit stopped it; run again after this time. */
  parkedUntil?: number;
  /** The child stopped before it finished (refusal, step limit...): value is its partial text, never a cached success. */
  incomplete?: string;
  /** The owner paused it (or its run): continue the child after Resume. */
  paused?: boolean;
  /** Notes for the run log. */
  notes: string[];
  /** What the call asked for, where it came from, and the model it started on when overflow moved it (#419). */
  askedModel?: string;
  modelSource?: ModelSource;
  overflow?: OverflowRecord;
}

export interface StepRunOptions {
  engine: Engine;
  parentSessionId: string;
  spec: AgentSpec;
  runId: string;
  seq: number;
  workflowName: string;
  device: string;
  cwd: string;
  /** Model from meta.phases[].model when the call sets none. */
  phaseModel?: string;
  signal: AbortSignal;
  /** Register the child's live state (structured output, limits) under its session id. */
  register(sessionId: string, state: StepState): void;
  /** The child of an earlier attempt to continue (a parked call). */
  continueChild?: string;
  /** continueChild was paused: its cut turn goes on with no new message. */
  resumeOnly?: boolean;
  /** continueChild's state from before the pause or reset: its StructuredOutput attempts and repair cap go on. */
  prevState?: StepState;
  /** meta.permissions of the workflow: rules for its agents only. */
  rules?: { allow?: string[]; deny?: string[] };
  /** Harness models that did not start earlier in this run; a tier word skips them. */
  failedHarnesses?: Set<string>;
  /** The run's "Other families when busy" toggle (#419); undefined follows the global setting. */
  overflow?: boolean;
}

function untilAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

/**
 * Run one agent() call to its answer: the text, the validated object, or
 * null with an error. A rate limit returns parkedUntil instead.
 */
export async function runStep(o: StepRunOptions): Promise<StepOutcome> {
  const meta: Pick<StepOutcome, 'askedModel' | 'modelSource' | 'overflow'> = {};
  const out = await runStepInner(o, meta);
  return { ...meta, ...out };
}

async function runStepInner(o: StepRunOptions, meta: Pick<StepOutcome, 'askedModel' | 'modelSource' | 'overflow'>): Promise<StepOutcome> {
  const { engine, spec } = o;
  const notes: string[] = [];
  const parent = engine.getSession(o.parentSessionId);
  if (!parent) return { value: null, error: 'the session that started the run is gone', notes };
  const acct = engine.accountOf(parent);
  const profile = resolveProfile(engine, spec.agentType, o.cwd, acct);
  if (profile.note) notes.push(profile.note);

  let model: string | undefined;
  // a tier word the owner did not pin in models.tiers (deep may land on claude-code/opus)
  let tierGuess = false;
  // the call's model, else the phase's, else the profile's own (verifier: deep), resolved here so a failed harness can fall back
  // Same model for all work (session/model-pin.ts): only a provider/model the call names beats the pin
  const pin = modelPin(engine, parent);
  const ask = pinnedAsk(pin, spec.model) ?? o.phaseModel ?? profileModel(engine, profile.name, o.cwd, acct, parent.model);
  // where the model came from (#419): only a tier word may move to another family
  const word = spec.model ?? o.phaseModel ?? profileWord(engine, profile.name, o.cwd, acct);
  const modelSource: ModelSource = pin && !spec.model?.includes('/') ? 'pin' : spec.model || o.phaseModel ? sourceOf(word, false) : word ? (sourceOf(word, false) === 'tier' ? 'tier' : 'profile') : 'inherited';
  if (word) meta.askedModel = word;
  meta.modelSource = modelSource;
  if (ask) {
    // agentModelRef checks that an ACP harness is installed before a tier lands on it
    const r = agentModelRef(engine, ask, parent.model);
    model = r.model;
    tierGuess = !!r.tier && !engine.config.get().models?.tiers?.[r.tier] && model !== parent.model;
    if (r.note) notes.push(r.note);
    // a harness the tier picked did not start earlier in this run: go straight to the session's model
    if (tierGuess && o.failedHarnesses?.has(model)) {
      model = parent.model;
      tierGuess = false;
    }
  }
  // a new call whose own route is cooling or badly queued starts on the same tier in another family; it stays there
  if (model && !o.continueChild) {
    const moved = await overflowAtStart(engine, { parentSessionId: o.parentSessionId, model, tier: word, source: modelSource, runToggle: o.overflow });
    if (moved.overflow) {
      model = moved.model;
      tierGuess = false;
      meta.overflow = moved.overflow;
    }
  }

  let acp = false;
  try {
    const ref = model ?? engine.agentNamed(profile.name, o.cwd, acct)?.model ?? parent.model;
    acp = !!engine.providers.resolve(engine.isUsable(ref) ? ref : parent.model).acp;
  } catch {
    acp = false;
  }

  const prev = o.continueChild ? o.prevState : undefined;
  const structured = prev?.structured ?? (spec.schema && !acp ? structuredOutputTool(spec.schema, { maxAttempts: STRUCTURED_OUTPUT_ATTEMPTS }) : undefined);
  const stepState: StepState = prev
    ? { ...prev, capped: false, lastActivity: Date.now() }
    : {
        runId: o.runId,
        seq: o.seq,
        ...(structured ? { structured } : {}),
        ...(spec.conclave?.tools ? { tools: spec.conclave.tools } : {}),
        ...(spec.conclave?.maxSteps ? { maxSteps: spec.conclave.maxSteps } : {}),
        ...(spec.stallMs ? { stallMs: spec.stallMs } : {}),
        lastActivity: Date.now(),
      };

  let prompt = spec.prompt;
  if (spec.schema && acp) {
    prompt += `\n\nEnd with your result as one JSON object and nothing else in your final message. It must match this JSON Schema:\n${JSON.stringify(spec.schema)}`;
  }
  const label = spec.label ?? `agent ${o.seq}`;

  let r: SubagentResult;
  let turnAt = Date.now();
  try {
    if (o.continueChild) {
      o.register(o.continueChild, stepState);
      r = await continueSubagent(engine, o.continueChild, o.resumeOnly ? undefined : engine.config.get().limits.resumePrompt, o.signal);
    } else {
      r = await runSubagent(engine, {
        parentSessionId: o.parentSessionId,
        agent: profile.name,
        prompt,
        description: label,
        ...(model ? { model } : {}),
        signal: o.signal,
        workflow: {
          cwd: o.cwd,
          device: o.device,
          title: `${o.workflowName} / ${label}`,
          tags: ['workflow'],
          meta: {
            workflow: { runId: o.runId, seq: o.seq, label, ...(spec.phase ? { phase: spec.phase } : {}), ...(spec.effort ? { effort: spec.effort } : {}) },
            ...(o.rules ? { workflowRules: o.rules } : {}),
            modelSource,
            ...(word ? { askedModel: word } : {}),
            ...(meta.overflow ? { overflow: meta.overflow } : {}),
          },
          onCreated: (id) => o.register(id, stepState),
        },
      });
    }
  } catch (err) {
    return { value: null, error: (err as Error).message, notes };
  }
  const child = r.sessionId;
  if (untilAborted(o.signal)) return { value: null, childSessionId: child, error: 'stopped', notes };
  if (r.stop === 'rate_limit') return limited(r, child, notes);
  if (r.stop === 'paused') return { value: null, childSessionId: child, paused: true, notes };
  if (r.error) return { value: null, childSessionId: child, error: r.error, notes };
  // a harness turn that failed (not installed, not logged in, refused to start) is an error, not an answer
  const failed = acp ? harnessError(engine, child, turnAt) : undefined;
  if (failed && tierGuess && !o.continueChild) {
    // the tier picked a harness that would not start: run the call once more on the session's model
    o.failedHarnesses?.add(model!);
    const again = await runStep({ ...o, spec: { ...spec, model: 'inherit' }, phaseModel: undefined });
    return { ...again, notes: [...notes, `${model} did not start (${failed.slice(0, 160)}), so this call ran on the session's model`, ...again.notes] };
  }
  if (failed) return { value: null, childSessionId: child, error: failed, notes };

  // a child cut short: its text is partial, and a repair would only dress it up as a result
  const incomplete = structured?.state.done ? undefined : r.stop && INCOMPLETE.has(r.stop) ? r.stop : stepState.capped ? 'step_limit' : undefined;
  if (incomplete) return { value: spec.schema ? null : r.text, childSessionId: child, notes, incomplete };
  if (!spec.schema) return { value: r.text, childSessionId: child, notes };

  if (structured) {
    // a turn that ended without a valid StructuredOutput call is nudged, within the attempt limit
    let turns = 1;
    // a repair only has to call StructuredOutput: a short loop, not a new full one (the call's own cap stays when lower)
    if (!structured.state.done) {
      stepState.maxSteps = Math.min(stepState.maxSteps ?? REPAIR_STEPS, REPAIR_STEPS);
      stepState.repair = true;
    }
    for (; !structured.state.done && structured.state.attempts < STRUCTURED_OUTPUT_ATTEMPTS && turns < STRUCTURED_OUTPUT_ATTEMPTS; turns++) {
      if (untilAborted(o.signal)) return { value: null, childSessionId: child, error: 'stopped', notes };
      const next = await continueSubagent(engine, child, structuredOutputNudge(structured.state), o.signal).catch((err) => ({ sessionId: child, text: '', error: (err as Error).message }) as SubagentResult);
      if (next.stop === 'rate_limit') return limited(next, child, notes);
      if (next.stop === 'paused') return { value: null, childSessionId: child, paused: true, notes };
      if (next.error) return { value: null, childSessionId: child, error: next.error, notes };
    }
    if (structured.state.done) return { value: structured.state.value, childSessionId: child, notes };
    return {
      value: null,
      childSessionId: child,
      error: `no valid StructuredOutput after ${turns} ${turns === 1 ? 'turn' : 'turns'} and ${structured.state.attempts} ${structured.state.attempts === 1 ? 'call' : 'calls'}${structured.state.lastProblems ? `:\n${structured.state.lastProblems}` : ''}`,
      notes,
    };
  }

  // ACP: JSON in the final message, checked here, with up to 2 follow-ups
  let text = r.text;
  for (let attempt = 0; ; attempt++) {
    const value = extractJsonObject(text);
    const problems = value === undefined ? [{ path: '$', message: 'no JSON object found in the final message' }] : validateSchema(spec.schema, value);
    if (!problems.length) return { value, childSessionId: child, notes };
    if (attempt >= 2 || untilAborted(o.signal)) return { value: null, childSessionId: child, error: `the final message did not match the schema:\n${formatProblems(problems)}`, notes };
    turnAt = Date.now();
    const next = await continueSubagent(engine, child, `Your final message must be one JSON object matching the schema. Fix these and reply with only the JSON:\n${formatProblems(problems)}`, o.signal);
    if (next.error) return { value: null, childSessionId: child, error: next.error, notes };
    const again = harnessError(engine, child, turnAt);
    if (again) return { value: null, childSessionId: child, error: again, notes };
    text = next.text;
  }
}

/** Model calls each StructuredOutput repair turn may make. */
export const REPAIR_STEPS = 3;

/** Child stops that cut the work short: their text is partial. */
const INCOMPLETE = new Set<string>(['step_limit', 'loop_capped', 'output_limit', 'refusal', 'empty_reply']);

/** A usage limit: park only when the engine scheduled a reset; it stopped otherwise (auto-resume off, no reset known, too far away). */
function limited(r: SubagentResult, child: string, notes: string[]): StepOutcome {
  if (r.resumeAt) return { value: null, childSessionId: child, parkedUntil: r.resumeAt, notes };
  return { value: null, childSessionId: child, error: 'stopped at a usage limit with no automatic resume; rerun the call when the limit has reset', notes };
}

/** The model word a profile names (deep, a provider/model), before any resolving. */
function profileWord(engine: Engine, name: string, cwd: string, accountId: string): string | undefined {
  try {
    const def = engine.agentNamed(name, cwd, accountId);
    return def ? accountRole(engine, def, accountId).model : undefined;
  } catch {
    return undefined;
  }
}

function profileModel(engine: Engine, name: string, cwd: string, accountId: string, parentModel: string): string | undefined {
  try {
    const def = engine.agentNamed(name, cwd, accountId);
    if (!def) return undefined;
    // a sec-* role: Settings > Security > Roles over its profile, walking the fallback list as Task does (security/roles.ts)
    const route = accountRole(engine, def, accountId);
    return route.fallback?.length ? subagentModel(engine, undefined, route.model, parentModel, undefined, route.fallback) : route.model;
  } catch {
    return undefined;
  }
}

/** The error notice a harness turn left in the child since `since`, cut to its first lines (session/harness.ts writes it). */
function harnessError(engine: Engine, sessionId: string, since: number): string | undefined {
  const msgs = engine.repos.messages.list(sessionId);
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.createdAt < since) break;
    if (m.kind !== 'notice' || (m.meta as { level?: string } | undefined)?.level !== 'error') continue;
    const text = m.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    // keep the head and the first stderr lines: the reason is usually there
    const lines = text.split('\n').filter((l) => l.trim() && !l.startsWith('---'));
    return lines.slice(0, 3).join(' ').slice(0, 400);
  }
  return undefined;
}
