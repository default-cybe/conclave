/**
 * The security-hunt library workflow against scripted sec-* agents (no paid
 * calls, no traffic: the "live" host is a name in scope.yaml that nothing
 * sends to). Design PR 6 (docs/design/SECURITY-MODE.md 3.1, 3.2):
 * - an agreeing refuter without a passing step 7 never yields confirmed;
 * - no grant parks the lead as partial, and the run goes on;
 * - one grant covers two leads on the same target;
 * - a source lead that only the live host can prove switches to web, logged;
 * - roles go by agentType, never a model; memory read first, written last.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { firstUserText, startTestEngine, type RequestBody, type Step, type TestEngine } from '../engine/harness';
import { afterToolResult, svcOf, noHarnesses } from './helpers';
import { tempDir } from '../extensions/_helpers';
import { DEFAULT_WORKFLOWS } from '../../src/workflows/defaults';
import { builtinSkills } from '../../src/extensions/builtin-skills';
import { ReviewNotes } from '../../src/review/notes';
import { SecurityProjects } from '../../src/security/projects';
import { GRANTS_KV, type ScopeGrant } from '../../src/security/scope';
import { SecurityTests } from '../../src/security/tests';
import { TrafficStore, type RawExchange } from '../../src/security/traffic/store';

let t: TestEngine;
let answers: Array<[string, (body: RequestBody) => Step | number | undefined | Promise<Step>]> = [];
const so = (input: Record<string, unknown>) => (body: RequestBody): Step => (afterToolResult(body) ? [{ text: 'done' }] : [{ tool: 'StructuredOutput', input }]);
const done = (): Step => [{ text: 'done' }];

beforeAll(async () => {
  t = await startTestEngine({
    script: [[{ text: 'fallback' }]],
    route: (body) => {
      const first = firstUserText(body);
      for (const [word, fn] of answers) if (first.includes(word)) return fn(body);
      return undefined;
    },
    approve: 'allow',
    overrides: { limits: { maxRetries: 0 } } as never,
  });
  noHarnesses(t.engine);
});
afterAll(async () => t?.close());

const SCOPE = `program: acme
venue: hackerone
in_scope: ["app.acme.example"]
out_of_scope: ["admin.acme.example"]
lab: ["sec-lab-acme"]
rate_limit_rps: 1
request_budget: 40
accounts: ["tenantA (test)", "tenantB (test)"]
no: [dos]
expires: 2099-12-31
`;

function huntFolder(scope = SCOPE) {
  const dir = tempDir('conclave-wf-sechunt-');
  mkdirSync(join(dir, 'targets', 'acme', 'src'), { recursive: true });
  mkdirSync(join(dir, 'findings', 'acme-hunt'), { recursive: true });
  if (scope) writeFileSync(join(dir, 'targets', 'acme', 'scope.yaml'), scope);
  writeFileSync(join(dir, 'targets', 'acme', 'src', 'invoices.ts'), ['export function get(req) {', '  return db.invoice(req.params.id)', '}', 'export function memo(req) {', '  return db.setMemo(req.params.id, req.body.memo)', '}'].join('\n') + '\n');
  return dir;
}

const LEAD1 = { file: 'targets/acme/src/invoices.ts', line: 2, quote: '  return db.invoice(req.params.id)', title: 'Any viewer reads another tenant invoice', class: 'read-authz', invariant: 'An invoice belongs to one tenant', proofPlan: 'tenantA reads a seeded tenantB invoice', priority: 'P1' };
const LEAD2 = { file: 'targets/acme/src/invoices.ts', line: 5, quote: '  return db.setMemo(req.params.id, req.body.memo)', title: 'Any viewer rewrites another tenant memo', class: 'write-authz', invariant: 'Only the owner tenant writes a memo', proofPlan: 'tenantA patches tenantB memo', priority: 'P1' };
const HOLDS = { verdict: 'confirmed', lenses: [{ lens: 'Reachability', vote: 'holds', reason: 'a viewer calls it' }, { lens: 'Boundary rule', vote: 'holds', reason: 'docs say one tenant' }, { lens: 'Downstream check', vote: 'holds', reason: 'no later filter' }], assumptions: [{ text: 'Invoice ids are guessable.', tested: true, how: 'ran: seq ids 7730, 7731' }, { text: 'The live app runs the lab version.', tested: false, how: 'needs the live host' }], note: 'holds on all three lenses' };
const PASS = [1, 2, 3].map((i) => ({ label: `Run ${i} of 3`, detail: 'tenantA got the tenantB canary, 200', pass: true }));
const CONTROLS = [{ label: 'Own object', detail: 'tenantA reads its own, 200', pass: true }, { label: 'Forbidden sibling', detail: '/members 403', pass: true }];

/** Scripted roles. validate(lead title, marker, prompt) answers for the validator and may write RESULT.txt like the real one. */
function roles(dir: string, leads: Array<Record<string, unknown>>, validate: (title: string, marker: string) => Record<string, unknown> | null | Promise<Record<string, unknown>>) {
  let hunts = 0;
  answers = [
    ['Load the hunt memory', so({ known: [], parked: [], notes: 'two tenants' })],
    ['Map the attack surface', so({ guardIdiom: 'requireTenant(req)', roles: ['viewer', 'admin'], carriers: ['invoice memo'], summary: '2 routes skip requireTenant' })],
    // round 1, route 1 finds the leads; every other call finds nothing new
    ['Hunt for leads', (body) => (afterToolResult(body) ? done() : so({ leads: hunts++ === 0 ? leads : [] })(body))],
    ['Sweep target', so({ leads: [], sites: 4, checked: 4, command: 'rg -n "export function"' })],
    ['Pair the ledger primitives', so({ chains: [] })],
    ['Refute this lead', so(HOLDS)],
    [
      'Run the lane oracle',
      async (body) => {
        if (afterToolResult(body)) return done();
        const p = firstUserText(body);
        const marker = /CANARY-[a-z0-9]+/i.exec(p)?.[0] ?? '';
        const title = leads.find((l) => p.includes(String(l.title)))?.title as string;
        const v = await validate(title, marker);
        return v ? so(v)(body) : [{ text: 'could not run it' }];
      },
    ],
    ['Answer the 7-Question Gate', so({ answers: Array.from({ length: 7 }, () => ({ yes: true, why: 'checked' })) })],
    ['Write back the hunt ledger', so({ appended: leads.length, catalogueDiff: '' })],
    ['Draft REPORT.md', done],
  ];
  return {
    result: (marker: string) => {
      writeFileSync(join(dir, 'findings', 'acme-hunt', 'RESULT.txt'), `# run 1 of 3\nGET /api/v2/invoices/inv_b HTTP/1.1\n\n200 ${marker}\n`);
    },
  };
}

/** What HttpSend stores for a proof: requests of tenantA with the marker. Returns their ids, as a validator cites them. */
async function sent(dir: string, marker: string, over: Partial<RawExchange> & { path?: string } = {}, n = 3) {
  const { path = '/api/v2/invoices/inv_b', ...rest } = over;
  const one: RawExchange = { source: 'send', label: 'tenantA', method: 'GET', url: `https://app.acme.example${path}`, requestHeaders: [['Authorization', 'Bearer tenant-a-login-1'], ['X-Canary', marker]], status: 200, responseHeaders: [], ms: 5, ...rest };
  return (await new TrafficStore(dir, join(dir, 'findings', 'acme-traffic')).add(Array.from({ length: n }, () => one))).map((x) => x.id).join(', ');
}
const READ = 'GET /api/v2/invoices/{id}';
const PATCH = 'PATCH /api/v2/invoices/{id}';
/** A proof of a read: three by tenantA, and tenantB at the same address. */
const read = async (dir: string, marker: string, over: Parameters<typeof sent>[2] = {}) => `${await sent(dir, marker, over)}, ${await sent(dir, marker, { ...over, label: 'tenantB' }, 1)}`;
/** A proof of a write: three by tenantA, and the read by tenantB. */
const wrote = async (dir: string, marker: string) => `${await sent(dir, marker, { method: 'PATCH' })}, ${await sent(dir, marker, { label: 'tenantB' }, 1)}`;

async function hunt(dir: string, args: Record<string, unknown>, opts: { unattended?: boolean; security?: boolean } = {}) {
  const svc = svcOf(t.engine);
  // a security session with Same model for all work: the pin, not a model in the script, puts every sec-* role on the mock
  const s = await t.engine.createSession({ cwd: dir, agent: 'security', chat: { sameModel: true, ...(opts.security ? { security: true } : {}) } } as never);
  const run = await svc.wait((await svc.startRun({ name: 'security-hunt', sessionId: s.id, args: { target: 'acme', ...args } }, { unattended: opts.unattended })).id);
  const calls = svc.store.calls(run.id);
  const logs = svc.store.logs(run.id).map((l) => l.text);
  const notices = (t.engine.getMessages(s.id) as unknown as Array<{ kind: string; meta?: Record<string, unknown> }>).filter((m) => m.kind === 'notice' && m.meta?.type);
  return { run, calls, logs, notices, session: s, result: run.result as { leads: Array<{ n: number; status: string; reason: string; proofLane: string }>; laneChanges: unknown[]; grants: { asked: number; granted: string | null; denied: boolean }; stopped?: string; reason?: string } };
}

const grantsOf = (sessionId: string) => (t.engine.repos.kv.get<Record<string, ScopeGrant[]>>(GRANTS_KV, {})[sessionId] ?? []);

test('an agreeing refuter without a passing step 7 never yields confirmed; the oracle with its evidence does', async () => {
  const dir = huntFolder();
  const r = roles(dir, [LEAD1, LEAD2], (title, marker) => {
    // lead 1: every run "passes" by the agent's word, but no RESULT.txt with its marker exists
    if (title === LEAD1.title) return { reproduced: true, runs: PASS, controls: CONTROLS, evidence: 'trust me', result: 'findings/acme-hunt/NONE.txt' };
    r.result(marker);
    return { reproduced: true, runs: PASS, controls: CONTROLS.slice(0, 2), evidence: 'GET ... 200 ' + marker, result: 'findings/acme-hunt/RESULT.txt', on: 'sec-lab-acme' };
  });
  const before = t.requests.length;
  const h = await hunt(dir, { lane: 'source' });
  expect(h.run.error).toBeUndefined();
  expect(h.run.status).toBe('done');
  const byN = Object.fromEntries(h.result.leads.map((l) => [l.n, l]));
  // refuter agreed on both (3 of 3 lenses hold); only the lead whose oracle evidence checks out is confirmed
  expect(byN[1].status).toBe('partial');
  expect(byN[1].reason).toContain('could not be read');
  expect(byN[2].status).toBe('confirmed');
  // lab-only plans: no grant asked, no approval card
  expect(h.result.grants.asked).toBe(0);

  // the finding cards: evidence, votes and the untested assumption; confirmed only on lead 2
  const cards = h.notices.filter((m) => m.meta!.type === 'finding');
  expect(cards.map((c) => c.meta!.state)).toEqual(['partial', 'confirmed']);
  const card = cards[1].meta as { oracle: { runs: unknown[]; result: string }; refuter: { votes: unknown[]; assumptions: Array<{ tested: boolean }> } };
  expect(card.oracle.runs.length).toBe(5);
  expect(card.refuter.votes.length).toBe(3);
  expect(card.refuter.assumptions.filter((a) => !a.tested).length).toBe(1);

  // roles by agentType only, never a model ref; the hunt ran 3 routes per round until 2 dry rounds
  const agents = h.calls.filter((c) => c.kind === 'agent');
  expect(agents.every((c) => c.agentType?.startsWith('sec-'))).toBe(true);
  expect(agents.filter((c) => c.label?.startsWith('hunt r')).length).toBe(9);
  const script = DEFAULT_WORKFLOWS.find((d) => d.file === 'security-hunt.js')!.script;
  // no literal model ref and no tier in any agent() option
  expect(/\b(model|tier|models):\s*['"[]/.test(script)).toBe(false);
  // memory read first, written last: the ledger read and the load agent come before recon; record after every validation
  const seq = (p: (l: string) => boolean) => h.calls.filter((c) => c.label && p(c.label)).map((c) => c.seq);
  expect(Math.max(...seq((l) => l.startsWith('ledger: read')), ...seq((l) => l === 'load'))).toBeLessThan(Math.min(...seq((l) => l === 'recon')));
  expect(Math.min(...seq((l) => l === 'record'))).toBeGreaterThan(Math.max(...seq((l) => l.startsWith('validate lead') || l.startsWith('gate lead'))));
  expect(t.requests.slice(before).some((x) => x.includes('Draft REPORT.md'))).toBe(true);
  // the hub ledger has both, confirmed with its evidence
  const ledger = svcOf(t.engine).store.ledger(h.run.device, dir);
  expect(ledger.length).toBe(2);
  expect(ledger.find((e) => e.finding.startsWith(LEAD2.title))?.evidence).toBe('findings/acme-hunt/RESULT.txt');
});

test('recon evidence starts the sweeps, a P0 is never dropped for a P3, and the ledger carries what a chain pairs on', async () => {
  const dir = huntFolder();
  roles(dir, [{ ...LEAD1, priority: 'P3' }], () => null);
  const swept = { ...LEAD2, priority: 'P0', cwe: 'CWE-862', yields: 'write-other-tenant', needs: ['id-disclosure'] };
  answers.unshift(
    ['Map the attack surface', so({ guardIdiom: 'requireTenant(req)', carriers: ['memo'], summary: 's', triggers: [{ class: 'race-state', evidence: 'invoices.ts:5' }, { class: 'injection', evidence: ' ' }] })],
    ['one hunt class: sibling-gap', so({ leads: [swept], sites: 2, checked: 2, command: 'rg -n "export function"' })],
  );
  const h = await hunt(dir, { lane: 'source', maxLeads: 1 });
  expect(h.run.error).toBeUndefined();
  // sibling-gap always, race-state from its evidence, injection not: it came without any
  expect(h.calls.filter((c) => c.label?.startsWith('sweep ')).map((c) => c.label).sort()).toEqual(['sweep race-state', 'sweep sibling-gap']);
  const r = h.result as unknown as { leads: Array<{ title: string }>; overLimit: Array<{ title: string }>; coverage: Array<{ class: string; sites: number }> };
  expect(r.leads.map((l) => l.title)).toEqual([LEAD2.title]);
  expect(r.overLimit.map((l) => l.title)).toEqual([LEAD1.title]);
  expect(r.coverage.find((c) => c.class === 'sibling-gap')?.sites).toBe(2);
  // the project page reads the sweeps from here
  expect(h.notices.find((m) => m.meta!.type === 'sweep')?.meta!.rows).toContainEqual({ huntClass: 'sibling-gap', sites: 2, checked: 2, leads: 1 });
  const card = h.notices.find((m) => m.meta!.type === 'finding')!.meta!;
  expect([card.cwe, card.huntClass, card.yields, card.needs]).toEqual(['CWE-862', 'sibling-gap', 'write-other-tenant', ['id-disclosure']]);
  const record = t.requests.filter((x) => x.includes('Write back the hunt ledger')).pop() ?? '';
  expect(record).toContain('write-other-tenant');
});

test('args.classes picks the sweeps and unknown ids are named; a sweep that does not answer is not counted as covered', async () => {
  const dir = huntFolder();
  roles(dir, [], () => null);
  answers.unshift(['one hunt class: length-copy', () => [{ text: 'no structured answer' }]]);
  const h = await hunt(dir, { lane: 'source', classes: ['length-copy', 'nope'] });
  expect(h.run.error).toBeUndefined();
  expect(h.calls.filter((c) => c.label?.startsWith('sweep ')).every((c) => c.label === 'sweep length-copy')).toBe(true);
  expect(h.logs.some((l) => l.includes('Unknown hunt classes ignored: nope'))).toBe(true);
  expect((h.result as unknown as { coverage: unknown[] }).coverage).toEqual([{ class: 'length-copy', failed: true }]);
});

test('two usable leads go to the chainer, and what it returns stays a candidate', async () => {
  const dir = huntFolder();
  roles(dir, [LEAD1, LEAD2], () => null);
  answers.unshift(['Pair the ledger primitives', so({ chains: [{ steps: ['a', 'b'], impact: 'reads then writes', unproven: ['ids match'], proofPlan: 'one run' }] })]);
  const h = await hunt(dir, { lane: 'source' });
  expect(h.run.error).toBeUndefined();
  expect((h.result as unknown as { chains: Array<{ state: string }> }).chains.map((c) => c.state)).toEqual(['candidate']);
  expect(h.calls.find((c) => c.label === 'chain')?.agentType).toBe('sec-chainer');
});

test('the hunt-classes skill and the workflow list the same classes, and every primitive is in the catalogue vocabulary', () => {
  const script = DEFAULT_WORKFLOWS.find((d) => d.file === 'security-hunt.js')!.script;
  const body = (name: string) => builtinSkills().find((s) => s.name === name)!.body!;
  const inScript = [...script.matchAll(/^ {2}'([a-z-]+)': \{ when:/gm)].map((m) => m[1]);
  const inSkill = [...body('hunt-classes').matchAll(/^\| ([a-z]+-[a-z-]+|injection) \|/gm)].map((m) => m[1]);
  expect(inScript.length).toBe(46);
  expect(inSkill).toEqual(inScript);
  const words = [.../const PRIMITIVES = \[(.*)\]/.exec(script)![1].matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
  expect(words.length).toBe(20);
  for (const w of words) expect(body('bughunt-catalogue')).toContain('`' + w + '`');
});

test('a RESULT.txt left by an earlier run never confirms a validator that claims passes without running', async () => {
  const dir = huntFolder();
  // run 1: the validator writes RESULT.txt with its marker, as told, but one run fails
  let r = roles(dir, [LEAD1], (_title, marker) => {
    r.result(marker);
    return { reproduced: true, runs: [...PASS.slice(0, 2), { ...PASS[2], pass: false }], controls: CONTROLS, evidence: 'flaky', result: 'findings/acme-hunt/RESULT.txt' };
  });
  const first = await hunt(dir, { lane: 'source' });
  expect(first.result.leads[0].status).toBe('partial');
  // run 2: the validator only says it passed; the old file is still there
  r = roles(dir, [LEAD1], () => ({ reproduced: true, runs: PASS, controls: CONTROLS, evidence: 'trust me', result: 'findings/acme-hunt/RESULT.txt' }));
  const second = await hunt(dir, { lane: 'source' });
  expect(second.run.error).toBeUndefined();
  expect(second.result.leads[0].status).toBe('partial');
  expect(second.result.leads[0].reason).toContain('does not hold the marker');
});

test('a validator that says not reproduced, or points at evidence outside the hunt folder, is never confirmed', async () => {
  const dir = huntFolder();
  const r = roles(dir, [LEAD1, LEAD2], (title, marker) => {
    if (title === LEAD1.title) {
      r.result(marker);
      return { reproduced: false, runs: PASS, controls: CONTROLS, evidence: '200 ' + marker, result: 'findings/acme-hunt/RESULT.txt' };
    }
    // a transcript elsewhere holds the marker from the prompt
    writeFileSync(join(dir, 'transcript.log'), 'prompt: seed ' + marker);
    return { reproduced: true, runs: PASS, controls: CONTROLS, evidence: '200 ' + marker, result: 'findings/acme-hunt/../../transcript.log' };
  });
  const h = await hunt(dir, { lane: 'source' });
  expect(h.run.error).toBeUndefined();
  expect(h.result.leads.map((l) => l.status)).toEqual(['partial', 'partial']);
  expect(h.result.leads[0].reason).toContain('did not report it reproduced');
  expect(h.result.leads[1].reason).toContain('is not in findings/acme-hunt');
});

test('a variant proved on the web lane without a live host stops at preflight', async () => {
  roles(huntFolder(), [], () => null);
  const h = await hunt(huntFolder(), { lane: 'variant', fix: 'abc123', proofLane: 'web' });
  expect(h.run.error).toBeUndefined();
  expect(h.result.stopped).toBe('preflight');
  expect(h.result.reason).toContain('needs args.url or args.hosts');
  expect(h.calls.some((c) => c.kind === 'agent')).toBe(false);
});

test('a refuter that agrees and a validator that returns nothing: partial, never confirmed', async () => {
  const dir = huntFolder();
  roles(dir, [LEAD1], () => null);
  const h = await hunt(dir, { lane: 'source' });
  expect(h.run.status).toBe('done');
  expect(h.result.leads[0].status).toBe('partial');
  expect(h.notices.find((m) => m.meta!.type === 'finding')?.meta!.state).toBe('partial');
});

test('no grant parks the lead as partial; an unattended run goes on and stays lab-only', async () => {
  const dir = huntFolder();
  roles(dir, [LEAD1, LEAD2], () => {
    throw new Error('the validator must not run without a grant');
  });
  const h = await hunt(dir, { lane: 'web', url: 'https://app.acme.example' }, { unattended: true });
  expect(h.run.error).toBeUndefined();
  expect(h.run.status).toBe('done');
  expect(h.result.leads.map((l) => l.status)).toEqual(['partial', 'partial']);
  expect(h.result.leads.every((l) => l.reason === 'no approval grant for the live host')).toBe(true);
  expect(h.result.grants).toEqual({ asked: 1, granted: null, denied: true });
  expect(h.calls.some((c) => c.label?.startsWith('validate lead'))).toBe(false);
  expect(h.logs.some((l) => l.includes('an unattended run never gets one'))).toBe(true);
  expect(grantsOf(h.session.id)).toEqual([]);
});

test('one grant covers two leads on the target; it is capped by the scope and stored for the scope guard', async () => {
  const dir = huntFolder();
  const r = roles(dir, [{ ...LEAD1, entry: READ }, { ...LEAD2, entry: PATCH }], async (title, marker) => {
    r.result(marker);
    return { reproduced: true, runs: PASS, controls: CONTROLS, evidence: '200 ' + marker, result: 'findings/acme-hunt/RESULT.txt', pairs: await (title === LEAD1.title ? read : wrote)(dir, marker), requests: 6, on: 'app.acme.example' };
  });
  const approvals = t.approvals.length;
  const sentBefore = t.requests.length;
  const h = await hunt(dir, { lane: 'web', url: 'https://app.acme.example' });
  expect(h.run.error).toBeUndefined();
  // a live host names no version: without this the gate parks every web finding
  expect(t.requests.slice(sentBefore).some((q) => q.includes('7-Question Gate') && q.includes('what runs there is the shipped version'))).toBe(true);
  const asks = t.approvals.slice(approvals).filter((a) => a.includes('grant live requests to'));
  expect(asks.length).toBe(1);
  // the SecurityGrant card (session/grants.ts) names hosts, accounts, budget and rate, expiry and the scope file
  // the hunt's question is the card's reason
  expect(asks[0]).toContain('needs the live host');
  expect(asks[0]).toContain('app.acme.example');
  expect(asks[0]).toContain('tenantA (test)');
  expect(asks[0]).toContain('40 requests, 1 per second');
  expect(asks[0]).toContain('in 24 hours');
  expect(asks[0]).toContain('targets/acme/scope.yaml');
  expect(h.calls.filter((c) => c.label?.startsWith('validate lead')).length).toBe(2);
  expect(h.logs.some((l) => /Grant grant_\w+ covers lead 2/.test(l))).toBe(true);
  expect(h.result.leads.map((l) => l.status)).toEqual(['confirmed', 'confirmed']);
  const g = grantsOf(h.session.id);
  expect(g.length).toBe(1);
  expect(g[0].hosts).toEqual(['app.acme.example']);
  // pinned, so the egress gateway checks paths against the approved scope
  expect(g[0].scope?.program).toBe('acme');
  expect(g[0].requestBudget).toBe(40);
  expect(g[0].expiresAt - g[0].issuedAt).toBeLessThanOrEqual(24 * 3_600_000);
});

test('the web lane tests by family inside the budget, tests late routes, and records what was tested', async () => {
  const dir = huntFolder(SCOPE.replace(/request_budget: \d+/, 'request_budget: 200'));
  const r = roles(dir, [], () => null);
  const route = 'GET /api/v2/invoices/{id}';
  const nothing = { tests: [], leads: [], routes: [], requests: 2 };
  answers.unshift(
    // roles() knows only the hunters' leads, and this one comes from a live tester
    ['Run the lane oracle', async (body) => {
      if (afterToolResult(body)) return done();
      const marker = /CANARY-[a-z0-9]+/i.exec(firstUserText(body))![0];
      r.result(marker);
      return so({ reproduced: true, runs: PASS, controls: CONTROLS, evidence: '200 ' + marker, result: 'findings/acme-hunt/RESULT.txt', pairs: await read(dir, marker), requests: 6 })(body);
    }],
    ['one attack family: access', (body) => {
      if (afterToolResult(body)) return done();
      if (firstUserText(body).includes('/api/v1/export')) return so({ ...nothing, tests: [{ entry: 'GET /api/v1/export', weakness: 'missing-auth', result: 'blocked', evidence: 'login wall' }] })(body);
      return so({
        tests: [{ entry: route, weakness: 'sibling-gap', role: 'tenantA', result: 'lead', evidence: 'x3: 200 with tenantB data' }, { entry: 'GET /api/v2/members', weakness: 'missing-auth', result: 'clean', evidence: 'x4: 403' }],
        leads: [{ ...LEAD1, file: route, line: 1, weakness: 'sibling-gap', role: 'tenantA', entry: route }],
        routes: [{ entry: 'GET /api/v1/export', where: 'a link in x2' }],
        requests: 9,
      })(body);
    }],
    ['for one attack family', so(nothing)],
  );
  const [approvals, requests] = [t.approvals.length, t.requests.length];
  const h = await hunt(dir, { lane: 'web', url: 'https://app.acme.example' }, { security: true });
  expect(h.run.error).toBeUndefined();
  // one card before the first live request, and it covers the proof too
  expect(t.approvals.slice(approvals).filter((a) => a.includes('grant live requests to'))).toHaveLength(1);
  const testers = h.calls.filter((c) => c.agentType === 'sec-tester').map((c) => c.label!);
  // no chat endpoint was seen, so no llm tester; the late route got a second round
  expect(testers).not.toContain('live llm');
  expect(testers).toEqual(expect.arrayContaining(['live access', 'live session', 'live access r2']));
  // all shares of round 1 together stay inside 60% of the budget
  const each = Number(/Your share is (\d+) requests/.exec(t.requests.slice(requests).find((x) => x.includes('Live test of target acme'))!)![1]);
  expect(each).toBeGreaterThan(0);
  expect(each * testers.filter((l) => !l.endsWith(' r2')).length).toBeLessThanOrEqual(120);
  expect(h.result.leads).toMatchObject([{ status: 'confirmed', proofLane: 'web' }]);
  // the tester's guess became the oracle's answer, and clean and blocked tests are kept
  const project = new SecurityProjects(t.engine.repos.db, 'owner').ofSession(h.session.id)!;
  const rows = new SecurityTests(t.engine.repos.db, 'owner', project.id).tests().map((x) => [x.entry, x.role, x.result]);
  expect(rows).toHaveLength(3);
  expect(rows).toEqual(expect.arrayContaining([[route, 'tenantA', 'vulnerable'], ['GET /api/v2/members', '', 'clean'], ['GET /api/v1/export', '', 'blocked']]));
  expect(h.notices.some((m) => m.meta!.type === 'surface' && JSON.stringify(m.meta!.entries).includes('/api/v1/export'))).toBe(true);
});

test('a refused proof rules nothing out, a confirmed lead is not overwritten, and two bugs on one route are both proved', async () => {
  const dir = huntFolder(SCOPE.replace(/request_budget: \d+/, 'request_budget: 200'));
  const r = roles(dir, [], () => null);
  const route = PATCH;
  const at = { file: route, line: 1, entry: route, role: 'tenantA' };
  const leads = [
    { ...LEAD1, ...at, weakness: 'sibling-gap' },
    { ...LEAD2, ...at, weakness: 'sibling-gap' },
    // the same class and place as the first, another weakness
    { ...LEAD1, ...at, title: 'Two saves at once keep both', weakness: 'race-state' },
  ];
  const failed = (list: typeof PASS) => list.map((x) => ({ ...x, pass: false }));
  answers.unshift(
    ['Run the lane oracle', async (body) => {
      if (afterToolResult(body)) return done();
      const p = firstUserText(body);
      const marker = /CANARY-[a-z0-9]+/i.exec(p)![0];
      r.result(marker);
      const base = { evidence: marker, result: 'findings/acme-hunt/RESULT.txt', pairs: await wrote(dir, marker) };
      if (p.includes(LEAD1.title)) return so({ ...base, reproduced: true, runs: PASS, controls: CONTROLS })(body);
      // the second: the guard answered. The third: the gateway refused everything, the controls too
      return so({ ...base, reproduced: false, runs: failed(PASS), controls: p.includes(LEAD2.title) ? CONTROLS : failed(CONTROLS) })(body);
    }],
    ['one attack family: access', so({ tests: [], leads, routes: [], requests: 3 })],
    ['for one attack family', so({ tests: [], leads: [], routes: [], requests: 1 })],
  );
  const h = await hunt(dir, { lane: 'web', url: 'https://app.acme.example' }, { security: true });
  expect(h.run.error).toBeUndefined();
  expect(h.result.leads.map((l) => l.status)).toEqual(['confirmed', 'refuted', 'partial']);
  expect(h.result.leads[2].reason).toContain('nothing is ruled out');
  const project = new SecurityProjects(t.engine.repos.db, 'owner').ofSession(h.session.id)!;
  expect(new SecurityTests(t.engine.repos.db, 'owner', project.id).tests().map((x) => [x.entry, x.weakness, x.result])).toEqual([[route, 'sibling-gap', 'vulnerable']]);
});

test("a web proof counts only with three requests the hub recorded in this run, with the marker, on the lead's route and as its role", async () => {
  const prove = async (cite: (dir: string, marker: string) => Promise<string>, lead: Record<string, unknown> = { ...LEAD1, entry: READ, role: 'tenantA' }, route?: string, scope?: string) => {
    const dir = huntFolder(scope);
    const r = roles(dir, [lead], async (_title, marker) => {
      r.result(marker);
      return { reproduced: true, runs: PASS, controls: CONTROLS, evidence: '200 ' + marker, result: 'findings/acme-hunt/RESULT.txt', pairs: await cite(dir, marker), requests: 2, ...(route ? { route } : {}) };
    });
    const h = await hunt(dir, { lane: 'web', url: 'https://app.acme.example' });
    expect(h.run.error).toBeUndefined();
    return { ...h.result.leads[0], dir };
  };
  const good = await prove(read);
  expect([good.status, good.reason]).toEqual(['confirmed', expect.any(String)]);
  // the ways a lead writes its route, and the address the app has it at
  const at = (path: string, over: Parameters<typeof sent>[2] = {}) => (d: string, m: string) => read(d, m, { path, ...over });
  const real: Array<[string, Parameters<typeof prove>[0], string, string?]> = [
    ['GET /api/invoices/{id}', at('/app/api/invoices/9'), 'base path'],
    ['GET /files/{path...}', at('/files/a/b'), 'catch-all'],
    ['get /files/*', at('/files/a/b'), 'star'],
    ['GET /invoices/[id]/file-{name}', at('/invoices/7/file-x'), 'other parameters'],
    ['GET, POST /admin', at('/admin'), 'two methods'],
    ['ANY /admin', at('/admin'), 'any method'],
    ['GET /users/alice', at('/users/bob'), 'an object by name', 'GET /users/{name}'],
    ['Query.invoice', at('/graphql', { method: 'POST', requestBody: '{"query":"{ invoice(id: 2) { total } }"}' }), 'GraphQL'],
  ];
  for (const [entry, cite, name, route] of real) {
    const lead = await prove(cite, { ...LEAD1, entry, role: 'tenantA' }, route);
    expect([name, lead.status, lead.reason]).toEqual([name, 'confirmed', expect.any(String)]);
  }
  // labels with a space in them are two accounts
  const spaced = SCOPE.replace('"tenantA (test)", "tenantB (test)"', '"Tenant A", "Tenant B"');
  const label = (a: string, b: string) => async (d: string, m: string) => `${await sent(d, m, { label: a })}, ${await sent(d, m, { label: b }, 1)}`;
  expect((await prove(label('Tenant A', 'Tenant B'), { ...LEAD1, entry: READ, role: 'Tenant A' }, undefined, spaced)).status).toBe('confirmed');
  expect((await prove(label('Tenant B', 'Tenant A'), { ...LEAD1, entry: READ, role: 'Tenant A' }, undefined, spaced)).status).toBe('partial');
  // the store drops its oldest, so the cited ones are kept with the finding
  const kept = readdirSync(join(good.dir, 'findings', 'acme-hunt')).find((n) => n.endsWith('-exchanges.jsonl'))!;
  expect(readFileSync(join(good.dir, 'findings', 'acme-hunt', kept), 'utf8').trim().split('\n')).toHaveLength(4);
  const short = 'the hub recorded 0 of 3 successful requests';
  type Case = [string, Parameters<typeof prove>[0], string, Record<string, unknown>?, string?];
  const cases: Case[] = [
    ['two requests', (d, m) => sent(d, m, {}, 2), 'recorded 2 of 3'],
    ['ids that do not exist', async () => 'x7, x8, x9', short],
    ['an earlier run', (d, m) => sent(d, m, { at: '2020-01-01T00:00:00.000Z' }), short],
    ['no answer', (d, m) => sent(d, m, { status: 0 }), short],
    ['refused', (d, m) => sent(d, m, { status: 403 }), short],
    ['another route', (d, m) => sent(d, m, { path: '/api/v2/members' }), short],
    ['another method', (d, m) => sent(d, m, { method: 'POST' }), short],
    ['another role', (d, m) => sent(d, m, { label: 'tenantB' }), short],
    ["another lead's marker", (d) => sent(d, 'CANARY-other'), short],
    ['an imported HAR', (d, m) => sent(d, m, { source: 'har' }), short],
    ['a file of pairs', async () => 'findings/acme-hunt/RESULT.txt', 'no stored exchange is cited'],
    ['one request copied twice', async (d, m) => {
      const id = await sent(d, m, {}, 1);
      const file = join(d, 'findings', 'acme-traffic', 'exchanges.jsonl');
      writeFileSync(file, readFileSync(file, 'utf8').repeat(3));
      return id;
    }, 'recorded 1 of 3'],
    ['sent to the login', (d, m) => sent(d, m, { status: 302, responseHeaders: [['Location', '/login']] }), short],
    ['an error with 200', (d, m) => sent(d, m, { responseBody: '{"error":"not yours"}' }), short],
    ['its own object', async (d, m) => `${await sent(d, m)}, ${await sent(d, m, { label: 'tenantB', path: '/api/v2/invoices/inv_other' }, 1)}`, 'at the same address for only 0 of 3'],
    ['a template that opens the whole route', (d, m) => read(d, m, { path: '/users/bob' }), short, { ...LEAD1, entry: 'GET /api/v2/invoices', role: 'tenantA' }, 'GET /{a}/{b}/{c}'],
    ['a write read back by nobody signed in', async (d, m) => `${await sent(d, m, { method: 'PATCH' })}, ${await sent(d, m, { label: undefined, requestHeaders: [['X-Canary', m]] }, 1)}`, 'no read by the other account', { ...LEAD2, entry: PATCH, role: 'tenantA' }],
    ['a write nobody read back', (d, m) => sent(d, m, { method: 'PATCH' }), 'no read by the other account', { ...LEAD2, entry: PATCH, role: 'tenantA' }],
    ['a lead with no route', sent, 'names no route', LEAD1],
  ];
  for (const [name, cite, why, lead, route] of cases) {
    const bad = await prove(cite, lead, route);
    expect([name, bad.status, bad.reason]).toEqual([name, 'partial', expect.stringContaining(why)]);
  }
}, 120_000);

test('two parameters of one route are two bugs, and a copy of one is not a third', async () => {
  const dir = huntFolder(SCOPE.replace(/request_budget: \d+/, 'request_budget: 200'));
  roles(dir, [], () => null);
  const sqli = { ...LEAD1, class: 'injection', cwe: 'CWE-89', file: 'GET /search', line: 1, entry: 'GET /search', weakness: 'injection' };
  answers.unshift(
    ['one attack family: input', so({ tests: [], leads: [{ ...sqli, param: 'q', title: 'SQL in q' }, { ...sqli, param: 'sort', title: 'SQL in sort' }, { ...sqli, param: 'Q', title: 'Query text reaches SQL' }], routes: [], requests: 3 })],
    ['for one attack family', so({ tests: [], leads: [], routes: [], requests: 1 })],
  );
  const h = await hunt(dir, { lane: 'web', url: 'https://app.acme.example' }, { security: true });
  expect(h.run.error).toBeUndefined();
  expect(h.result.leads.map((l) => (l as unknown as { title: string }).title)).toEqual(['SQL in q', 'SQL in sort']);
});

test('copies of one web bug take one place under the limit, an untested assumption is no failed control, and each lead keeps its own evidence', async () => {
  const dir = huntFolder(SCOPE.replace(/request_budget: \d+/, 'request_budget: 200'));
  // another tester's copy, a hunter's copy that cites the traffic file, and a second bug less serious than all three
  const route = 'GET /api/v2/invoices/{id}';
  const bug = { ...LEAD1, cwe: 'CWE-639', role: 'tenantA' };
  const copies = [
    { ...bug, file: route, line: 1, entry: route, weakness: 'sibling-gap' },
    { ...bug, file: route, line: 1, entry: 'GET /api/v2/invoices/:id', weakness: 'object-binding', title: 'Invoice by id skips the tenant' },
  ];
  const other = { ...LEAD2, entry: 'PATCH /api/v2/invoices/{id}', priority: 'P2' };
  const r = roles(dir, [{ ...bug, file: 'findings/acme-traffic/exchanges.jsonl', line: 97, entry: route, title: 'Hunter saw it too' }, other], () => null);
  const files: string[] = [];
  answers.unshift(
    ['Run the lane oracle', async (body) => {
      if (afterToolResult(body)) return done();
      const p = firstUserText(body);
      const marker = /CANARY-[a-z0-9]+/i.exec(p)![0];
      const file = /findings\/acme-hunt\/lead-\w+-RESULT\.txt/.exec(p)![0];
      files.push(file);
      writeFileSync(join(dir, file), `200 ${marker}\n`);
      // the full path, as agents give it
      return so({ reproduced: true, runs: PASS, controls: CONTROLS, assumptions: [{ text: 'The live app runs the lab version.', state: 'untested', how: 'no docker here' }], evidence: '200 ' + marker, result: join(dir, file), pairs: await (p.includes(LEAD2.title) ? wrote : read)(dir, marker) })(body);
    }],
    ['Write back the hunt ledger', so({ appended: 2, catalogueDiff: '+ a new class' })],
    ['one attack family: access', so({ tests: [], leads: copies, routes: [], requests: 3 })],
    ['for one attack family', so({ tests: [], leads: [], routes: [], requests: 1 })],
  );
  const asked: string[] = [];
  const off = t.engine.bus.on((e) => {
    if (e.type !== 'question.asked') return;
    const q = e.question.questions[0].question;
    asked.push(q);
    queueMicrotask(() => t.engine.answerQuestion(e.question.id, { [q]: 'Not now' }));
  });
  const h = await hunt(dir, { lane: 'web', url: 'https://app.acme.example', maxLeads: 2 }, { security: true });
  off();
  expect(h.run.error).toBeUndefined();
  expect(h.result.leads.map((l) => [(l as unknown as { where: string }).where, l.status])).toEqual([[route + ':1', 'confirmed'], [other.entry + ':1', 'confirmed']]);
  expect(new Set(files).size).toBe(2);
  // the question about the catalogue holds up no report
  const at = (label: string) => h.calls.find((c) => c.label?.startsWith(label))!.seq;
  expect(asked).toHaveLength(1);
  expect(at('ask: ')).toBeGreaterThan(at('report lead 2'));
});

test('a finding dismissed on the desk is not reported again, and a fixed one that is back is', async () => {
  const dir = huntFolder();
  roles(dir, [LEAD1, LEAD2], () => null);
  const first = await hunt(dir, { lane: 'source' }, { security: true });
  const desk = new ReviewNotes(t.engine.repos.db);
  const rows = desk.list('owner', { sessionId: first.session.id }).items;
  const close = (title: string, status: string) => {
    const row = rows.find((x) => x.title === title)!;
    desk.save('owner', row.id, { note: '', fix: '', revision: row.revision, status, statusReason: 'by design' });
  };
  close(LEAD1.title, 'dismissed');
  close(LEAD2.title, 'fixed');
  roles(dir, [LEAD1, LEAD2], () => null);
  const again = await hunt(dir, { lane: 'source' }, { security: true });
  expect(again.run.error).toBeUndefined();
  expect(again.result.leads.map((l) => (l as unknown as { title: string }).title)).toEqual([LEAD2.title]);
  expect(again.logs.some((l) => l.includes('the owner dismissed') && l.includes('by design'))).toBe(true);
  expect(again.logs).toContain(`Back after a fix: ${LEAD2.title}`);
});

test('no grant, or a source hunt: no tester runs', async () => {
  const dir = huntFolder();
  roles(dir, [], () => null);
  const denied = await hunt(dir, { lane: 'web', url: 'https://app.acme.example' }, { unattended: true });
  const source = await hunt(dir, { lane: 'source', url: 'https://app.acme.example' });
  for (const h of [denied, source]) {
    expect(h.run.error).toBeUndefined();
    expect(h.calls.some((c) => c.agentType === 'sec-tester')).toBe(false);
  }
});

test('a source lead only the live host can prove switches to the web lane, logged and shown', async () => {
  const dir = huntFolder();
  const r = roles(dir, [{ ...LEAD1, needsLive: true }], (_title, marker) => {
    r.result(marker);
    return { reproduced: true, runs: PASS, controls: CONTROLS, evidence: '200 ' + marker, result: 'findings/acme-hunt/RESULT.txt', pairs: 'findings/acme-hunt/pairs.har', requests: 4 };
  });
  const h = await hunt(dir, { lane: 'source', url: 'https://app.acme.example' });
  expect(h.run.error).toBeUndefined();
  expect(h.logs.some((l) => l.startsWith('Lane: source -> web for the proof of lead 1'))).toBe(true);
  expect(h.result.laneChanges).toEqual([{ lead: 1, from: 'source', to: 'web', why: 'only the live host can prove it' }]);
  expect(h.notices.some((m) => m.meta!.type === 'lane' && m.meta!.to === 'web')).toBe(true);
  expect(h.result.leads[0].proofLane).toBe('web');
  expect(h.result.grants.asked).toBe(1);
  // the validator was told the live host and the grant's budget, not the lab
  const validate = t.requests.filter((x) => x.includes('Run the lane oracle')).pop() ?? '';
  expect(validate).toContain('Web black-box: in-scope hosts https://app.acme.example only');
  expect(readFileSync(join(dir, 'findings', 'acme-hunt', 'RESULT.txt'), 'utf8')).toContain('CANARY-');
});

test('lib.notice: a finding card sent as confirmed without 3 passing oracle runs shows partial', async () => {
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: huntFolder() });
  const run = await svc.wait((await svc.startRun({ sessionId: s.id, script: `export const meta = { name: 'n', description: 'x', runtime: 'conclave' }
await lib.notice('finding', 'a', { n: 1, title: 'votes only', state: 'confirmed', refuter: { votes: [] } })
await lib.notice('finding', 'b', { n: 2, title: 'two runs', state: 'confirmed', oracle: { runs: [{ pass: true }, { pass: true }] } })
await lib.notice('finding', 'c', { n: 3, title: 'ran', state: 'confirmed', oracle: { runs: [{ pass: true }, { pass: true }, { pass: true }] } })
return 1` })).id);
  expect(run.error).toBeUndefined();
  const states = (t.engine.getMessages(s.id) as unknown as Array<{ meta?: Record<string, unknown> }>).filter((m) => m.meta?.type === 'finding').map((m) => m.meta!.state);
  expect(states).toEqual(['partial', 'partial', 'confirmed']);
});

test('preflight stops on a missing scope file, a host outside in_scope, and an expired scope', async () => {
  roles(huntFolder(), [], () => null);
  const missing = await hunt(huntFolder(''), { lane: 'source' });
  expect(missing.result.stopped).toBe('preflight');
  expect(missing.result.reason).toContain('does not exist');
  const outside = await hunt(huntFolder(), { lane: 'web', url: 'https://admin.acme.example' });
  expect(outside.result.reason).toContain('not in in_scope');
  const expired = await hunt(huntFolder(SCOPE.replace('2099-12-31', '2020-01-01')), { lane: 'source' });
  expect(expired.result.reason).toContain('expired on 2020-01-01');
  // nothing ran past preflight
  for (const h of [missing, outside, expired]) expect(h.calls.some((c) => c.kind === 'agent')).toBe(false);
});
