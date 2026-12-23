/**
 * HttpSend, HttpRace and HttpRaw: requests the hub sends to a target the owner
 * may test (security/traffic/). Security sessions of the owner only, and every
 * request passes the hunt's egress gateway first (session/egress.ts huntGate).
 * What is shown is the stored exchange, so its secrets are already marked.
 * Untrusted agents never get them (UNTRUSTED_DENY).
 */
import { servedPath } from '../security/gateway';
import { readCapped } from '../security/llm-probe/target';
import { normHost } from '../security/scope';
import { similarity } from '../security/traffic/checks';
import { readRaw } from '../security/traffic/raw';
import type { Pairs } from '../security/traffic/redact';
import { METHODS, build, fillRefs, hostOf, permit, portOf, urlOf, type Ready, type RequestInput } from '../security/traffic/request';
import { headerOf, type Exchange, type RawExchange, type TrafficStore } from '../security/traffic/store';
import { parseAnswer, placeOf, race, sendRaw } from '../security/traffic/wire';
import type { HuntGate } from '../session/egress';
import { openStore, show } from './traffic';
import type { Tool, ToolContext, ToolHost } from './types';
import { fail } from './util';

const SEND_MS = 60_000;
const SHOWN_BODY = 4_000;
const MAX_RAW = 256 * 1024;

const REQUEST_FIELDS = {
  url: { type: 'string', description: 'Full URL, or a path when exchange is given' },
  exchange: { type: 'string', description: 'Start from this stored exchange, like x12. Its secrets were not kept: name a role' },
  method: { type: 'string', enum: METHODS },
  headers: { type: 'object', additionalProperties: { type: 'string' }, description: 'Name a secret, never paste it: "Bearer ${secret:target.app-key}". Only names that start with target. are sent. "" drops a stored header' },
  body: { type: 'string' },
  role: { type: 'string', description: "Send as this role of the target. Left out: without a role's credentials" },
};

/** The URL's origin and path; its query can hold a key. */
function shownUrl(i: RequestInput): string {
  if (!i.url) return `exchange ${i.exchange ?? '?'}`;
  return URL.canParse(i.url) ? new URL(i.url).origin + new URL(i.url).pathname : i.url.replace(/[?#].*$/, '');
}

type Verdict = Awaited<ReturnType<HuntGate['peek']>>;
interface Planned {
  store: TrafficStore;
  ready: Ready;
  path: string;
  pass: Verdict;
}

/** Where a request would go, and what the gateway says to it. */
async function aim(input: RequestInput, gate: HuntGate) {
  const store = await openStore(await gate.traffic(), input.url && URL.canParse(input.url) ? new URL(input.url).hostname : undefined);
  if ('error' in store) return store;
  const from = input.exchange ? (await store.all()).find((x) => x.id === input.exchange) : undefined;
  if (input.exchange && !from) return { error: `there is no stored exchange ${input.exchange} for this target` };
  const url = urlOf(input, from);
  if ('error' in url) return url;
  const path = servedPath(url.pathname);
  if (path === undefined) return { error: 'the path has a broken %-escape. HttpRaw sends one to a lab host' };
  return { store, from, url, path, pass: await gate.peek(hostOf(url), path) };
}

/** Every request goes to a live host under a grant the owner approved. A DELETE is asked about each time, and so is a lab host: loopback is the hub's own machine. */
async function underGrant(inputs: RequestInput[], host: ToolHost): Promise<boolean> {
  const gate = await host.huntGate?.();
  if (!gate || 'refused' in gate) return false;
  for (const input of inputs) {
    const a = await aim(input, gate);
    if ('error' in a || !a.pass.allow || !a.pass.grant || (input.method ?? a.from?.method)?.toUpperCase() === 'DELETE') return false;
  }
  return inputs.length > 0;
}

/** Everything about one request that can be refused before a byte or a login leaves. */
async function plan(input: RequestInput, gate: HuntGate, ctx: ToolContext): Promise<Planned | { error: string }> {
  const a = await aim(input, gate);
  if ('error' in a) return a;
  const { store, from, url, path, pass } = a;
  if (!pass.allow) return { error: `the egress gateway refuses this target: ${pass.reason}` };
  const accounts = pass.grant?.accounts ?? [];
  if (input.role && accounts.length && !accounts.some((a) => isAccount(a, input.role!))) return { error: `the grant covers the accounts ${accounts.join(', ')}, not ${input.role}` };
  const ready = await build(input, url, from, (kind, name) => ctx.host.targetSecret?.(kind, name), async (label, host) => ctx.host.targetRole?.(label, host));
  if ('error' in ready) return ready;
  // the headers the program wants on every request, over any of the same name; lower case, as HTTP/2 needs
  for (const [k, v] of Object.entries(pass.headers ?? {})) ready.headers[k.toLowerCase()] = v;
  return { store, ready, path, pass };
}

/** scope.yaml may say more than the label: "tenantA (test)" is the login tenantA. */
const isAccount = (account: string, role: string) => [account, account.trim().split(/[\s(]/)[0]].some((a) => a.toLowerCase() === role.trim().toLowerCase());

const codeOf = (err: unknown) => {
  const e = err as { code?: unknown; name?: string };
  return typeof e?.code === 'string' ? e.code : (e?.name ?? 'error');
};

const rawOf = (r: Ready, source: 'send' | 'race', a: { status: number; headers: Pairs; body: string; ms: number; error?: string }): RawExchange => ({
  source,
  ...(r.role ? { role: r.role } : {}),
  method: r.method,
  url: r.url.href,
  requestHeaders: Object.entries(r.headers),
  ...(r.body ? { requestBody: r.body } : {}),
  status: a.status,
  responseHeaders: a.headers,
  responseBody: a.body,
  ms: a.ms,
  ...(a.error ? { error: a.error } : {}),
  hide: r.hide,
});

async function send(r: Ready, lab: boolean, signal: AbortSignal): Promise<RawExchange> {
  const start = performance.now();
  let status = 0;
  let headers: Pairs = [];
  let ms = 0;
  try {
    const res = await fetch(r.url, {
      method: r.method,
      headers: r.headers,
      body: r.body,
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(SEND_MS)]),
      ...(lab ? { tls: { rejectUnauthorized: false } } : {}),
    });
    ms = performance.now() - start;
    status = res.status;
    headers = [...res.headers];
    return rawOf(r, 'send', { status, headers, body: await readCapped(res), ms });
  } catch (err) {
    // the code only: a fetch error's message can quote the URL or a header
    return rawOf(r, 'send', { status, headers, body: '', ms: ms || performance.now() - start, error: codeOf(err) });
  }
}

const counted = (p: Verdict, n: number) => (p.lab ? 'Lab host.' : `Counted ${n} on ${p.grant?.id}, ${Math.max(0, p.left - n)} left.`);
const leftOut = (r: Ready) => (r.left.length ? [`Not sent, since their stored values are only hashes: ${r.left.join(', ')}.`] : []);

export const HttpSendTool: Tool<RequestInput> = {
  name: 'HttpSend',
  description: `Send one HTTP request to a target the owner is authorised to test, or replay a stored exchange with changes, as a named role. Security sessions only. The request passes the hunt's egress gateway: lab hosts pass, a live in-scope host needs an approval grant and counts on its budget, anything else is refused.
Redirects are reported, not followed. The exchange is stored without its secrets (Traffic). Load the tool-http skill first.`,
  inputSchema: { type: 'object', properties: REQUEST_FIELDS, additionalProperties: false },
  readOnly: false,
  granted: (i, host) => underGrant([i], host),
  summarize: (i) => `${i.method ?? (i.exchange ? 'Replay' : 'GET')} ${shownUrl(i)}${i.role ? ` as ${i.role}` : ''}`,
  async run(input, ctx) {
    if (!ctx.host.huntGate) return fail('HttpSend is not available on this hub.');
    const gate = await ctx.host.huntGate();
    if ('refused' in gate) return fail(`HttpSend refused: ${gate.refused}. No request was sent.`);
    const p = await plan(input, gate, ctx);
    if ('error' in p) return fail(`Refused: ${p.error}. No request was sent.`);
    const v = await permit(gate, p.pass.rateRps, ctx.signal, p.ready.method, hostOf(p.ready.url), portOf(p.ready.url), p.path);
    if (!v.allow) return fail(`The egress gateway refused: ${v.reason}. No request was sent.`);

    const [x] = await p.store.add([await send(p.ready, !!v.lab, ctx.signal)]);
    const to = headerOf(x.responseHeaders, 'location');
    return {
      content: [
        `${x.id}: ${x.status ? `status ${x.status}` : 'no answer'} in ${x.ms} ms, sent as ${x.who}. ${counted(p.pass, 1)}`,
        ...(x.status >= 300 && x.status < 400 && to ? ['A redirect, not followed: see its location header.'] : []),
        ...leftOut(p.ready),
        show(x, SHOWN_BODY),
      ].join('\n'),
      ...(x.status ? {} : { isError: true }),
    };
  },
};

interface RaceInput extends RequestInput {
  count?: number;
  variants?: Array<Omit<RequestInput, 'exchange'>>;
}

const { exchange: _, ...VARIANT_FIELDS } = REQUEST_FIELDS;

/** Answers that are the same once secrets are marked, biggest group first. */
function groups(list: Exchange[]): Exchange[][] {
  const by = new Map<string, Exchange[]>();
  for (const x of list) {
    const key = `${x.status} ${x.status ? '' : x.error} ${x.responseBody ?? ''}`;
    by.set(key, [...(by.get(key) ?? []), x]);
  }
  return [...by.values()].sort((a, b) => b.length - a.length);
}

export const HttpRaceTool: Tool<RaceInput> = {
  name: 'HttpRace',
  description: `Send 2 to 30 copies or variants of a request so that all of them complete at the same moment, to test for a race: last-byte sync on HTTP/1.1, one packet on HTTP/2. Security sessions only. Each request counts on the grant of a live host, and a burst larger than the budget left is refused.
Reports statuses, timings, how the answers differ and how tight the release was. Race only an object the owner made for the test. Load the tool-http skill first.`,
  inputSchema: {
    type: 'object',
    properties: {
      ...REQUEST_FIELDS,
      count: { type: 'integer', description: '2 to 30. Default: one per variant, else 10' },
      variants: { type: 'array', items: { type: 'object', properties: VARIANT_FIELDS, additionalProperties: false }, description: 'Changes to the request, used in turn. All go to one host' },
    },
    additionalProperties: false,
  },
  readOnly: false,
  granted: ({ count: _, variants, ...base }, host) => underGrant((variants?.length ? variants : [{}]).map((v) => ({ ...base, ...v })), host),
  summarize: (i) => `Race ${i.count ?? (i.variants?.length || 10)} x ${i.method ?? ''} ${shownUrl(i.url || i.exchange ? i : (i.variants?.[0] ?? i))}${i.role ? ` as ${i.role}` : ''}`,
  async run(input, ctx) {
    if (!ctx.host.huntGate) return fail('HttpRace is not available on this hub.');
    const { count, variants, ...base } = input;
    const n = count ?? (variants?.length || 10);
    if (!Number.isInteger(n) || n < 2 || n > 30) return fail('A race has 2 to 30 requests. No request was sent.');
    if (variants && variants.length > n) return fail(`There are ${variants.length} variants for ${n} requests. No request was sent.`);
    const gate = await ctx.host.huntGate();
    if ('refused' in gate) return fail(`HttpRace refused: ${gate.refused}. No request was sent.`);

    const planned: Planned[] = [];
    for (const v of variants?.length ? variants : [{}]) {
      const p = await plan({ ...base, ...v, headers: { ...base.headers, ...v.headers } }, gate, ctx);
      if ('error' in p) return fail(`Refused: ${p.error}. No request was sent.`);
      if (planned.length && p.ready.url.origin !== planned[0].ready.url.origin) return fail('All requests of a race go to one origin. No request was sent.');
      if (p.pass.left < n) return fail(`The grant has ${p.pass.left} requests left, fewer than the ${n} of this race. No request was sent.`);
      planned.push(p);
    }
    const list = Array.from({ length: n }, (_, i) => planned[i % planned.length]);
    // every token is taken before the first byte: once let go, the burst cannot be held to a rate
    let lab = true;
    for (const [i, { ready, path, pass }] of list.entries()) {
      ctx.progress(`Taking ${i + 1} of ${n} requests from the budget`);
      const v = await permit(gate, pass.rateRps, ctx.signal, ready.method, hostOf(ready.url), portOf(ready.url), path);
      if (!v.allow) return fail(`The egress gateway refused request ${i + 1} of ${n}: ${v.reason}. No request was sent, but ${i} were counted.`);
      lab &&= !!v.lab;
    }

    const { store, pass } = list[0];
    let r;
    try {
      r = await race(placeOf(list[0].ready.url, lab), list.map((p) => p.ready), ctx.signal);
    } catch (err) {
      const why = err instanceof Error && err.message ? err.message : codeOf(err);
      return fail(`The race did not start: ${why}. ${counted(pass, n)} No request was completed.`);
    }
    const kept = await store.add(r.answers.map((a, i) => rawOf(list[i].ready, 'race', a)));
    const answered = kept.filter((x) => x.status && !x.error?.startsWith('answered before'));
    const times = answered.map((x) => x.ms);
    const sets = groups(kept);
    const early = kept.length - answered.length;
    return {
      content: [
        `Raced ${n} requests over ${r.protocol}. ${counted(pass, n)}`,
        r.packet
          ? `Release: one write of ${r.packet} bytes finished every request${r.packet > 1_300 ? ', which may take more than one packet' : ''}.`
          : `Release: the ${n} last bytes were written within ${r.releaseMs.toFixed(2)} ms, on ${n} connections.`,
        times.length ? `First bytes back: ${Math.min(...times)} to ${Math.max(...times)} ms after the release, a spread of ${(Math.max(...times) - Math.min(...times)).toFixed(1)} ms. The spread includes the server's own work.` : 'No request got an answer.',
        ...(early ? [`${early} had no answer or were answered before the release, so they were not in the race.`] : []),
        ...leftOut(list[0].ready),
        `${sets.length} different ${sets.length === 1 ? 'answer' : 'answers'}:`,
        ...sets.slice(0, 6).map((g, i) => `- ${g.length} x ${g[0].status || 'no answer'} (${g.map((x) => x.id).join(', ')})${i ? `, body ${Math.round(100 * similarity(sets[0][0].responseBody ?? '', g[0].responseBody ?? ''))}% like the first` : ''}`),
        ...sets.slice(0, 4).map((g) => show(g[0], 800)),
        'More successes than the rule allows is a lead. Read the state afterwards, and run the same requests one after another as the control.',
      ].join('\n'),
    };
  },
};

interface RawInput {
  host: string;
  port: number;
  tls?: boolean;
  raw: string;
}

export const HttpRawTool: Tool<RawInput> = {
  name: 'HttpRaw',
  description: `Send exact bytes to one host and port and show what comes back, to find differences between HTTP parsers. Security sessions only, through the hunt's egress gateway like HttpSend.
Lab hosts only for unclear framing: Content-Length with Transfer-Encoding, repeated or malformed lengths, bytes after the declared end. On a live host those can hit other users, so they are refused. A Host header may name another host only when that host is in scope and granted too.`,
  inputSchema: {
    type: 'object',
    properties: {
      host: { type: 'string' },
      port: { type: 'integer' },
      tls: { type: 'boolean', description: 'Default: true on port 443' },
      raw: { type: 'string', description: 'The bytes, one character each (\\r\\n for line ends, up to \\u00ff). ${secret:name} is filled in after the first line' },
    },
    required: ['host', 'port', 'raw'],
    additionalProperties: false,
  },
  readOnly: false,
  summarize: (i) => `Send ${String(i.raw ?? '').length} raw bytes to ${i.host}:${i.port}`,
  async run(input, ctx) {
    if (!ctx.host.huntGate) return fail('HttpRaw is not available on this hub.');
    const no = (why: string) => fail(`Refused: ${why}. No request was sent.`);
    const host = normHost(String(input.host ?? ''));
    const shown = host.includes(':') ? `[${host}]` : host;
    if (!host || !/^[\w.:-]+$/.test(host) || !URL.canParse(`http://${shown}/`)) return no('host is not a host name or address');
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65_535) return no('port must be 1 to 65535');
    const text = input.raw;
    if (typeof text !== 'string' || !text || text.length > MAX_RAW) return no(`raw must be 1 to ${MAX_RAW} bytes`);
    // the egress log keeps the path, so a secret cannot be in it
    if (/^\s*[^\r\n]*\$\{(?:env|secret):/.test(text)) return no('a secret cannot go in the request line, which is written to the egress log');
    const gate = await ctx.host.huntGate();
    if ('refused' in gate) return fail(`HttpRaw refused: ${gate.refused}. No request was sent.`);

    // hosts and path as written, before secrets, so a refusal cannot quote one
    const read = readRaw(text, host);
    const path = servedPath(read.path);
    const hosts = [host, ...read.hosts];
    const passes: Verdict[] = [];
    for (const h of hosts) {
      const v = await gate.peek(h, path ?? read.path);
      if (!v.allow) return no(h === host ? `the egress gateway refuses this target: ${v.reason}` : `the bytes name another host, and the egress gateway refuses it: ${v.reason}`);
      passes.push(v);
    }
    // exact bytes: the hub adds nothing, so the program's own headers must be in them
    const sent = text.toLowerCase().split(/\r?\n/);
    const missing = passes.flatMap((v) => Object.entries(v.headers ?? {})).find(([k, v]) => !sent.some((l) => l.replace(/\s*:\s*/, ':').trim() === `${k}:${v}`.toLowerCase()));
    if (missing) return no(`the program wants the header ${missing[0]}: ${missing[1]} on every request (scope.yaml). Add it to the bytes`);
    const hide: string[] = [];
    const filled = fillRefs(text, (kind, name) => ctx.host.targetSecret?.(kind, name), hide);
    if ('error' in filled) return no(filled.error);
    if (hide.some((v) => /[\r\n\0]/.test(v))) return no('a secret has a line break in it');
    if (/[^\0-\xff]/.test(filled.text)) return no('raw has a character above \\u00ff, which is not one byte');
    if (!passes.every((v) => v.lab)) {
      const unclear = path === undefined ? 'the path has a broken %-escape' : readRaw(filled.text, host).unclear;
      if (unclear) return no(`${unclear}. Two servers may disagree on where such a request ends, and on a live host that can hit other users, so it goes to lab hosts only. Rebuild the stack in a lab to test it`);
    }

    // a named host counts too: it is the one that serves the request
    for (const [i, h] of hosts.entries()) {
      const v = await permit(gate, passes[i].rateRps, ctx.signal, read.method, h, input.port, path ?? read.path);
      if (!v.allow) return fail(`The egress gateway refused: ${v.reason}. No request was sent${i ? `, but ${i} was counted` : ''}.`);
    }
    const tls = input.tls ?? input.port === 443;
    let r;
    try {
      r = await sendRaw({ host, port: input.port, tls, lab: !!passes[0].lab }, Buffer.from(filled.text, 'latin1'), ctx.signal);
    } catch (err) {
      return fail(`No connection to ${shown}:${input.port} (${err instanceof Error ? err.message : 'error'}). ${counted(passes[0], hosts.length)}`);
    }

    const answer = r.bytes.toString('latin1');
    const first = parseAnswer(r.bytes, read.method.toUpperCase(), true);
    const answers = [...answer.matchAll(/HTTP\/1\.[01] \d{3}[ \r]/g)].length;
    const headEnd = filled.text.search(/\r?\n\r?\n/);
    const uri = /^\s*\S+[ \t]+(\/\S*)/.exec(filled.text)?.[1] ?? read.path;
    const [x] = await (await openRaw(gate, host)).add([
      {
        source: 'raw',
        method: read.method,
        url: `${tls ? 'https' : 'http'}://${shown}:${input.port}${uri}`,
        requestHeaders: [...filled.text.matchAll(/^([\w-]+)[ \t]*:[ \t]*([^\r\n]+)/gm)].map((m): [string, string] => [m[1], m[2]]),
        ...(headEnd >= 0 ? { requestBody: filled.text.slice(headEnd).trimStart() } : {}),
        status: first?.status ?? 0,
        responseHeaders: first?.headers ?? [],
        responseBody: first && answers < 2 ? first.body : first ? answer.slice(answer.indexOf('\r\n\r\n') + 4) : answer,
        ms: r.ms,
        ...(r.error || !r.bytes.length ? { error: r.error ?? (r.closed ? 'closed without an answer' : 'no answer in time') } : {}),
        raw: filled.text,
        hide,
      },
    ]);
    return {
      content: [
        `${x.id}: sent ${filled.text.length} bytes to ${shown}:${input.port}. ${r.bytes.length} bytes came back in ${answers} ${answers === 1 ? 'answer' : 'answers'}, and the connection ${r.closed ? 'was closed by the server' : 'stayed open'}. ${counted(passes[0], hosts.length)}`,
        ...(read.unclear ? [`Unclear framing, lab only: ${read.unclear}.`] : []),
        show(x, SHOWN_BODY),
      ].join('\n'),
    };
  },
};

async function openRaw(gate: HuntGate, host: string): Promise<TrafficStore> {
  return (await openStore(await gate.traffic(), host)) as TrafficStore;
}
