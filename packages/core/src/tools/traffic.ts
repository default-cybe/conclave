/**
 * Traffic: the recorded HTTP traffic of a hunt (security/traffic/). It sends
 * nothing. Security sessions of the owner only (session/egress.ts huntGate);
 * untrusted agents never get it (UNTRUSTED_DENY).
 */
import { readdir, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { insideFolder } from '../files/share';
import { servedPath } from '../security/gateway';
import { readHuntFile, writeHuntFile } from '../security/hunt-files';
import { check } from '../security/traffic/checks';
import { LABEL, readHar, writeHar } from '../security/traffic/har';
import { originOf, pathOf } from '../security/traffic/routes';
import { TrafficStore, type Exchange, type RawExchange } from '../security/traffic/store';
import type { HuntGate } from '../session/egress';
import type { Tool } from './types';
import { fail, wrapUntrusted } from './util';

interface Input {
  action: 'list' | 'get' | 'import' | 'export' | 'check';
  host?: string;
  id?: string;
  match?: string;
  path?: string;
  role?: string;
}

const ACTIONS = ['list', 'get', 'import', 'export', 'check'];
const MAX_HAR_BYTES = 64 * 1024 * 1024;
const LISTED = 100;
const LEADS = 40;

type HuntTraffic = Awaited<ReturnType<HuntGate['traffic']>>;

/** The store of the host's target. Without a host: the hunt's only one. */
export async function openStore(t: HuntTraffic, host?: string): Promise<TrafficStore | { error: string }> {
  if (host) return new TrafficStore(t.at(host).dir);
  const findings = join(t.cwd, 'findings');
  const found = (await readdir(findings).catch(() => [] as string[])).filter((n) => n.endsWith('-traffic'));
  if (found.length > 1) return { error: `this hunt has traffic of ${found.length} targets (${found.join(', ')}). Give a host of the one you mean` };
  return new TrafficStore(found.length ? join(findings, found[0]) : t.at('').dir);
}

const lineOf = (x: Exchange) => `${x.id} ${x.who} ${x.method} ${x.url} -> ${x.status || 'no answer'}, ${x.ms} ms, ${x.source}${x.error ? `, ${x.error}` : ''}`;
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n[${s.length - max} more characters: Traffic get]` : s);

/** One stored exchange as text. Target text, so it is wrapped. */
export function show(x: Exchange, bodyChars = Infinity): string {
  const headers = (h: Exchange['requestHeaders']) => h.map(([k, v]) => `${k}: ${v}`);
  const text = [
    lineOf(x),
    ...(x.raw ? ['', cut(x.raw, bodyChars)] : ['', ...headers(x.requestHeaders), ...(x.requestBody ? ['', cut(x.requestBody, bodyChars)] : [])]),
    '',
    `Answer ${x.status || 'none'}`,
    ...headers(x.responseHeaders),
    ...(x.responseBody ? ['', cut(x.responseBody, bodyChars), ...(x.responseCut ? ['[the rest was not kept]'] : [])] : []),
  ].join('\n');
  return wrapUntrusted(`${originOf(x)}${pathOf(x)}`, text);
}

export const TrafficTool: Tool<Input> = {
  name: 'Traffic',
  description: `The recorded HTTP traffic of a hunt: what HttpSend, HttpRace and HttpRaw sent, and imported HAR files. Sends nothing. Security sessions only. Secrets are kept as secret_<hash>: the same hash is the same value.
Actions: list (newest ${LISTED}, match filters), get (one exchange by id), import (a HAR in the hunt folder, role names whose session it was; hosts out of scope are dropped), export (the store as a HAR without secrets), check (ranked leads: access gaps, object flow between roles, same answer for two roles, passive signals).
A lead is a guess with the one request that would test it, never a finding.`,
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ACTIONS },
      host: { type: 'string', description: 'A host of the target, when the hunt has traffic of more than one' },
      id: { type: 'string', description: 'get: the exchange, like x12' },
      match: { type: 'string', description: 'list: only lines with this text, such as a role, a path or a status' },
      path: { type: 'string', description: 'import: the HAR file' },
      role: { type: 'string', description: 'import: the role label the HAR was recorded as' },
    },
    required: ['action'],
    additionalProperties: false,
  },
  readOnly: (i) => i.action === 'list' || i.action === 'get' || i.action === 'check',
  summarize: (i) => `Traffic ${i.action}${i.id ? ` ${i.id}` : i.path ? ` ${basename(String(i.path))}` : ''}`,
  async run(input, ctx) {
    if (!ACTIONS.includes(input.action)) return fail(`action must be one of ${ACTIONS.join(', ')}.`);
    if (!ctx.host.huntGate) return fail('Traffic is not available on this hub.');
    const gate = await ctx.host.huntGate();
    if ('refused' in gate) return fail(`Traffic refused: ${gate.refused}.`);
    const traffic = await gate.traffic();
    if (input.action === 'import') return importHar(input, traffic);

    const store = await openStore(traffic, input.host);
    if ('error' in store) return fail(`${store.error}.`);
    const all = await store.all();
    if (!all.length) return { content: 'No traffic is recorded for this target yet. HttpSend records what it sends, and import reads a HAR file.' };

    if (input.action === 'get') {
      const x = all.find((e) => e.id === input.id);
      return x ? { content: show(x) } : fail(`There is no exchange ${input.id ?? '(give an id)'}. The store has ${all[0].id} to ${all.at(-1)!.id}.`);
    }
    if (input.action === 'export') {
      const file = join(store.dir, `export-${new Date().toISOString().replace(/[:.]/g, '-')}.har`);
      await writeHuntFile(traffic.cwd, file, writeHar(all), { mode: 0o600 });
      return { content: `Wrote ${all.length} exchanges, secrets as hashes: ${file}` };
    }
    if (input.action === 'list') {
      const want = input.match?.toLowerCase();
      const lines = all.map(lineOf).filter((l) => !want || l.toLowerCase().includes(want));
      const shown = lines.slice(-LISTED);
      return { content: `${lines.length} of ${all.length} exchanges${lines.length > LISTED ? `, the newest ${LISTED} shown` : ''}:\n${wrapUntrusted('recorded traffic', shown.join('\n'))}` };
    }

    const r = check(all);
    const leads = r.leads.slice(0, LEADS).map((l, i) => `${i + 1}. [${l.kind}, ${l.score}] ${l.route}\n   Why: ${l.why}\n   Rests on: ${l.exchanges.join(', ')}\n   Test: ${l.test}`);
    return {
      content: [
        `Read ${all.length} exchanges. Roles: ${r.roles.join(', ') || 'none'}. Nothing was sent.`,
        ...(r.roles.length < 2 ? ['Fewer than two labelled roles, so roles could not be compared. Record the same steps as a second role.'] : []),
        ...(r.unlabelled ? [`${r.unlabelled} exchanges carry credentials without a role label and were not compared.`] : []),
        leads.length ? `${r.leads.length} leads${r.leads.length > LEADS ? `, the best ${LEADS} shown` : ''}. These are leads, not findings: each needs its test and a control.` : 'No leads. That covers the recorded traffic, not the app.',
        ...(leads.length ? [wrapUntrusted('recorded traffic', leads.join('\n'))] : []),
      ].join('\n'),
    };
  },
};

async function importHar(input: Input, traffic: HuntTraffic) {
  if (!input.path) return fail('import needs path: a HAR file in the hunt folder.');
  if (input.role !== undefined && !LABEL.test(input.role)) return fail('role must be a short label of letters, digits, dots, dashes or spaces.');
  const path = resolve(traffic.cwd, input.path);
  if (!insideFolder(traffic.cwd, path)) return fail('import reads only files inside the hunt folder.');
  const info = await stat(path).catch(() => undefined);
  if (!info?.isFile()) return fail('There is no such file in the hunt folder.');
  if (info.size > MAX_HAR_BYTES) return fail(`The file is over ${MAX_HAR_BYTES / 1024 / 1024} MB. Export a shorter recording.`);
  const har = readHar((await readHuntFile(traffic.cwd, path, MAX_HAR_BYTES)).toString('utf8'), input.role, (host, p) => {
    const served = servedPath(p);
    return served !== undefined && traffic.at(host, served).covered;
  });
  if ('error' in har) return fail(`Not imported: ${har.error}.`);

  const byDir = new Map<string, RawExchange[]>();
  for (const x of har.exchanges) {
    const { dir } = traffic.at(new URL(x.url).hostname);
    byDir.set(dir, [...(byDir.get(dir) ?? []), x]);
  }
  const into: string[] = [];
  for (const [dir, list] of byDir) {
    const kept = await new TrafficStore(dir).add(list);
    into.push(`${kept[0].id} to ${kept.at(-1)!.id} in ${dir}`);
  }
  return {
    content: [
      `Imported ${har.exchanges.length} exchanges${into.length ? ` (${into.join('; ')})` : ''}, secrets hashed.`,
      `Dropped ${har.dropped} out of scope and ${har.skipped} that are not readable HTTP requests.`,
      ...(har.exchanges.length && har.noCredentials ? [`The file has no cookies or authorization headers${input.role ? `, so every request was taken as ${input.role}` : ''}. Browsers leave them out unless the export includes sensitive data.`] : []),
      `The HAR file itself still holds its secrets: ${path}`,
    ].join('\n'),
  };
}
