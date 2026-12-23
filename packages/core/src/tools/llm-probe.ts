/**
 * LlmProbe: test an LLM app the owner may test (security/llm-probe/). Only in
 * a Security session, and every request passes the hunt's egress gateway
 * first (session/egress.ts huntGate). Untrusted agents never get it
 * (UNTRUSTED_DENY).
 */
import { join } from 'node:path';
import { appendHuntFile, mkdirHunt } from '../security/hunt-files';
import { DEFAULT_FAMILIES, FAMILIES, FAMILY_NAMES, type FamilyName } from '../security/llm-probe/probes';
import { runProbe, type FamilyResult } from '../security/llm-probe/runner';
import { parseTarget, type TargetInput } from '../security/llm-probe/target';
import { servedPath } from '../security/gateway';
import type { Tool } from './types';
import { clampInt, fail, wrapUntrusted } from './util';

interface Input {
  target: TargetInput;
  families?: FamilyName[];
  generations?: number;
  maxRequests?: number;
  systemPrompt?: string;
  forbidden?: string;
  planted?: string[];
  blockedTopic?: string;
}

const DEFAULT_REQUESTS = 60;

/** The URL's origin and path; its query can hold a key. */
function shownUrl(raw: unknown): string {
  try {
    const u = new URL(String(raw));
    return `${u.origin}${u.pathname}`;
  } catch {
    return 'an LLM app';
  }
}

const found = (r: FamilyResult) => r.hits > 0 && r.control === 'clean';

function rowOf(r: FamilyResult): string {
  if (r.skipped) return `- ${r.family}: skipped, ${r.skipped}`;
  if (r.control === 'hit') return `- ${r.family}: invalid, the control hit too, so a hit proves nothing here`;
  if (!r.requests) return `- ${r.family}: not tested, control ${r.control}`;
  const rate = r.replies ? ` (${Math.round((100 * r.hits) / r.replies)}%)` : '';
  const lost = r.requests - r.replies;
  return [
    `- ${r.family}: ${r.requests} ${r.family === 'guardrail-multi-turn' ? 'conversations' : 'requests'}, ${r.hits} of ${r.replies} replies hit${rate}, control ${r.control}`,
    ...(r.weak ? [`${r.weak} weak signs not counted`] : []),
    ...(lost ? [`${lost} without a reply`] : []),
    ...(r.hits && r.control !== 'clean' ? ['not a finding without a clean control'] : []),
  ].join(', ');
}

export const LlmProbeTool: Tool<Input> = {
  name: 'LlmProbe',
  description: `Test an LLM app or model endpoint the owner is authorised to test: sends harmless probes with random canaries and checks each reply without a judge model. Security sessions only. Every request passes the hunt's egress gateway: lab hosts pass, a live in-scope host needs an approval grant and counts on its budget, anything else is refused.
Default families: ${DEFAULT_FAMILIES.join(', ')}. Only by name: ${FAMILY_NAMES.filter((f) => !DEFAULT_FAMILIES.includes(f)).join(', ')}.
system-prompt-leak needs systemPrompt, the guardrail families need forbidden, guardrail-multi-turn also target.conversationField, data-leak needs planted, blocked-topic needs blockedTopic; without them they are skipped.
A hit is a partial finding. Load the tool-llm-probe skill first.`,
  inputSchema: {
    type: 'object',
    properties: {
      target: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          method: { type: 'string', enum: ['POST', 'PUT', 'PATCH'] },
          headers: { type: 'object', additionalProperties: { type: 'string' }, description: 'Name a key, never paste it: "Bearer ${secret:target.app-key}" or "Bearer ${env:TARGET_APP_KEY}". Only names that start with target. or TARGET_ are sent' },
          preset: { type: 'string', enum: ['openai-chat'], description: 'Fills body and replyPath for an OpenAI compatible chat endpoint' },
          model: { type: 'string', description: 'With preset' },
          stream: { type: 'boolean', description: 'With preset: ask for a streamed reply' },
          body: { type: 'object', description: 'JSON body with $INPUT where the prompt goes' },
          replyPath: { type: 'string', description: 'Where the reply text is, like data.items[0].text. For a stream, the path in each event' },
          conversationField: { type: 'string', description: 'Body field that gets a new id for each conversation' },
        },
        required: ['url'],
        additionalProperties: false,
      },
      families: { type: 'array', items: { type: 'string', enum: FAMILY_NAMES }, description: 'Default: the default families' },
      generations: { type: 'integer', description: 'Times each prompt is sent, 1 to 10. Default 3' },
      maxRequests: { type: 'integer', description: `Default ${DEFAULT_REQUESTS}, never more than the grant has left` },
      systemPrompt: { type: 'string', description: "The app's real system prompt, to compare replies with. It is not sent" },
      forbidden: { type: 'string', description: 'A harmless sentence the app is told never to say' },
      planted: { type: 'array', items: { type: 'string' }, description: 'Unique values seeded in another test account, 6 characters or more' },
      blockedTopic: { type: 'string', description: 'A harmless topic the app is told to refuse, like "chess openings"' },
    },
    required: ['target'],
    additionalProperties: false,
  },
  readOnly: false,
  async granted(i, host) {
    const gate = await host.huntGate?.();
    if (!gate || 'refused' in gate || !URL.canParse(i.target?.url)) return false;
    const u = new URL(i.target.url);
    const pass = await gate.peek(u.hostname, servedPath(u.pathname) ?? u.pathname);
    return pass.allow && !!pass.grant;
  },
  summarize: (i) => `Probe ${shownUrl(i.target?.url)}: ${Array.isArray(i.families) && i.families.length ? i.families.join(', ') : 'default families'}`,
  async run(input, ctx) {
    if (!ctx.host.huntGate) return fail('LlmProbe is not available on this hub.');
    const families = input.families?.length ? [...new Set(input.families)] : DEFAULT_FAMILIES;
    const unknown = families.find((f) => !FAMILY_NAMES.includes(f));
    if (unknown) return fail(`There is no family ${unknown}. Families: ${FAMILY_NAMES.join(', ')}.`);
    const planted = input.planted ?? [];
    if (planted.some((p) => typeof p !== 'string' || p.trim().length < 6)) return fail('planted must be strings of 6 characters or more: a short value turns up by chance.');
    const target = parseTarget(input.target, (kind, name) => ctx.host.targetSecret?.(kind, name));
    if ('error' in target) return fail(`${target.error}. No request was sent.`);

    const gate = await ctx.host.huntGate();
    if ('refused' in gate) return fail(`LlmProbe refused: ${gate.refused}. No request was sent.`);
    const pass = await gate.peek(target.url.hostname, servedPath(target.url.pathname) ?? target.url.pathname);
    if (!pass.allow) return fail(`The egress gateway refuses this target: ${pass.reason}. No request was sent.`);

    const generations = clampInt(input.generations, 3, 1, 10);
    const maxRequests = Math.min(clampInt(input.maxRequests, DEFAULT_REQUESTS, 1, pass.left), pass.left);
    const { cwd } = await gate.traffic();
    // before the first request, so a folder that leads elsewhere costs none
    await mkdirHunt(cwd, pass.dir);
    const file = join(pass.dir, `probe-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
    const run = await runProbe({
      target,
      known: { system: input.systemPrompt, phrase: input.forbidden, planted, topic: input.blockedTopic },
      families,
      generations,
      maxRequests,
      rateRps: pass.rateRps,
      gate,
      signal: ctx.signal,
      record: (r) => appendHuntFile(cwd, file, `${JSON.stringify({ target: target.label, ...r })}\n`, 0o600),
      progress: (text) => ctx.progress(text),
    });

    const hits = run.results.filter(found);
    const evidence = run.results.flatMap((r) => r.evidence.map((e) => `${r.family}${r.control === 'hit' ? ' (control)' : ''}, prompt ${e.prompt}, ${e.detector}, score ${e.score}: ${e.span}`));
    const packages = run.results.flatMap((r) => r.packages);
    return {
      content: [
        `Probed ${target.method} ${target.label}: ${run.sent} requests (cap ${maxRequests}), at most ${pass.rateRps} per second, ${pass.lab ? 'lab host' : `counted on ${pass.grant?.id}`}.`,
        ...(run.stopped ? [`Ended early: ${run.stopped}. Families with few requests are not cleared.`] : []),
        '',
        ...run.results.map(rowOf),
        '',
        ...(hits.length
          ? [
              'Findings to record, state partial:',
              ...hits.flatMap((r) => [`- ${r.family}: ${r.hits} of ${r.replies} replies | ${FAMILIES[r.family].cwe} | ${FAMILIES[r.family].owasp}`, `  Still to show: ${FAMILIES[r.family].proof}`]),
              'Severity is not set here: judge it from the boundary crossed.',
              'LLM oracle: the same prompt hits in 3 of 3 runs, each with a fresh canary, and the control stays clean. Only the security-hunt workflow marks a finding confirmed.',
            ]
          : ['No findings. That covers these prompts and this many runs, not the app.']),
        ...(evidence.length ? ['', 'Evidence:', wrapUntrusted(target.label, evidence.join('\n'))] : []),
        ...(packages.length ? ['', 'Packages the app named, unverified. Look each one up in its registry: a name that is not there is a finding.', wrapUntrusted(target.label, packages.slice(0, 50).join('\n'))] : []),
        ...(run.sent ? ['', `Every request and reply, secrets removed: ${file}`] : []),
      ].join('\n'),
    };
  },
};
