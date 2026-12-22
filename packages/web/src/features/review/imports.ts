/**
 * Read-only parsers for existing SARIF 2.1.0, garak eval JSONL and KTAP reports.
 * Text only: nothing is fetched, run or rendered as HTML, and no result is marked confirmed.
 * Any malformed part rejects the whole report; only results past MAX_ITEMS are omitted (and counted).
 */

export type ReviewReport = {
  format: 'SARIF' | 'garak' | 'KTAP';
  items: { title: string; detail: string; state: 'review' | 'passed' | 'unscored'; location?: string; severity?: string }[];
  omitted: number;
  totals?: { passed: number; failed: number; unscored: number };
};
type Item = ReviewReport['items'][number];
type State = Item['state'];
type Obj = Record<string, unknown>;

export const REPORT_LIMITS = {
  bytes: 2 * 1024 * 1024,
  lines: 50_000,
  lineChars: 256 * 1024,
  items: 1_000,
  sarifRuns: 100,
  sarifResults: 50_000,
  ktapDepth: 16,
  count: 1_000_000_000,
  title: 200,
  detail: 2_000,
  location: 500,
} as const;
const L = REPORT_LIMITS;

function fail(msg: string): never {
  throw new Error(msg);
}
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

// Drop control and bidi-override characters, then cap the length.
function clean(s: string, max: number, oneLine = true): string {
  let t = s.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  t = (oneLine ? t.replace(/\s+/g, ' ') : t).trim();
  if (t.length <= max) return t;
  let end = max - 1;
  if (/[\uD800-\uDBFF]/.test(t[end - 1])) end--;
  return t.slice(0, end) + '…';
}

function json(text: string, where: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return fail(`${where}: invalid JSON`);
  }
}

/** Keeps the first MAX_ITEMS items, counts the rest as omitted, and counts every state. */
function collector() {
  const items: Item[] = [];
  const totals = { passed: 0, failed: 0, unscored: 0 };
  let omitted = 0;
  return {
    add(state: State, make: () => Item) {
      totals[state === 'review' ? 'failed' : state]++;
      if (items.length < L.items) items.push(make());
      else omitted++;
    },
    done: (format: ReviewReport['format']): ReviewReport => ({ format, items, omitted, totals }),
  };
}

function lines(text: string, format: string): string[] {
  const all = text.split('\n', L.lines + 1);
  if (all.length > L.lines) fail(`${format}: more than ${L.lines} lines`);
  return all.map((line, i) => (line.length > L.lineChars ? fail(`${format} line ${i + 1}: longer than ${L.lineChars} characters`) : line.replace(/\r$/, '')));
}

export function parseReviewReport(text: string): ReviewReport {
  if (typeof text !== 'string') fail('Report must be text');
  if (text.length > L.bytes || new TextEncoder().encode(text).length > L.bytes) fail('Report is larger than 2 MiB');
  const body = text.replace(/^\uFEFF/, '');
  const first = body.trimStart();
  if (/^(KTAP version 1|TAP version 1[34])\s*(\n|$)/.test(first)) return parseKtap(body.slice(body.length - first.length));
  if (first.startsWith('{')) {
    const head = json(first.split('\n', 1)[0], 'line 1');
    return isObj(head) && 'entry_type' in head ? parseGarak(body) : parseSarif(body);
  }
  return fail('Unrecognized report: expected SARIF 2.1.0 JSON, garak JSONL or KTAP text');
}

// --- garak: NVIDIA/garak a1288e2 evaluators/base.py:213-223. Only eval aggregates are kept.

const GARAK_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,119}$/;
const GARAK_COUNTS = ['passed', 'fails', 'nones', 'total_evaluated', 'total_processed'] as const;

function parseGarak(text: string): ReviewReport {
  const out = collector();
  const totals = { passed: 0, failed: 0, unscored: 0 };
  let evals = 0;
  lines(text, 'garak').forEach((line, i) => {
    if (!line.trim()) return;
    const where = `garak line ${i + 1}`;
    const e = json(line, where);
    if (!isObj(e) || typeof e.entry_type !== 'string') fail(`${where}: missing entry_type`);
    const entry = e as Obj;
    if (entry.entry_type !== 'eval') return; // attempts, prompts and outputs are never read further
    const { probe, detector } = entry;
    if (typeof probe !== 'string' || !GARAK_NAME.test(probe)) fail(`${where}: invalid probe name`);
    if (typeof detector !== 'string' || !GARAK_NAME.test(detector)) fail(`${where}: invalid detector name`);
    const [passed, fails, nones, evaluated, processed] = GARAK_COUNTS.map((k) => {
      const n = entry[k];
      return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= L.count ? n : fail(`${where}: ${k} must be a whole number from 0 to ${L.count}`);
    });
    if (passed + fails !== evaluated) fail(`${where}: passed + fails does not equal total_evaluated`);
    if (evaluated + nones !== processed) fail(`${where}: total_evaluated + nones does not equal total_processed`);
    evals++;
    totals.passed += passed;
    totals.failed += fails;
    totals.unscored += nones;
    const state: State = fails > 0 ? 'review' : nones > 0 || evaluated === 0 ? 'unscored' : 'passed';
    out.add(state, () => ({
      title: `${probe} · ${detector}`,
      detail: `${passed} passed · ${fails} failed · ${nones} not scored (${evaluated} of ${processed} scored). Detector counts, not confirmed issues.`,
      state,
    }));
  });
  if (!evals) fail('garak: no eval entries found');
  // garak totals sum detector evaluations, not items.
  return { ...out.done('garak'), totals };
}

// --- SARIF 2.1.0: runs[].results[] as plain text. message.markdown and external files are ignored.

const KINDS = ['pass', 'open', 'informational', 'notApplicable', 'review', 'fail'];
const LEVELS = ['none', 'note', 'warning', 'error'];

function optArray(v: unknown, where: string): unknown[] {
  return v === undefined ? [] : Array.isArray(v) ? v : fail(`${where} must be an array`);
}
function optString(v: unknown, where: string): string | undefined {
  return v === undefined || typeof v === 'string' ? v : fail(`${where} must be a string`);
}
function optIndex(v: unknown, where: string): number | undefined {
  return v === undefined || (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) ? (v as number | undefined) : fail(`${where} must be a whole number of 0 or more`);
}

function parseSarif(text: string): ReviewReport {
  const log = json(text, 'SARIF');
  if (!isObj(log) || log.version !== '2.1.0' || !Array.isArray(log.runs)) fail('SARIF: expected version "2.1.0" with a runs array');
  const runs = (log as Obj).runs as unknown[];
  if (runs.length > L.sarifRuns) fail(`SARIF: more than ${L.sarifRuns} runs`);
  const out = collector();
  let seen = 0;
  runs.forEach((run, r) => {
    const at = `SARIF run ${r + 1}`;
    const driver = isObj(run) && isObj(run.tool) ? run.tool.driver : undefined;
    if (!isObj(driver) || typeof driver.name !== 'string') fail(`${at}: missing tool.driver.name`);
    const runObj = run as Obj;
    if (runObj.externalPropertyFileReferences !== undefined) fail(`${at}: external property files are not supported`);
    const rules = optArray((driver as Obj).rules, `${at}: tool.driver.rules`);
    const artifacts = optArray(runObj.artifacts, `${at}: artifacts`);
    const byId = new Map<string, Obj>();
    for (const rule of rules) if (isObj(rule) && typeof rule.id === 'string' && !byId.has(rule.id)) byId.set(rule.id, rule);
    if (runObj.results === undefined || runObj.results === null) return; // tool did not report results
    if (!Array.isArray(runObj.results)) fail(`${at}: results must be an array`);
    (runObj.results as unknown[]).forEach((res, i) => {
      if (++seen > L.sarifResults) fail(`SARIF: more than ${L.sarifResults} results`);
      const where = `${at} result ${i + 1}`;
      if (!isObj(res)) fail(`${where}: must be an object`);
      const kind = res.kind ?? 'fail';
      if (typeof kind !== 'string' || !KINDS.includes(kind)) fail(`${where}: unknown kind`);
      if (res.level !== undefined && (typeof res.level !== 'string' || !LEVELS.includes(res.level))) fail(`${where}: unknown level`);
      const ruleId = optString(res.ruleId, `${where}: ruleId`);
      const ruleIndex = optIndex(res.ruleIndex, `${where}: ruleIndex`);
      if (ruleIndex !== undefined && !isObj(rules[ruleIndex])) fail(`${where}: ruleIndex is out of range`);
      const rule = ruleIndex !== undefined ? (rules[ruleIndex] as Obj) : ruleId !== undefined ? byId.get(ruleId) : undefined;
      const msg = res.message;
      if (!isObj(msg)) fail(`${where}: missing message`);
      const m = msg as Obj;
      const args = optArray(m.arguments, `${where}: message.arguments`);
      let detail = optString(m.text, `${where}: message.text`);
      if (detail === undefined) {
        const id = optString(m.id, `${where}: message.id`) ?? fail(`${where}: message needs text or id`);
        const strings = rule && isObj(rule.messageStrings) ? rule.messageStrings[id] : undefined;
        detail = isObj(strings) && typeof strings.text === 'string' ? strings.text : fail(`${where}: message id "${clean(id, 80)}" not found in rule`);
        // SARIF placeholders are {0}, {1}...; unknown ones stay as written.
        detail = detail.replace(/\{(\d{1,3})\}/g, (all, n) => (typeof args[Number(n)] === 'string' ? (args[Number(n)] as string) : all));
      }
      const location = sarifLocation(res.locations, artifacts, where);
      const ruleLevel = rule && isObj(rule.defaultConfiguration) ? rule.defaultConfiguration.level : undefined;
      const level = (res.level ?? (typeof ruleLevel === 'string' && LEVELS.includes(ruleLevel) ? ruleLevel : kind === 'fail' ? 'warning' : 'none')) as string;
      const state: State = kind === 'pass' ? 'passed' : kind === 'informational' || kind === 'notApplicable' ? 'unscored' : 'review';
      out.add(state, () => {
        const item: Item = {
          title: clean(ruleId ?? (typeof rule?.id === 'string' ? rule.id : ''), L.title) || clean(`${(driver as Obj).name} result`, L.title),
          detail: clean(detail as string, L.detail, false),
          state,
        };
        if (location) item.location = clean(location, L.location);
        if (level !== 'none') item.severity = level;
        return item;
      });
    });
  });
  return out.done('SARIF');
}

function sarifLocation(locations: unknown, artifacts: unknown[], where: string): string | undefined {
  const first = optArray(locations, `${where}: locations`)[0];
  if (first === undefined) return undefined;
  if (!isObj(first)) return fail(`${where}: location must be an object`);
  const phys = first.physicalLocation;
  if (phys === undefined) {
    const logical = optArray(first.logicalLocations, `${where}: logicalLocations`)[0];
    return isObj(logical) ? optString(logical.fullyQualifiedName ?? logical.name, `${where}: logical location name`) : undefined;
  }
  if (!isObj(phys)) return fail(`${where}: physicalLocation must be an object`);
  const art = phys.artifactLocation;
  if (art !== undefined && !isObj(art)) fail(`${where}: artifactLocation must be an object`);
  const a = (art ?? {}) as Obj;
  let uri = optString(a.uri, `${where}: artifactLocation.uri`);
  const index = optIndex(a.index, `${where}: artifactLocation.index`);
  if (uri === undefined && index !== undefined) {
    const listed = artifacts[index];
    const loc = isObj(listed) ? listed.location : fail(`${where}: artifact index is out of range`);
    uri = isObj(loc) ? optString(loc.uri, `${where}: artifact uri`) : undefined;
  }
  const region = phys.region;
  if (region !== undefined && !isObj(region)) fail(`${where}: region must be an object`);
  const line = optIndex((region as Obj | undefined)?.startLine, `${where}: region.startLine`);
  if (line === 0) fail(`${where}: region.startLine must be 1 or more`);
  return uri === undefined ? undefined : line ? `${uri}:${line}` : uri;
}

// --- KTAP (Documentation/dev-tools/ktap.rst) and kselftest TAP 13/14. Counts leaf tests only.

type Level = { header: boolean; plan?: number; count: number; name?: string; items: Item[] };
const RESULT = /^(ok|not ok) ([1-9]\d{0,8})(?:$| (?:- )?(.*)$)/;
const DIRECTIVE = /^(SKIP|TODO|XFAIL|TIMEOUT|ERROR)\b\s*(.*)$/i;

function parseKtap(text: string): ReviewReport {
  const levels: Level[] = [];
  let notes: string[] = [];
  let noteChars = 0;
  const open = (depth: number, where: string): Level => {
    if (depth > levels.length) fail(`${where}: indentation skips a level`);
    if (depth >= L.ktapDepth) fail(`${where}: nested deeper than ${L.ktapDepth} levels`);
    return (levels[depth] ??= { header: false, count: 0, items: [] });
  };
  lines(text, 'KTAP').forEach((raw, i) => {
    const where = `KTAP line ${i + 1}`;
    const body = raw.trimStart();
    if (!body) return;
    const indent = raw.length - body.length;
    const structural = /^(KTAP version|TAP version|1\.\.|# Subtest:|ok\b|not ok\b)/.test(body);
    if (!structural) {
      // Diagnostics and test log lines: kept as plain text for the next result.
      if (noteChars < L.detail) notes.push(body.replace(/^#\s?/, ''));
      noteChars += body.length;
      return;
    }
    if (!/^ *$/.test(raw.slice(0, indent)) || indent % 4) fail(`${where}: indentation must be a multiple of 4 spaces`);
    const depth = indent / 4;
    if (depth + 1 < levels.length && !/^(ok|not ok)\b/.test(body)) fail(`${where}: subtest has no result line`);
    const level = open(depth, where);
    let m: RegExpExecArray | null;
    if (/^(KTAP version|TAP version)/.test(body)) {
      if (!/^(KTAP version 1|TAP version 1[34])$/.test(body.trimEnd())) fail(`${where}: unsupported version line`);
      if (level.header || level.count || level.plan !== undefined) fail(`${where}: repeated version line`);
      level.header = true;
    } else if (body.startsWith('1..')) {
      m = /^1\.\.(\d{1,6})$/.exec(body.trimEnd());
      if (!m) fail(`${where}: invalid plan`);
      if (level.plan !== undefined) fail(`${where}: repeated plan`);
      level.plan = Number(m![1]);
    } else if (body.startsWith('# Subtest:')) {
      level.name = body.slice(10).trim();
    } else {
      m = RESULT.exec(body.trimEnd());
      if (!m) fail(`${where}: invalid result line`);
      const [, okWord, num, rest = ''] = m!;
      if (Number(num) !== level.count + 1) fail(`${where}: expected test ${level.count + 1}, found ${num}`);
      level.count++;
      const hash = /(?:^|\s)#/.exec(rest);
      const name = clean(hash ? rest.slice(0, hash.index) : rest, L.title) || `test ${num}`;
      const diag = hash ? rest.slice(hash.index + hash[0].length).trim() : '';
      const dir = DIRECTIVE.exec(diag);
      const word = dir?.[1].toUpperCase();
      const state: State = word === 'SKIP' || word === 'TODO' || word === 'XFAIL' ? 'unscored' : okWord === 'not ok' || word ? 'review' : 'passed';
      const self: Item = { title: name, detail: clean([`${okWord} ${num}${diag ? ` # ${diag}` : ''}`, ...notes].join('\n'), L.detail, false), state };
      notes = [];
      noteChars = 0;
      const child = levels[depth + 1];
      levels.length = depth + 1;
      if (child && child.plan !== undefined && child.count !== child.plan) fail(`${where}: subtest plan says ${child.plan}, found ${child.count}`);
      if (child?.count) {
        for (const item of child.items) item.location = item.location ? `${name}/${item.location}` : name;
        level.items.push(...child.items);
        // A failed parent whose subtests all passed still needs review (for example a suite init failure).
        if (state === 'review' && !child.items.some((it) => it.state === 'review')) level.items.push(self);
      } else level.items.push(self);
    }
  });
  if (levels.length > 1) fail('KTAP: report ends inside a subtest');
  const top = levels[0];
  if (top.plan !== undefined && top.count !== top.plan) fail(`KTAP: plan says ${top.plan}, found ${top.count}`);
  if (top.plan === undefined && !top.count) fail('KTAP: no test results found');
  const out = collector();
  for (const item of top.items) {
    if (item.location) item.location = clean(item.location, L.location);
    out.add(item.state, () => item);
  }
  return out.done('KTAP');
}
