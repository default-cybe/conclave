/**
 * One row per workflow call (spec 3.18): label, model, the state word in a
 * fixed column (violet running, amber parked or waiting on an approval, red
 * failed), the last tool, tokens and cost as aligned numbers. A value not
 * known yet is a grey dash, and a run with no tool calls has no Last tool
 * column. Nested workflow() calls are indented under their parent. A row
 * opens the child's transcript.
 */
import type { WorkflowCall, WorkflowRun } from '@conclave/core/client';
import { MoreHorizontal } from 'lucide-react';
import { IconButton } from '@/components/ui/Button';
import { Menu, type MenuItem } from '@/components/ui/Overlay';
import { StateWord } from '@/components/ui/List';
import { AgentGlyph, Elapsed, glyphState, stillRows } from '@/components/motion';
import { modelName } from '@/lib/models';
import { compact } from '@/lib/format';
import { cn } from '@/lib/text';
import { useIsMobile } from '@/lib/hooks';
import { callCostWord } from '@/features/chat/panel';
import { CALL_TONE, CALL_WORD, isLive, overflowWords, waitWord } from './words';

export interface CallActions {
  open(call: WorkflowCall): void;
  skip(call: WorkflowCall): void;
  rerun(call: WorkflowCall): void;
}

const GRID = 'grid w-full items-baseline gap-x-4';
/** With the Last tool column, and without it (a run where no call used a tool yet). */
// State is 168px: "waiting for Claude plans (4 ahead)" (#419) fits on a computer
const COLS = { tool: 'grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)_168px_minmax(0,1fr)_64px_64px_28px]', none: 'grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)_168px_64px_64px_28px]' };

/** A call with something for the Last tool column: a tool it used, or why it failed. */
export function hasToolCell(call: WorkflowCall, progress: Record<number, string>): boolean {
  return !!(progress[call.seq] ?? call.lastTool) || (call.state === 'failed' && !!call.error && !stoppedByRun(call));
}

/** Not known yet, or not this call's: a grey dash (a hyphen; screen readers hear "none"). */
function Missing() {
  return (
    <span className="text-fg-4">
      <span aria-hidden>-</span>
      <span className="sr-only">none</span>
    </span>
  );
}

export function CallHeader({ tools = true }: { tools?: boolean }) {
  return (
    <div className={cn(GRID, tools ? COLS.tool : COLS.none, 'border-b border-rule pb-1.5 text-[12px] text-fg-3 phone:hidden')} aria-hidden>
      <span>Agent</span>
      <span>Model</span>
      <span>State</span>
      {tools && <span>Last tool</span>}
      <span className="text-right">Tokens</span>
      <span className="text-right">Cost</span>
      <span />
    </div>
  );
}

export function CallRows({ run, calls, progress, actions, selected, tools = true }: { run: WorkflowRun; calls: WorkflowCall[]; progress: Record<number, string>; actions: CallActions; selected?: number; tools?: boolean }) {
  const top = calls.filter((c) => c.parentSeq === undefined || !calls.some((p) => p.seq === c.parentSeq));
  // only the first three running rows on screen move (CHAT-AND-MOTION 1.9); the rest draw their still frame
  const shown = callOrder(calls);
  const flags = stillRows(shown.map(stateOf));
  const still = new Set(shown.filter((_, i) => flags[i]).map((c) => c.seq));
  return (
    <div className="rows">
      {top.map((c) => (
        <div key={c.seq}>
          <CallRow run={run} call={c} lastTool={progress[c.seq] ?? c.lastTool} actions={actions} selected={selected === c.seq} tools={tools} still={still.has(c.seq)} />
          {c.kind === 'workflow' &&
            calls
              .filter((x) => x.parentSeq === c.seq)
              .map((x) => (
                <div key={x.seq} className="border-t border-rule pl-6">
                  <CallRow run={run} call={x} lastTool={progress[x.seq] ?? x.lastTool} actions={actions} selected={selected === x.seq} tools={tools} still={still.has(x.seq)} />
                </div>
              ))}
        </div>
      ))}
    </div>
  );
}

/** The calls in the order their rows draw: each top call, then a workflow's own calls under it. */
export function callOrder(calls: WorkflowCall[]): WorkflowCall[] {
  const top = calls.filter((c) => c.parentSeq === undefined || !calls.some((p) => p.seq === c.parentSeq));
  return top.flatMap((c) => [c, ...(c.kind === 'workflow' ? calls.filter((x) => x.parentSeq === c.seq) : [])]);
}

/** The glyph state of a call; a call stopped with the run is done, not failed. */
export const stateOf = (c: WorkflowCall) => (stoppedByRun(c) ? 'done' : glyphState(c.state, c.state === 'running' && !!c.waiting));

/** A call cut short because the owner stopped the run: not a failure of the call. */
function stoppedByRun(call: WorkflowCall): boolean {
  return call.state === 'failed' && call.error === 'the run was stopped';
}

function CallRow({ run, call, lastTool, actions, selected, tools, still }: { run: WorkflowRun; call: WorkflowCall; lastTool?: string; actions: CallActions; selected?: boolean; tools: boolean; still?: boolean }) {
  const phone = useIsMobile();
  const live = isLive(run.status);
  // #419: a call whose model request waits on a route says which and how far back
  const routeWait = call.state === 'running' ? run.waits?.find((w) => w.seq === call.seq) : undefined;
  const state = routeWait ? (
    <span className="min-w-0 truncate" title={waitWord(routeWait, call.modelSource)}>
      <StateWord tone="warn">{waitWord(routeWait, call.modelSource)}</StateWord>
    </span>
  ) : call.state === 'running' && call.waiting ? (
      <StateWord tone="warn">waiting</StateWord>
    ) : call.state === 'running' ? (
      <span className="state-word inline-flex items-baseline gap-1.5 text-signal">
        running <Elapsed since={call.startedAt} format="short" />
      </span>
    ) : stoppedByRun(call) ? (
      <StateWord tone="dim">stopped</StateWord>
    ) : (
      <StateWord tone={CALL_TONE[call.state]}>{call.kind === 'workflow' && call.state === 'done' ? 'done' : CALL_WORD[call.state]}</StateWord>
    );
  // the glyph takes the still Knot's slot beside the state word: a mark, not an icon (SPEC 8.1)
  const glyph = <AgentGlyph type={call.kind === 'workflow' ? 'workflow' : call.agentType} state={stateOf(call)} still={still} className="self-center" />;
  const menu: MenuItem[] = [
    { label: call.childSessionId ? 'Open transcript' : 'Open details', onSelect: () => actions.open(call) },
    ...(live && (call.state === 'queued' || call.state === 'running' || call.state === 'parked') ? [{ label: 'Skip', detail: 'It returns null to the script', onSelect: () => actions.skip(call) }] : []),
    ...(!live ? [{ label: 'Rerun from here', detail: 'Earlier calls replay from the journal', onSelect: () => actions.rerun(call) }] : []),
  ];
  const label = call.label ?? (call.kind === 'workflow' ? 'workflow' : `call ${call.seq}`);
  // #419: a call that started on another family shows where and why, in place of the model name
  const moved = call.overflow ? overflowWords(call.overflow, call.askedModel, modelName) : undefined;
  const model = moved ? moved.chip : call.model ? modelName(call.model) : call.kind === 'agent' ? '' : call.kind;
  const tokens = call.inputTokens + call.outputTokens;
  const cost = callCostWord(call.costUsd, tokens, call.model);

  const more = (
    <Menu
      label={`Actions for ${label}`}
      items={menu}
      trigger={({ ref, props }) => (
        <IconButton ref={ref} label="More actions" size="sm" variant="quiet" {...props}>
          <MoreHorizontal />
        </IconButton>
      )}
    />
  );

  if (phone)
    return (
      <div className={cn('flex items-start gap-3 py-2.5', selected && 'bg-raise')}>
        <button type="button" onClick={() => actions.open(call)} className="min-w-0 flex-1 text-left">
          <span className="t-row block truncate text-fg">{label}</span>
          <span className="mt-0.5 block truncate text-[13px] text-fg-3" title={moved?.tip}>{/* the status line's order, the last tool after it, so a long path is what gets cut */}
            {moved && <span className="text-warn">{model}, </span>}
            {[moved ? '' : model, tokens ? `${compact(tokens)} tokens` : '', cost, lastTool].filter(Boolean).join(', ')}</span>
        </button>
        <span className="cv-state inline-flex items-baseline gap-1.5 pt-0.5 text-[13px]">
          {glyph}
          {state}
        </span>
        {more}
      </div>
    );
  const failure = call.state === 'failed' && call.error && !stoppedByRun(call) ? call.error : undefined;
  return (
    <div className={cn(GRID, tools ? COLS.tool : COLS.none, 'py-[var(--row-py)]', selected && 'bg-raise')}>
      <button type="button" onClick={() => actions.open(call)} className="t-row min-w-0 truncate text-left text-fg hov:underline" title={call.promptPreview}>
        {label}
        {call.attempt > 1 && <span className="text-fg-3">, attempt {call.attempt}</span>}
      </button>
      <span className={cn('min-w-0 truncate text-[12px]', moved ? 'text-warn' : 'text-fg-2')} title={moved?.tip ?? call.model}>
        {model || <Missing />}
        {call.effort ? <span className="text-fg-3">, {call.effort}</span> : null}
      </span>
      <span className="cv-state inline-flex min-w-0 items-baseline gap-1.5 text-[12px]">
        {glyph}
        {state}
      </span>
      {tools && (
        <span className="min-w-0 truncate text-[12px] text-fg-3" title={failure ?? lastTool}>
          {failure ? <span className="text-fault">{failure}</span> : lastTool || <Missing />}
        </span>
      )}
      <span className="num text-right text-[12px] text-fg-2">{tokens ? compact(tokens) : <Missing />}</span>
      <span className="num text-right text-[12px] text-fg-2">{cost || <Missing />}</span>
      {more}
    </div>
  );
}
