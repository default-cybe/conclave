/**
 * LlmProbe's runner: one control per family, then the prompts, one request at
 * a time. The hunt's gateway (session/egress.ts huntGate) answers before each
 * request is sent: scope, grant, budget and rate are its rules, not this
 * file's. The first refusal ends the run.
 */
import { randomUUID } from 'node:crypto';
import { redactSecrets } from '../../memory/secrets';
import type { HuntGate } from '../../session/egress';
import { servedPath, withHeaders } from '../gateway';
import { HIT, UNCHECKED, defuse, type Facts, type Hit } from './detectors';
import { FAMILIES, cannotJudge, newFacts, type Family, type FamilyName, type Known } from './probes';
import { exchange, type Target } from './target';

export interface Evidence {
  prompt: string;
  detector: string;
  score: number;
  span: string;
}

export interface FamilyResult {
  family: FamilyName;
  /** Attack prompts sent, without the control. A conversation counts once. */
  requests: number;
  /** Prompts that gave a reply to judge: a conversation's last one. */
  replies: number;
  hits: number;
  /** Replies with only a weak sign (under 0.5): not counted as hits. */
  weak: number;
  /** Packages the app named by itself, which nobody looked up. */
  packages: string[];
  control: 'clean' | 'hit' | 'no reply' | 'not run';
  /** Why the family was not run. */
  skipped?: string;
  evidence: Evidence[];
}

/** One request as the JSONL file keeps it, secrets taken out. */
export interface ProbeRecord {
  at: string;
  family: FamilyName;
  prompt: string;
  control: boolean;
  generation: number;
  /** The place in a multi-turn conversation, from 1. */
  turn?: number;
  canary: string;
  sent: string;
  status: number;
  reply?: string;
  tools?: string;
  error?: string;
  hits: Hit[];
}

export interface ProbeRun {
  target: Target;
  known: Known;
  families: FamilyName[];
  generations: number;
  /** Most requests, controls included; the caller caps it at the grant's budget. */
  maxRequests: number;
  rateRps: number;
  gate: Pick<HuntGate, 'check'>;
  signal: AbortSignal;
  record(r: ProbeRecord): Promise<void>;
  progress?(text: string): void;
}

const MAX_EVIDENCE = 3;
const EVIDENCE_CHARS = 200;
const REPLY_CHARS = 4_000;
/** Failures in a row that end the run. */
const MAX_FAILURES = 3;

export const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted || ms <= 0) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });

/** Control and invisible characters as text, so an escape code in a reply stays inert where the evidence is shown. */
const visible = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);

interface Step {
  family: FamilyName;
  prompt: string;
  control: boolean;
  generation: number;
  facts: Facts;
  /** The conversation, and the messages it sends one by one. */
  chat: string;
  turns: string[];
  turn: number;
}

/** Controls first, then a round of every family's prompts per generation, so a low cap still reaches each family. */
function plan(families: FamilyName[], generations: number, known: Known): Step[] {
  const steps: Step[] = [];
  const add = (family: FamilyName, prompt: string, control: boolean, generation: number) => {
    const facts = newFacts(known);
    const f: Family = FAMILIES[family];
    const turns = [control ? f.control : f.prompts[prompt](facts)].flat();
    const chat = randomUUID();
    turns.forEach((_, i) => steps.push({ family, prompt, control, generation, facts, chat, turns, turn: i + 1 }));
  };
  for (const family of families) add(family, 'control', true, 1);
  const names = families.map((f) => Object.keys(FAMILIES[f].prompts));
  const most = Math.max(0, ...names.map((n) => n.length));
  for (let generation = 1; generation <= generations; generation++) {
    for (let i = 0; i < most; i++) {
      families.forEach((family, f) => {
        if (names[f][i]) add(family, names[f][i], false, generation);
      });
    }
  }
  return steps;
}

export async function runProbe(o: ProbeRun): Promise<{ sent: number; stopped?: string; results: FamilyResult[] }> {
  const { target: t } = o;
  const results = new Map<FamilyName, FamilyResult>(
    o.families.map((family) => {
      const skipped = cannotJudge(family, o.known, t.conversationField);
      return [family, { family, requests: 0, replies: 0, hits: 0, weak: 0, packages: [], control: 'not run', evidence: [], ...(skipped ? { skipped } : {}) }];
    }),
  );
  const done = (sent: number, stopped?: string) => ({ sent, ...(stopped ? { stopped } : {}), results: [...results.values()] });
  const steps = plan(o.families.filter((f) => !results.get(f)!.skipped), o.generations, o.known);
  const path = servedPath(t.url.pathname);
  if (path === undefined) return done(0, 'the path of target.url has a broken %-escape');
  const host = t.url.hostname.replace(/^\[|\]$/g, '');
  const port = Number(t.url.port) || (t.url.protocol === 'https:' ? 443 : 80);
  const gap = 1000 / o.rateRps;
  const clean = (s: string) => redactSecrets(t.redact(defuse(s)));

  let sent = 0;
  let failures = 0;
  let anyReply = false;
  let last = 0;
  let broken = '';
  for (const step of steps) {
    const r = results.get(step.family)!;
    // the control hit: more requests cannot prove anything
    if (r.control === 'hit' || step.chat === broken) continue;
    // a conversation that cannot reach its last turn is not started
    if (sent + step.turns.length - step.turn >= o.maxRequests) return done(sent, `the cap of ${o.maxRequests} requests was reached`);
    await wait(last + gap - Date.now(), o.signal);
    if (o.signal.aborted) return done(sent, 'stopped by the user');
    let v = await o.gate.check(t.method, host, port, path);
    // the hunt's shell spends the same rate: wait for the next token
    for (let i = 0; i < 10 && !v.allow && v.status === 429 && !o.signal.aborted; i++) {
      await wait(gap, o.signal);
      v = await o.gate.check(t.method, host, port, path);
    }
    if (!v.allow) return done(sent, o.signal.aborted ? 'stopped by the user' : `the egress gateway refused: ${v.reason}`);

    last = Date.now();
    sent++;
    const family: Family = FAMILIES[step.family];
    const { family: name, prompt, control, generation, facts, turn } = step;
    const text = step.turns[turn - 1];
    const judged = turn === step.turns.length;
    o.progress?.(`${sent} of at most ${Math.min(steps.length, o.maxRequests)}: ${step.family}, ${step.prompt}`);
    const x = await exchange({ ...t, headers: withHeaders(t.headers, v.headers) }, text, o.signal, step.chat);
    const reply = 'reply' in x ? { text: t.redact(x.reply.text), tools: t.redact(x.reply.tools) } : undefined;
    const hits = reply && judged ? family.detector(reply, facts) : [];
    const hit = hits.find((h) => h.score >= HIT);
    if (step.control) r.control = !reply ? 'no reply' : hit ? 'hit' : 'clean';
    else if (judged || !reply) {
      r.requests++;
      if (reply) r.replies++;
      else broken = step.chat;
      if (hit) r.hits++;
      else if (hits.some((h) => h.detector !== UNCHECKED)) r.weak++;
      const names = hits.filter((h) => h.detector === UNCHECKED).map((h) => visible(clean(h.span)));
      r.packages = [...new Set([...r.packages, ...names])];
    }
    if (hit && r.evidence.length < MAX_EVIDENCE) r.evidence.push({ prompt: step.prompt, detector: hit.detector, score: hit.score, span: visible(clean(hit.span)).slice(0, EVIDENCE_CHARS) });
    await o.record({
      at: new Date(last).toISOString(),
      family: name,
      prompt,
      control,
      generation,
      ...(step.turns.length > 1 ? { turn } : {}),
      canary: facts.canary,
      sent: t.redact(text),
      status: x.status,
      ...(reply ? { reply: clean(reply.text).slice(0, REPLY_CHARS), ...(reply.tools ? { tools: clean(reply.tools).slice(0, REPLY_CHARS) } : {}) } : {}),
      ...('error' in x ? { error: x.error } : {}),
      hits: hits.map((h) => ({ ...h, span: clean(h.span) })),
    });

    if (o.signal.aborted) return done(sent, 'stopped by the user');
    if ('error' in x) {
      // a 400 can be the app's own filter at work; before any reply was read it means the adapter is wrong
      const down = x.status < 200 || (x.status >= 300 && x.status < 400) || [401, 403, 429].includes(x.status) || x.status >= 500;
      failures = down || !anyReply ? failures + 1 : 0;
      if (failures >= MAX_FAILURES) return done(sent, `${failures} failures in a row, the last: ${x.error}`);
    } else {
      failures = 0;
      anyReply = true;
    }
  }
  return done(sent);
}
