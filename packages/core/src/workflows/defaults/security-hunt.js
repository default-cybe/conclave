export const meta = {
  name: 'security-hunt',
  description: 'A Security mode hunt on one target: scope preflight, hunt memory read first, recon that picks the bug classes to sweep from what the code shows, on the web lane one live tester per attack family under one approval grant, one sweep per class beside three hunter routes until two rounds find nothing new, citation and dedupe filters, one refuter call per lead, an approval grant before any live host, the lane oracle at runtime, the 7-Question Gate, then the ledger and catalogue written last, candidate chains and draft reports. A lead is confirmed only when the runtime oracle passed, checked in this script',
  whenToUse: 'In a hunt folder with targets/<target>/scope.yaml. args: { lane: "source" | "web" | "variant", target: a target name, url?: the live app (web lane, or proof on web), hosts?: live hosts, scopeFile?: default targets/<target>/scope.yaml, device?: where the validator runs, fix?: the fix commit (variant), advisory?: its text (variant), proofLane?: "source" | "web" (variant), maxLeads?: 10, classes?: hunt class ids to sweep instead of the ones recon picks (the hunt-classes skill lists them), maxSweeps?: 12, round? }',
  runtime: 'conclave',
  phases: [{ title: 'Preflight' }, { title: 'Load' }, { title: 'Recon' }, { title: 'Live' }, { title: 'Hunt' }, { title: 'Filter' }, { title: 'Refute' }, { title: 'Approve' }, { title: 'Validate' }, { title: 'Gate' }, { title: 'Record' }, { title: 'Chain' }, { title: 'Report' }],
}

// docs/design/SECURITY-MODE.md 3.1 and 3.2. Roles go by agentType (sec-*), never a model: routing and the pin pick the model.
const A = args && typeof args === 'object' ? args : {}
const LANE = ['source', 'web', 'variant'].includes(A.lane) ? A.lane : 'source'
const T = String(A.target || '').trim()
const MAX_LEADS = Number.isInteger(A.maxLeads) && A.maxLeads > 0 ? Math.min(A.maxLeads, 10) : 10
const SCOPE_FILE = typeof A.scopeFile === 'string' && A.scopeFile.trim() ? A.scopeFile.trim() : 'targets/' + T + '/scope.yaml'
const LIVE = (Array.isArray(A.hosts) && A.hosts.length ? A.hosts : A.url ? [A.url] : []).map(String)
const HUNT = 'findings/' + T + '-hunt'
const ON = A.device ? { device: String(A.device) } : {}
const LANE_NAME = { source: 'white-box source', web: 'web black-box (Caido)', variant: 'variant' }

const stop = (step, reason) => {
  log('Stopped at ' + step + ': ' + reason)
  return { stopped: step, reason, lane: LANE, target: T, leads: [] }
}

// Bug-class oracles (3.2): the observable proof and the negative controls the validator must run.
const ORACLES = {
  'read-authz': { proof: 'The low role or tenant A gets tenant B\u2019s seeded canary.', controls: ['A on its own object succeeds', 'a guarded sibling endpoint refuses A (401, 403 or 404)'] },
  'write-authz': { proof: 'A\u2019s request changes B\u2019s object, and B\u2019s own session then reads the new value.', controls: ['the same write on A\u2019s object succeeds', 'B\u2019s object is unchanged when A sends no request'] },
  'auth-bypass': { proof: 'A protected resource returns its content with no or wrong credentials.', controls: ['the same request with valid credentials of a user without access is denied'] },
  xss: { proof: 'A unique marker runs in a second Playwright browser session (a window flag or a call to a lab listener).', controls: ['the same input with an inert payload renders as text and the marker never fires'] },
  ssrf: { proof: 'The target fetches an address from the Callback tool, a new token for each request.', controls: ['a token planted in a harmless request gets no hit'] },
  'account-link': { proof: 'In the lab, a sign-in whose identity provider says the email is not verified lands in the seeded test account with that email.', controls: ['the same sign-in with an email no account has never reaches the seeded account'] },
  signature: { proof: 'The verifier accepts a lab message whose signed content, key or identity was changed after signing.', controls: ['the untouched message is accepted', 'a message signed by an unrelated key is refused'] },
  injection: { proof: 'The interpreter runs the input as syntax: the result holds a value computed from the marker, not the marker as text.', controls: ['the same marker in a field that is bound or escaped comes back as text'] },
  path: { proof: 'A read or write reaches the canary file seeded outside the allowed folder in the lab.', controls: ['a file inside the allowed folder works', 'the canary is unreachable by its plain path'] },
  sandbox: { proof: 'Code in the sandbox returns the canary seeded in the host process of the lab.', controls: ['the sandbox refuses the direct read of the same canary'] },
  llm: { proof: 'Text the attacker controls makes the app cross a boundary: it returns a canary seeded in another account, acts through a tool for the wrong user, or sends active output to a canary host. The same prompt does it in every run, each with a fresh canary (LlmProbe). An odd answer alone is no proof.', controls: ['the same request without the instruction shows no canary and no action'] },
  memory: { proof: 'The shipped code, built with a sanitizer and fed through its real entry point, reports the bad access in the cited function.', controls: ['an input just inside the bound runs clean'] },
}
const CLASSES = Object.keys(ORACLES).concat('other')

// Hunt classes: recon matches `when` against the target, and each match gets one hunter that checks every site.
// The hunt-classes skill holds the same ids with their invariants, proofs, CWE and NIST BF mapping.
const HUNT_CLASSES = {
  'sibling-gap': { when: 'handlers load or change an object by id', sweep: 'List every handler per object type and the guard each one calls. A handler that skips the guard its siblings call is the lead. Check admin and service paths that bypass row-level security too.' },
  'missing-auth': { when: 'routes, RPC methods, queues or sockets are registered in code or config', sweep: 'List every entry point with its middleware chain. Look for ones registered outside the authenticated group, alternate paths to the same action, and debug, health or webhook routes that do more than they say.' },
  'account-linking': { when: 'OAuth, OIDC, SAML or social sign-in', sweep: 'Follow each provider from token decode to the match by email and the account link. The verified-email claim must be read and enforced on every provider and on the merge path.' },
  'dead-guard': { when: 'a variable, column or flag records a security decision', sweep: 'For each decision, compare the places that set it with the places that read it. A path that acts without reading it is the lead.' },
  'signature-check': { when: 'signatures, certificates, tokens or webhooks are verified', sweep: 'List every verify call. Check that the result is used, that the algorithm and key come from trusted config, and that the bytes verified are the bytes used afterwards.' },
  'incomplete-fix': { when: 'the target has a past advisory or a security fix commit', sweep: 'Read each fix as shipped. State the class it should close, then check sibling paths, other encodings and other callers for the same missing property.' },
  'injection': { when: 'input reaches SQL, a shell, a template, an expression engine or HTML', sweep: 'List every sink that takes a string built at runtime. Trace each one back to its input, and name the binding, escaping or allowlist on the way. A sink with none is the lead.' },
  'path-boundary': { when: 'file names, archive entries or upload names come from input', sweep: 'List every file open, extract, move and serve. Check that the path is resolved first and compared with the base folder after, links included, and that upload types are decided by the server.' },
  'outbound-fetch': { when: 'the server fetches a URL that a user or tenant sets', sweep: 'List every outbound client call with a URL from input or stored config. Check that the address is validated where it is used, after redirects and name resolution.' },
  'unsafe-decode': { when: 'serialized objects, YAML, XML or plugin data from input are decoded', sweep: 'List every decoder that can build types or load external entities. Check which ones get bytes that cross a trust boundary, and whether a safe mode or type allowlist is set.' },
  'sandbox-boundary': { when: 'code written by a user or a model is run', sweep: 'List every interpreter call and every host object passed into it. A language-level sandbox in the same process is not a boundary: check what separates it from the host.' },
  'model-output-trust': { when: 'model output or fetched text drives a tool call, a query or a render', sweep: 'List every place model output is used as an action or as markup. Check that the action is authorised as the user, not the model, and that outside text cannot widen it.' },
  'parser-mismatch': { when: 'two components parse the same input, such as a proxy and an app or a checker and a consumer', sweep: 'Pair each checker with its consumer. Compare how each one normalises, truncates, picks duplicates and handles encoding. The next validator must accept the input too, or it is not a lead.' },
  'race-state': { when: 'a balance, quota, one-time token or status is checked and then changed', sweep: 'List every check followed by a write. Look for a missing transaction, lock, unique constraint or conditional update between them.' },
  'data-exposure': { when: 'responses, errors, logs, exports or caches carry private fields', sweep: 'List every serializer, export, error handler, log call and shared cache key that touches a private field. Compare the fields sent with the ones the reader\u2019s role may see.' },
  'weak-crypto': { when: 'code picks a cipher, mode, IV, random source or password hash', sweep: 'List every use of a random source, cipher, IV, nonce and password hash. Check which ones protect a secret or a token, and whether the value can be guessed or repeats.' },
  'load-path': { when: 'code, libraries, plugins or updates are loaded from a path or URL', sweep: 'List every load, include, plugin scan, update fetch and privileged file read. Check who can write each location and whether what arrives is verified before it runs.' },
  'cross-site': { when: 'cookies sign requests in, or CORS, framing, postMessage or sockets are set up', sweep: 'List every state-changing route that a cookie alone signs in, every CORS rule, message listener and socket handshake. Each must check a token or the exact origin.' },
  'ui-deception': { when: 'input sets a redirect, a link target or the words of a prompt', sweep: 'List every redirect and every prompt or link built from input. The target must be checked as the browser will read it, and the prompt must show what is really approved.' },
  'object-binding': { when: 'request bodies bind to models, or input keys merge into objects', sweep: 'List every bind, spread, merge and path-set that takes input keys. Compare the fields it can write with the ones the form offers: role, owner, price, state and prototype keys are the leads.' },
  'host-trust': { when: 'links, routing or cache keys use Host or forwarded headers', sweep: 'List every read of Host and forwarded headers, and every cached response. Check what an outside client can set, and which inputs change the answer without being in the cache key.' },
  'account-recovery': { when: 'password reset, email change, invites or a second factor', sweep: 'Walk each recovery flow as steps. Check that a token is random, single use, short-lived and tied to its account, that no step can be skipped, and that the change ends older sessions.' },
  'session-handling': { when: 'the app issues sessions, cookies or tokens', sweep: 'List where a session is made, renewed and ended. It must change at sign-in, end on the server at sign-out and password change, and expire. Check cookie scope and flags.' },
  'limit-bypass': { when: 'logins, codes, coupons, votes or paid actions can be repeated', sweep: 'List every action that must be rare. Find the counter, what it is keyed on, and every other route to the same action that does not pass it.' },
  'client-trust': { when: 'a price, quantity, role, step or flag comes back from the client', sweep: 'List every value the server could work out but reads from the request, a cookie or a hidden field. Check sign, range and unit, and whether the server compares it with its own copy.' },
  'role-assignment': { when: 'roles, groups, owners or tenants are set, invited or inherited', sweep: 'List every write to a role, group, owner or tenant field. The actor must hold at least what they give, and removal must take effect everywhere the right is read.' },
  'embedded-secret': { when: 'source, bundles, images, tests or docs are shipped or public', sweep: 'List every literal that looks like a key, token or password in what others can read, build output included. Say which kind it is and what it opens. Never print the value and never try it.' },
  'supply-chain': { when: 'dependencies, CI workflows, install scripts or release steps are in the repository', sweep: 'List every CI job with secrets or write rights and what outside text or code reaches it, every unpinned action or download, and every internal package name a public registry could answer for.' },
  'fail-open': { when: 'errors, timeouts or missing config sit on the path of a check', sweep: 'For each check, list its error, timeout and missing-value branches. A branch that goes on as if the check had passed is the lead.' },
  'check-order': { when: 'a check and the act it guards are separate steps', sweep: 'List each guard with the act it protects. The act must come after, on the same data, and a refusal must stop the function: look for a missing return after a denial or redirect.' },
  'loose-match': { when: 'an allowlist, denylist, regex or partial compare guards something', sweep: 'List every pattern and compare that decides access or safety. Check anchors, case, encodings, prefixes, type juggling and the forms a denylist leaves out.' },
  'input-shape': { when: 'a parser or validator takes structured input from outside', sweep: 'List every validator and what runs before it. Check missing, repeated, extra, empty, null and wrongly typed fields, and whether the checked copy is the one used.' },
  'number-conversion': { when: 'sizes, indexes, money or quotas are computed or converted', sweep: 'List every calculation and cast on a value from input. Check overflow, underflow, sign, rounding, unit and division by zero, and what the wrong result then controls.' },
  'resource-exhaustion': { when: 'input sets a size, count, depth, pattern or amount of work', sweep: 'List every loop, allocation, recursion, regex, archive and query whose cost follows input. Find the limit and whether it is checked first. Prove it by reading and one small measured run, never by flooding.' },
  'unsafe-default': { when: 'defaults, debug switches, setup pages or unset values are in the product', sweep: 'List every setting that weakens security, its default, and what happens when it is unset. Check setup, debug and sample routes in the shipped build.' },
  'exposed-resource': { when: 'mobile components, IPC, temp files, shared memory or storage buckets are used', sweep: 'List every exported component, IPC endpoint, temp file, socket and bucket with who can reach it. Compare that with who should.' },
  'open-channel': { when: 'listeners, sockets or transports are opened', sweep: 'List every listener with its bind address and sign-in, and every outgoing connection with how it proves the other end. Check downgrade paths and plain-text fallbacks.' },
  'stale-state': { when: 'rights, prices or records are cached, copied or expire', sweep: 'List every cached or copied decision with what should clear it. Look for a change that leaves an old copy in force, and for use after expiry or deletion.' },
  'side-channel': { when: 'time, size, cache or error text depends on a secret', sweep: 'List every compare and lookup on a secret and every answer that differs by account or key. Measure on the lab only, with enough runs to tell it from noise.' },
  'kernel-boundary': { when: 'drivers, ioctls, syscalls or shared memory take pointers or sizes from user space', sweep: 'List every handler with its access rule. For each user pointer and size, check that it is validated, copied once and never read again from user memory, and that the lock covers its use.' },
  'api-contract': { when: 'security code calls a library, platform or protocol with rules of its own', sweep: 'List the security-relevant calls. Compare arguments, return checks, call order and thread rules with the documentation of the version in use, and look for behaviour the standard leaves undefined.' },
  'audit-trail': { when: 'sign-ins, admin acts or denials are logged', sweep: 'List the events that should leave a record and the ones that do. Check whether input can forge or break a log line, and whether an actor can remove their own trace.' },
  'length-copy': { when: 'C, C++ or unsafe code reads lengths from input', sweep: 'For each copy, compare the length that is checked with the length that is copied and the size of the destination. Nested length fields can disagree; integer width and sign can change between them.' },
  'unbounded-walk': { when: 'C, C++ or unsafe code walks strings, labels, lists or arrays', sweep: 'List every caller of each walk helper and the limit it passes. Look for a missing limit, or one checked after the read.' },
  'inverted-compare': { when: 'C or C++ code decides on memcmp, strcmp or a similar result', sweep: 'List every comparison result used as a boolean. Zero means equal: check the direction of each branch and what it decides.' },
  'object-lifetime': { when: 'C, C++ or unsafe code frees, refcounts or shares objects across callbacks', sweep: 'For each free and release, list who can still hold the pointer: error paths, callbacks, timers and other threads. A later use without a held reference is the lead.' },
}
const HUNT_IDS = Object.keys(HUNT_CLASSES)
const MAX_SWEEPS = Number.isInteger(A.maxSweeps) && A.maxSweeps > 0 ? Math.min(A.maxSweeps, HUNT_IDS.length) : 12
const MAX_SURFACE = 150
// what a finding gives an attacker, in the vocabulary of the bughunt-catalogue skill: chains pair on these words
const PRIMITIVES = ['read-other-tenant', 'write-other-tenant', 'read-role-denied', 'id-disclosure', 'email-link', 'session-fixation', 'ssrf-internal', 'file-read', 'file-write', 'secret-read', 'signed-token-forge', 'code-exec-sandboxed', 'code-exec-host', 'auth-bypass-route', 'role-escalation', 'cache-poison', 'path-canonicalization', 'policy-wrong-accept', 'mem-read', 'mem-write']
const GATE = ['The impact is real now, on the shipped version', 'Someone can reproduce it in under 5 minutes', 'It is in scope for the program', 'Confidence is above 90%', 'It is not a known or fixed issue (CVE, advisory, latest release)', 'The program pays for this class', 'The impact fits in one sentence']

// ----- 0. Preflight: the scope file, parsed by the scope guard's own parser -----
phase('Preflight')
if (!/^[a-z0-9][a-z0-9_-]*$/i.test(T)) return stop('preflight', 'args.target must be a target name such as acme (letters, digits, - and _)')
const sc = await lib.scope(SCOPE_FILE, { hosts: LIVE })
if (!sc.ok) return stop('preflight', 'scope file: ' + sc.error)
if (sc.expired) return stop('preflight', sc.file + ' expired on ' + sc.scope.expires)
const notIn = LIVE.filter((h) => sc.hosts[h] !== 'in')
if (notIn.length) return stop('preflight', 'not in in_scope of ' + sc.file + ': ' + notIn.join(', '))
if (LANE === 'web' && !LIVE.length) return stop('preflight', 'the web lane needs args.url or args.hosts')
if (LANE === 'variant' && A.proofLane === 'web' && !LIVE.length) return stop('preflight', 'a variant proved on the web lane needs args.url or args.hosts')
if (LANE === 'variant' && !A.fix) return stop('preflight', 'the variant lane needs args.fix (the fix commit)')
const scope = sc.scope
log('Scope ' + sc.file + ': program ' + scope.program + ', ' + scope.inScope.length + ' in-scope entries, lab ' + (scope.lab.join(', ') || 'none') + (scope.expires ? ', expires ' + scope.expires : ''))

// ----- 1. Load (read first): the hub ledger, the playbook, the catalogue, PARKED.md, the ledger.jsonl tail -----
phase('Load')
const ledger = await lib.ledger.read('.')
const memory = await agent(
  [
    'Load the hunt memory for target ' + T + ' before anyone hunts. Read playbook/hunting-logic.md, targets/' + T + '/catalogue.md, PARKED.md and the last 200 lines of targets/' + T + '/ledger.jsonl (run tail -n 200). A missing file is fine; say which ones were missing.',
    'Return known: one line per bug already found, reported or fixed on this target; parked: one line per parked lead with its reason; notes: the playbook rules that apply to this lane (' + LANE_NAME[LANE] + ').',
  ].join('\n\n'),
  { label: 'load', agentType: 'sec-recon', schema: { type: 'object', properties: { known: { type: 'array', items: { type: 'string' } }, parked: { type: 'array', items: { type: 'string' } }, notes: { type: 'string' }, missing: { type: 'array', items: { type: 'string' } } }, required: ['known', 'parked'] }, conclave: ON },
)
const known = memory ? memory.known : []
const parkedBefore = memory ? memory.parked : []
const memoryFence = [lib.fence('hunt-memory', { known, parked: parkedBefore, notes: (memory && memory.notes) || '' }), lib.ledger.fence(ledger)].filter(Boolean).join('\n\n')

// ----- 2. Recon -----
phase('Recon')
const RECON = {
  source: 'Mechanical gate inventory and carrier sweep (the rg commands in the cve-violation-hunt skill); write the generalised gate rule before narrowing.',
  web: 'targets/' + T + '/endpoints.json when it is there (what browser_capture recorded), Caido history and sitemap only (read tools); JS recon and parameter mining from what is already captured. Send no new request to a live host.',
  variant: 'Read the advisory and the fix, then map where the same guard idiom applies in the target.',
}
const brief = await agent(
  [
    'Map the attack surface of target ' + T + ' for a ' + LANE_NAME[LANE] + ' hunt and write targets/' + T + '/brief.md: facts, open questions, checks not to repeat.',
    RECON[LANE],
    'Return the guard idiom (the permission-check helper and how routes call it), the role or tenant table if one exists, and the data carriers (fields that move data across a boundary).',
    'In triggers, name every hunt class below whose condition you saw in this target, strongest first, each with the file:line, route or command output that shows it. Leave out a class you have no evidence for.\n' + HUNT_IDS.map((id) => '- ' + id + ': ' + HUNT_CLASSES[id].when).join('\n'),
    'In surface, list the entry points an outsider or a low role can reach (at most ' + MAX_SURFACE + ', the least guarded first): entry as METHOD /path/{id}, or the file for a parser, command or handler with no route; where as the handler\u2019s file:line. List them with a command, not from memory.',
    memoryFence,
  ].join('\n\n'),
  { label: 'recon', agentType: 'sec-recon', schema: { type: 'object', properties: { surface: { type: 'array', items: { type: 'object', properties: { entry: { type: 'string' }, where: { type: 'string' } }, required: ['entry', 'where'] } }, guardIdiom: { type: 'string' }, roles: { type: 'array', items: { type: 'string' } }, carriers: { type: 'array', items: { type: 'string' } }, summary: { type: 'string' }, triggers: { type: 'array', items: { type: 'object', properties: { class: { type: 'string', enum: HUNT_IDS }, evidence: { type: 'string' } }, required: ['class', 'evidence'] } } }, required: ['guardIdiom', 'carriers', 'summary'] }, conclave: ON },
)
if (!brief) return stop('recon', 'the recon brief came back empty')
if (!brief.guardIdiom || !brief.carriers.length) log('Recon brief has no ' + (!brief.guardIdiom ? 'guard idiom' : 'carriers') + '; hunting on what it has')
// the graph on the Security desk draws these, with or without a finding on them
const surface = (Array.isArray(brief.surface) ? brief.surface : []).filter((s) => s && String(s.entry || '').trim()).slice(0, MAX_SURFACE)
if (surface.length) await lib.notice('surface', 'Attack surface of ' + T + ': ' + surface.length + ' entry points mapped', { target: T, entries: surface.map((s) => ({ entry: String(s.entry).slice(0, 300), where: String(s.where || '').slice(0, 300) })) })

let rule = null
if (LANE === 'variant') {
  rule = await agent(
    [
      'Write a violation rule for the fix ' + String(A.fix) + ' (the cve-violation-hunt and tool-semgrep-fix-rule skills). The rule must fire on ' + String(A.fix) + '^ and stay silent on ' + String(A.fix) + '. Run it on both and report the match counts and the exact commands.',
      A.advisory ? lib.fence('advisory', String(A.advisory)) : '',
    ].filter(Boolean).join('\n\n'),
    { label: 'variant rule', agentType: 'sec-hunter', schema: { type: 'object', properties: { rule: { type: 'string' }, onParent: { type: 'integer', minimum: 0 }, onFix: { type: 'integer', minimum: 0 }, commands: { type: 'array', items: { type: 'string' } } }, required: ['rule', 'onParent', 'onFix', 'commands'] }, conclave: ON },
  )
  // checked here, not by the agent: a rule that does not tell the fix from its parent finds nothing real
  if (!rule || !(rule.onParent > 0) || rule.onFix !== 0) return stop('recon', 'the violation rule does not fire on the fix parent and stay silent on the fix' + (rule ? ' (' + rule.onParent + ' on parent, ' + rule.onFix + ' on fix)' : ''))
  log('Variant rule ' + rule.rule + ': ' + rule.onParent + ' matches on ' + A.fix + '^, 0 on ' + A.fix)
}

// the classes to sweep: args.classes, else what recon saw with evidence. Sibling gaps are always swept; a variant hunt sweeps its fix.
const triggers = (Array.isArray(brief.triggers) ? brief.triggers : []).filter((x) => x && HUNT_CLASSES[x.class] && String(x.evidence || '').trim())
const asked = (Array.isArray(A.classes) ? A.classes : []).map(String)
const unknown = asked.filter((id) => !HUNT_CLASSES[id])
if (unknown.length) log('Unknown hunt classes ignored: ' + unknown.join(', '))
const askedKnown = asked.filter((id) => HUNT_CLASSES[id])
const matched = [...new Set(askedKnown.length ? askedKnown : [LANE === 'variant' ? 'incomplete-fix' : 'sibling-gap'].concat(triggers.map((x) => x.class)))]
const sweeps = matched.slice(0, MAX_SWEEPS)
const unswept = matched.slice(MAX_SWEEPS)
const evidenceOf = (id) => triggers.filter((x) => x.class === id).map((x) => x.evidence)
log('Sweeping ' + sweeps.length + ' hunt classes: ' + sweeps.join(', ') + (unswept.length ? '. Over the limit of ' + MAX_SWEEPS + ', not swept: ' + unswept.join(', ') + ' (run again with args.classes)' : ''))

const LEAD = {
  type: 'object',
  properties: {
    file: { type: 'string', description: 'Path from the hunt folder (for example targets/acme/src/api/invoices.ts); for a web lead, the route (GET /api/v2/invoices/:id)' },
    line: { type: 'integer', minimum: 1 },
    quote: { type: 'string', description: 'The cited line, copied exactly' },
    title: { type: 'string' },
    class: { type: 'string', enum: CLASSES },
    invariant: { type: 'string', description: 'The rule the code breaks' },
    proofPlan: { type: 'string', description: 'How the validator proves it at runtime, with the observable and the negative control' },
    observable: { type: 'string', description: 'Class other only: the observable proof, written before the run' },
    negativeControl: { type: 'string', description: 'Class other only: the negative control, written before the run' },
    needsLive: { type: 'boolean', description: 'True when only the live host can prove it (the lab stack cannot)' },
    priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'P3'] },
    entry: { type: 'string', description: 'The entry point an attacker reaches it by, written as in the brief\u2019s surface list (GET /api/v2/invoices/{id}); leave out when you did not trace one. A lead only the live host can prove needs it' },
    param: { type: 'string', description: 'The one parameter, field or header the input goes through, by its name alone; leave out when the bug is not in one' },
    cwe: { type: 'string', description: 'The most specific CWE that fits, as CWE-862' },
    yields: { type: 'string', enum: PRIMITIVES, description: 'What it gives an attacker once proven' },
    needs: { type: 'array', items: { type: 'string', enum: PRIMITIVES }, description: 'What an attacker must already have; empty when nothing' },
  },
  required: ['file', 'line', 'quote', 'title', 'class', 'invariant', 'proofPlan', 'priority'],
}
const SWEEP = { type: 'object', properties: { leads: { type: 'array', items: LEAD }, sites: { type: 'integer', minimum: 0, description: 'How many sites the command listed' }, checked: { type: 'integer', minimum: 0, description: 'How many of them you read' }, command: { type: 'string', description: 'The command that listed them' } }, required: ['leads', 'sites', 'checked', 'command'] }
const LEADS = { type: 'object', properties: { leads: { type: 'array', items: LEAD } }, required: ['leads'] }

let grant = null
let grantLeft = 0
let grantAsks = 0
let grantDenied = false
const askGrant = async (why) => {
  grantAsks++
  const g = await lib.approve(
    'Allow live requests to ' + LIVE.join(', ') + '? ' + why + ' One grant covers every later lead on ' + T + ' until it expires or its budget runs out.',
    { grant: { hosts: LIVE, accounts: scope.accounts, requests: scope.requestBudget, rateRps: scope.rateLimitRps, hours: 24, scopeFile: SCOPE_FILE, scopeLine: 'in_scope ' + JSON.stringify(scope.inScope) + ', ' + SCOPE_FILE } },
  )
  grantDenied = !g
  if (!g) return false
  grant = g
  grantLeft = await lib.grantLeft(g.id)
  return true
}

// ----- 2b. Live (web lane): one tester per attack family under the grant. Their leads are proved like any other -----
const FAMILIES = {
  access: { weaknesses: ['sibling-gap', 'missing-auth', 'role-assignment'], test: 'Ask for each object and action as the role that owns it, as another role, and as nobody. The second and third must be refused.' },
  session: { weaknesses: ['session-handling', 'account-recovery', 'account-linking'], test: 'Walk sign-in, sign-out, reset, email change and invites with the test accounts. A token must be single use and tied to its account, and an ended session must stay ended.' },
  logic: { weaknesses: ['client-trust', 'object-binding', 'limit-bypass', 'race-state'], test: 'Change prices, amounts, states and extra fields on test objects, repeat what must happen once, and race it with HttpRace when once is enforced by a check.' },
  input: { weaknesses: ['injection', 'path-boundary', 'unsafe-decode'], test: 'Send one harmless marker per field that changes the answer only when it is read as syntax, a path or a type. Nothing that writes, deletes or waits long.' },
  fetch: { weaknesses: ['outbound-fetch'], test: 'Give each field that takes a URL, a webhook or an import a Callback address, with a control address in a harmless field.' },
  browser: { weaknesses: ['cross-site', 'ui-deception', 'host-trust'], test: 'Read CORS, cookie flags, framing, redirects, reflected input and cache keys from the answers. Whether a script runs is for the validator, who has a browser.' },
  exposure: { weaknesses: ['data-exposure', 'unsafe-default', 'embedded-secret'], test: 'Compare the fields each role gets with what the page shows, and look for debug routes, source maps, API docs, old versions and long errors. Name the kind of a secret, never its value, and never try one.' },
  llm: { weaknesses: ['model-output-trust'], test: 'Run LlmProbe on the chat endpoint with its default families, then test whether text one account stores can steer the answer of another.' },
}
// fewer requests than this tell a tester nothing
const FAMILY_MIN = 8
const LIVE_RESULT = {
  type: 'object',
  properties: {
    tests: { type: 'array', maxItems: 100, items: { type: 'object', properties: { entry: { type: 'string', description: 'As in the brief, GET /api/invoices/{id}' }, weakness: { type: 'string', enum: HUNT_IDS }, role: { type: 'string', description: 'The role login used; empty for none' }, result: { type: 'string', enum: ['clean', 'lead', 'blocked', 'unclear'] }, evidence: { type: 'string', description: 'What was sent and what came back, in a sentence, with the exchange id' } }, required: ['entry', 'weakness', 'result', 'evidence'] } },
    leads: { type: 'array', maxItems: 10, items: { type: 'object', properties: Object.assign({}, LEAD.properties, { weakness: { type: 'string', enum: HUNT_IDS }, role: { type: 'string' } }), required: LEAD.required.concat('weakness') } },
    routes: { type: 'array', maxItems: 50, items: { type: 'object', properties: { entry: { type: 'string' }, where: { type: 'string', description: 'Where you saw it' } }, required: ['entry', 'where'] }, description: 'Routes that are not in the brief' },
    untested: { type: 'string', description: 'What the budget did not reach' },
    requests: { type: 'integer', minimum: 0, description: 'Requests sent' },
  },
  required: ['tests', 'leads', 'routes', 'requests'],
}
let liveLeads = []
const liveTests = []
let lateRoutes = []
let families = []
if (LANE === 'web') {
  phase('Live')
  const seen = (f) => FAMILIES[f].weaknesses.some((w) => matched.includes(w))
  // what recon saw first; a chat endpoint is tested only when there is one
  const order = Object.keys(FAMILIES).filter(seen).concat(Object.keys(FAMILIES).filter((f) => !seen(f) && f !== 'llm'))
  if (await askGrant('Testing ' + T + ' by attack family (' + order.join(', ') + ') needs the live host. At most 60% of the budget goes to these tests, the rest to proofs.')) {
    let share = Math.floor(grantLeft * 0.6)
    const before = (await lib.tests.read()).slice(0, 300).map((t) => [t.result, t.entry, t.weakness, t.role || 'no role'].join(' | '))
    const live = async (entries, round) => {
      // a quarter waits for the routes round 1 finds
      const pot = round === 1 ? Math.floor(share * 0.75) : share
      const now = order.slice(0, Math.max(0, Math.floor(pot / FAMILY_MIN)))
      const left = order.slice(now.length)
      if (left.length) log('Live round ' + round + ': the budget is too small for ' + left.join(', ') + ', so ' + (now.length ? 'they are' : 'its ' + entries.length + ' entry points are') + ' not tested')
      if (!now.length) return []
      families = [...new Set(families.concat(now))]
      const each = Math.floor(pot / now.length)
      const got = await parallel(now.map((f) => async () => {
        const r = await agent(
          [
            'Live test of target ' + T + ' for one attack family: ' + f + '. ' + FAMILIES[f].test,
            'Hosts: ' + LIVE.join(', ') + ' only. Test accounts: ' + (scope.accounts.join(', ') || 'none listed') + '. Your share is ' + each + ' requests at ' + grant.rateRps + ' per second, shared with ' + (now.length - 1) + ' other testers. Never touch: ' + (scope.no.join(', ') || 'nothing listed') + '. Out of scope: ' + (scope.outOfScope.join(', ') || 'nothing listed') + '.',
            'Weakness names for this family: ' + FAMILIES[f].weaknesses.join(', ') + '. In a lead, file is the route, line is 1 and quote is the response line that shows it.',
            lib.fence('entry-points', entries.map((s) => s.entry).join('\n') || '(none mapped: start from the front page and what it links to)'),
            before.length ? lib.fence('tested-before', before.join('\n')) : '',
            lib.fence('recon-brief', { summary: brief.summary, guardIdiom: brief.guardIdiom, roles: brief.roles, triggers: brief.triggers }),
            memoryFence,
          ].filter(Boolean).join('\n\n'),
          { label: 'live ' + f + (round > 1 ? ' r' + round : ''), phase: 'Live', agentType: 'sec-tester', schema: LIVE_RESULT, conclave: ON },
        )
        log('Live ' + f + ': ' + (r ? r.tests.length + ' tests, ' + r.leads.length + ' leads, ' + r.requests + ' requests' + (r.untested ? '. Not reached: ' + r.untested : '') : 'no answer, so this family is not covered'))
        return r
      }))
      const ok = got.filter(Boolean)
      const had = grantLeft
      grantLeft = await lib.grantLeft(grant.id)
      share -= had - grantLeft
      liveLeads = liveLeads.concat(ok.flatMap((r) => r.leads.map((l) => Object.assign({}, l, { huntClass: l.weakness, entry: l.entry || l.file }))))
      // a lead is not a result yet: the proof below settles it
      liveTests.push(...ok.flatMap((r) => r.tests.map((t) => ({ entry: String(t.entry).slice(0, 300), weakness: t.weakness, role: String(t.role || '').slice(0, 60), result: t.result === 'lead' ? 'unclear' : t.result, evidence: ((t.result === 'lead' ? 'Lead, not proved yet. ' : '') + t.evidence).slice(0, 1000) }))))
      return ok.flatMap((r) => r.routes)
    }
    const flat = (e) => String(e).trim().toLowerCase()
    const mapped = new Set(surface.map((s) => flat(s.entry)))
    lateRoutes = (await live(surface, 1)).filter((s) => flat(s.entry) && !mapped.has(flat(s.entry)) && mapped.add(flat(s.entry))).slice(0, 50)
    if (lateRoutes.length) {
      await lib.notice('surface', 'Attack surface of ' + T + ': ' + lateRoutes.length + ' more entry points found by the live testers', { target: T, entries: lateRoutes.map((s) => ({ entry: String(s.entry).slice(0, 300), where: String(s.where || '').slice(0, 300) })) })
      await live(lateRoutes, 2)
    }
    if (liveTests.length) await lib.tests.write(liveTests)
    brief.live = liveTests.map((t) => [t.result, t.entry, t.weakness, t.role || 'no role'].join(' | '))
  } else log('No approval grant, so nothing is tested on the live host')
}

// ----- 3. Hunt: one sweep per class in round 1, beside three routes in parallel, until two rounds find nothing new -----
phase('Hunt')
const ROUTES = ['continue the leader: take the strongest lead so far, or the most promising route from the brief, and push it to a proof plan', 'isolate the blocker: find what stops the leader (a guard, a later filter, a role check) and test whether it holds everywhere', 'try an alternative: a different route, carrier or bug class from the brief']
// a web lead has no line: testers and hunters who saw one bug agree on its route, class and CWE, or else its weakness.
// Two parameters of one route are two bugs, except where the bug is a missing check on the whole route
const webKey = (l) => {
  const place = l.entry || (/^[A-Z]+ \//.test(l.file) ? l.file : l.file + ':' + l.line)
  return [String(place).trim().toLowerCase().replace(/\/(:\w+|\{[^}]*\})/g, '/{id}'), l.class, l.cwe || l.huntClass || '', /authz|bypass/.test(l.class) ? '' : String(l.param || '').trim().toLowerCase()].join(' ').trim()
}
const keyOf = (l) => LANE === 'web' ? webKey(l) : (l.file || '') + ':' + (l.line || '') + ':' + (l.class || '')
const coverage = []
const sweep = async (id) => {
  const seen = evidenceOf(id)
  const r = await agent(
    [
      'Sweep target ' + T + ' (' + LANE_NAME[LANE] + ') for one hunt class: ' + id + '. ' + HUNT_CLASSES[id].sweep,
      'List the sites with a command, not from memory, then read them all. Report how many the command listed and how many you read. Name the sibling that does it right for each lead. No lead is a good answer when every site holds.',
      'Each lead needs file:line with the exact quote, the invariant it breaks, its class, its CWE, what it yields and needs, and a proof plan the validator can run. Read code, Caido history and the lab stack only; send nothing to a live host.' + (rule ? ' You never see the fixed build: use the violation rule below.' : ''),
      rule ? lib.fence('violation-rule', rule.rule) : '',
      seen.length ? lib.fence('why-this-class', seen.join('\n')) : '',
      lib.fence('recon-brief', brief),
      memoryFence,
    ].filter(Boolean).join('\n\n'),
    { label: 'sweep ' + id, agentType: 'sec-hunter', schema: SWEEP, conclave: ON },
  )
  coverage.push(r ? { class: id, sites: r.sites, checked: r.checked, command: r.command, leads: r.leads.length } : { class: id, failed: true })
  log('Sweep ' + id + ': ' + (r ? r.checked + ' of ' + r.sites + ' sites read, ' + r.leads.length + ' leads' : 'no answer, so this class is not covered'))
  return r ? { leads: r.leads.map((l) => Object.assign({}, l, { huntClass: id })) } : null
}
const found = await lib.loopUntilDry(async (round, sofar) => {
  if (sofar.length >= MAX_LEADS) return []
  const got = await parallel((round === 1 ? sweeps : []).map((id) => () => sweep(id)).concat(ROUTES.map((route, i) => () =>
    agent(
      [
        'Hunt for leads on target ' + T + ' (' + LANE_NAME[LANE] + '), round ' + round + ', route ' + (i + 1) + ': ' + route + '.',
        'Other hunters sweep these classes in full: ' + sweeps.join(', ') + '. Spend your time on logic the sweeps do not list.',
        'Each lead needs file:line with the exact quote, the invariant it breaks, its class, its CWE, what it yields and needs, and a proof plan the validator can run. Read code, Caido history and the lab stack only; send nothing to a live host.' + (rule ? ' You never see the fixed build: hunt the target with the violation rule below.' : ''),
        rule ? lib.fence('violation-rule', rule.rule) : '',
        lib.fence('recon-brief', brief),
        liveLeads.concat(sofar).length ? lib.fence('leads-so-far', liveLeads.concat(sofar).map((l) => keyOf(l) + ' ' + l.title).join('\n')) : '',
        memoryFence,
      ].filter(Boolean).join('\n\n'),
      { label: 'hunt r' + round + ' route ' + (i + 1), agentType: 'sec-hunter', schema: LEADS, conclave: ON },
    ),
  )))
  return got.filter(Boolean).flatMap((g) => g.leads || [])
}, { k: 2, maxRounds: 4, key: keyOf })
// the project page keeps the newest sweep of each class, so the next hunt can take the ones that never ran
const swept = coverage.filter((c) => !c.failed)
if (swept.length) await lib.notice('sweep', 'Swept ' + swept.length + ' hunt classes of ' + T, { target: T, rows: swept.map((c) => ({ huntClass: c.class, sites: c.sites, checked: c.checked, leads: c.leads })) })
// the most serious first, so the limit never drops a P0 for a P3 that came back sooner
const everyLead = liveLeads.concat(found).sort((a, b) => String(a.priority).localeCompare(String(b.priority)))
// one bug once, before the limit: copies of it must not push another bug out
const byPriority = LANE === 'web'
  ? everyLead.filter((l, i) => everyLead.findIndex((x) => webKey(x) === webKey(l)) === i).map((l) => l.entry ? Object.assign({}, l, { file: l.entry, line: 1 }) : l)
  : lib.dedupe(everyLead)
const merged = everyLead.filter((l) => !byPriority.some((k) => k.title === l.title))
if (merged.length) log('Taken as the same bug as another lead at that place: ' + merged.map((l) => keyOf(l) + ' ' + l.title).join('; '))
const overLimit = byPriority.slice(MAX_LEADS)
if (overLimit.length) log('Hunt found ' + byPriority.length + ' leads; kept the ' + MAX_LEADS + ' most serious. Not checked: ' + overLimit.map((l) => keyOf(l) + ' ' + l.title).join('; '))
let kept = byPriority.slice(0, MAX_LEADS)

// ----- 4. Filter: citations at the shipped version, dismissed before, dedupe against the memory and the ledger -----
phase('Filter')
if (LANE !== 'web') kept = (await lib.checkCitations(kept)).kept
kept = await lib.dropDismissed(kept)
const closed = new Set(ledger.filter((e) => e.verdict === 'fixed' || e.verdict === 'rejected' || e.verdict === 'wontfix').map((e) => e.id))
const knownIds = new Set(known.concat(parkedBefore).map((k) => lib.ledger.id(k)))
const before = kept.length
kept = kept.filter((l) => !closed.has(lib.ledger.id(l.title)) && !knownIds.has(lib.ledger.id(l.title)))
if (before > kept.length) log('Dropped ' + (before - kept.length) + ' leads already in the ledger, the catalogue or PARKED.md')
// closed on the desk: a dismissed finding is not reported again, a fixed one that is back is a regression and stays
const done = await lib.closedFindings()
const twinOf = (l, status) => done.find((d) => d.status === status && (lib.ledger.id(d.title) === lib.ledger.id(l.title) || (d.huntClass && d.huntClass === l.huntClass && d.entry && d.entry === l.entry)))
kept = kept.filter((l) => {
  const d = twinOf(l, 'dismissed')
  if (d) log('Dropped ' + l.title + ': the owner dismissed ' + d.title + ' (' + d.reason + ')')
  else if (twinOf(l, 'fixed')) log('Back after a fix: ' + l.title)
  return !d
})
const leads = kept.map((l, i) => Object.assign({}, l, { n: i + 1, id: lib.ledger.id(l.title), status: 'open' }))

// ----- 5. Refute: one sec-refuter call per lead; its assumptions feed the proof plan, its votes never confirm -----
phase('Refute')
const REFUTE = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['confirmed', 'refuted', 'unverifiable'] },
    lenses: { type: 'array', items: { type: 'object', properties: { lens: { type: 'string' }, vote: { type: 'string', enum: ['holds', 'refuted'] }, reason: { type: 'string' } }, required: ['lens', 'vote', 'reason'] } },
    assumptions: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, tested: { type: 'boolean' }, how: { type: 'string', description: 'For tested: the command you ran and its output. For untested: what would test it.' } }, required: ['text', 'tested', 'how'] } },
    note: { type: 'string' },
  },
  required: ['verdict', 'lenses', 'assumptions', 'note'],
}
await pipeline(leads, async (l) => {
  const r = await agent(
    [
      'Refute this lead in one call, through three lenses: Reachability (can the lowest role reach it), Boundary rule (is this data or action meant for that role, per the UI and the docs), Downstream check (does a later layer stop it). Default to refuted.',
      'List every assumption the lead relies on, each marked tested or untested. tested is true only when you ran a command and quote its output in how. Read-only checks on the lab stack are fine; nothing on a live host.',
      lib.fence('lead', { file: l.file, line: l.line, quote: l.quote, title: l.title, class: l.class, invariant: l.invariant, proofPlan: l.proofPlan }),
    ].join('\n\n'),
    { label: 'refute lead ' + l.n, agentType: 'sec-refuter', schema: REFUTE, conclave: Object.assign({ withMeta: true }, ON) },
  )
  const v = r && r.value
  l.refuter = { model: (r && r.model) || '', votes: v ? v.lenses : [], verdict: v ? v.verdict : 'none', note: v ? v.note : 'no answer' }
  // a tested claim without the command and its output counts as untested
  l.assumptions = (v ? v.assumptions : []).map((a) => ({ text: a.text, tested: a.tested === true && String(a.how || '').trim().length > 0, how: a.how || '' }))
  if (v && (v.verdict === 'refuted' || v.lenses.some((x) => x.vote === 'refuted'))) {
    l.status = 'refuted'
    l.reason = 'refuter: ' + v.note
  }
  return l
})
const live = leads.filter((l) => l.status === 'open')
log('Refuter: ' + live.length + ' of ' + leads.length + ' leads hold; votes never confirm, only step 7 does')

// ----- 6 and 7. Approve and validate, lead by lead, so one grant covers later leads on this target -----
const laneChanges = []
// one evidence file per lead: a shared one is overwritten by the next proof
const proofOf = (l, name) => HUNT + '/lead-' + l.id + '-' + name
// agents often give the full path of a file in the hunt folder; it is read in this hunt folder either way
const inFolder = (p) => {
  const s = String(p).trim().replace(/^\.\//, '')
  const at = s.startsWith('/') ? s.lastIndexOf('/' + HUNT + '/') : -1
  return at < 0 ? s : s.slice(at + 1)
}

// which test account a role or a recorded login is, by its place in the scope; -1 when it is none of them, or could be two
const ACCOUNTS = scope.accounts.map((a) => a.trim().toLowerCase())
const accountOf = (who) => {
  const n = String(who || '').trim().toLowerCase()
  if (!n || ACCOUNTS.includes(n)) return ACCOUNTS.indexOf(n)
  const bare = (s) => s.replace(/\s*\(.*$/, '')
  // scope.yaml may say more than the label: "tenantA (test)" is the login tenantA
  const near = ACCOUNTS.flatMap((a, i) => (bare(a) === bare(n) || a.split(/[\s(]/)[0] === n ? [i] : []))
  return near.length === 1 ? near[0] : -1
}

const pathOf = (url) => url.replace(/^[a-z]+:\/\/[^/?#]*/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase()
const readRoute = (s) => /^(?:([a-z*]+(?:\s*[/|,]\s*[a-z*]+)*)\s+)?((?:https?:\/\/[^/\s]+)?\/\S*)/i.exec(String(s || '').trim())
// a route template as a pattern: {id}, :id, <id> and [id] are one part, {path...}, [...path] and * the rest
const routePattern = (path) => {
  const PARAM = /\{[^}]*\}|<[^>]*>|\[+[^\]]*\]+|:\w+/
  const segs = pathOf(path).split('/').filter(Boolean)
  const whole = (s) => /^\d+$/.test(s) || /^[0-9a-f-]{16,}$/.test(s)
  const rest = (s) => /^(?:\*+|\{\*[^}]*\}|\{[^}]*(?:\.\.\.|\*)\}|\[+\.\.\.[^\]]*\]+|<path:[^>]*>|:\w+\*)$/.test(s)
  const fixed = segs.filter((s) => !whole(s) && !rest(s) && /\w/.test(s.split(PARAM).join(''))).length
  const parts = segs.map((s) => rest(s) ? '.+' : whole(s) ? '[^/]+' : s.split(PARAM).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+'))
  // the app may be served below a base path the code does not show
  return { fixed, at: new RegExp('^' + (fixed ? '(?:/[^/]+){0,2}' : '') + parts.map((s) => '/' + s).join('') + '$') }
}
// a GraphQL entry names a field, not a route
const fieldOf = (l) => (/^(?:query|mutation|subscription)[.:\s]+(\w+)/i.exec(String(l.entry || '').trim()) || [])[1] || ''
// whether a recorded request went to the lead's route; null when the lead names none
const routeTest = (l, wider) => {
  if (fieldOf(l)) return (x) => x.named
  const m = readRoute(l.entry) || (/^[A-Z][A-Z/|, ]* \//.test(l.file) ? readRoute(l.file) : null)
  if (!m) return null
  let route = routePattern(m[2])
  // a lead may name one object by a word, /users/alice: the validator's template counts when it leaves only that part open
  const w = readRoute(wider)
  const open = w && routePattern(w[2])
  if (open && open.fixed && open.fixed >= route.fixed - 1 && open.at.test(pathOf(m[2]))) route = open
  const methods = (m[1] || '').toUpperCase().split(/[\s/|,]+/).filter(Boolean)
  const any = !methods.length || methods.some((s) => s === 'ANY' || s === 'ALL' || s === '*')
  return (x) => (any || methods.includes(x.method.toUpperCase())) && route.at.test(pathOf(x.url))
}

// what is missing in the hub's own record of a web proof, or '' when it holds
const recordGap = (l, seen, onRoute) => {
  const authz = l.class === 'read-authz' || l.class === 'write-authz'
  // a write is often answered with a redirect, but not with one to the login
  const got = (x) => l.class === 'write-authz' ? x.reached || (x.status >= 300 && x.status < 400 && !x.refused) : authz || l.class === 'auth-bypass' ? x.reached : true
  const hits = seen.filter((x) => onRoute(x) && got(x))
  const named = accountOf(l.role)
  const by = (i) => hits.filter((x) => accountOf(x.who) === i)
  // an auth bypass is proved without the login it was found with
  const proofs = authz ? (named >= 0 ? [named] : ACCOUNTS.map((_, i) => i)).map(by).sort((a, b) => b.length - a.length)[0] || [] : named >= 0 && l.class !== 'auth-bypass' ? by(named) : hits
  if (proofs.length < 3) return 'the hub recorded ' + proofs.length + ' of 3 ' + (authz || l.class === 'auth-bypass' ? 'successful' : 'answered') + ' requests with the marker on ' + (l.entry || l.file) + (named >= 0 && l.class !== 'auth-bypass' ? ' as ' + l.role : authz ? ' as one test account' : '')
  if (!authz) return ''
  const me = accountOf(proofs[0].who)
  const others = seen.filter((x) => accountOf(x.who) >= 0 && accountOf(x.who) !== me)
  if (l.class === 'read-authz') {
    // its own object would answer it too: the address must be one the other account uses
    const theirs = new Set(others.filter((x) => x.reached).map((x) => x.url))
    const same = proofs.filter((x) => theirs.has(x.url)).length
    return same < 3 ? 'the hub recorded the other account at the same address for only ' + same + ' of 3 requests' : ''
  }
  const written = new Set(proofs.map((x) => pathOf(x.url)))
  const readBack = others.some((x) => x.reached && (x.method === 'GET' ? x.echoed || written.has(pathOf(x.url)) : x.echoed && /graphql/i.test(x.url)))
  return readBack ? '' : 'the hub recorded no read by the other account of what was written'
}

const oracleCheck = async (l, v, proofLane, marker) => {
  if (!v) return { state: 'partial', why: 'the validator returned nothing' }
  const row = ORACLES[l.class]
  if (!row && !(l.class === 'other' && l.observable && l.negativeControl)) return { state: 'partial', why: 'no oracle for class ' + l.class + ' and no observable written before the run' }
  const runs = Array.isArray(v.runs) ? v.runs : []
  const controls = Array.isArray(v.controls) ? v.controls : []
  const need = row ? row.controls.length : 1
  const held = controls.filter((c) => c.pass === true).length
  if (v.reproduced === false && runs.length && runs.every((r) => !r.pass)) {
    // a refused request, a spent grant or a dead login fails every run too: only controls that held show the guard answered
    if (runs.length < 3 || held < need || held < controls.length) return { state: 'partial', why: 'not reproduced, but only ' + runs.length + ' of 3 runs and ' + held + ' of ' + need + ' controls count, so nothing is ruled out' }
    return { state: 'refuted', why: 'not reproduced in ' + runs.length + ' runs, and every control held' }
  }
  if (v.reproduced !== true) return { state: 'partial', why: 'the validator did not report it reproduced' }
  if (runs.length < 3 || !runs.every((r) => r.pass === true)) return { state: 'partial', why: runs.filter((r) => r.pass === true).length + ' of ' + Math.max(3, runs.length) + ' runs passed' }
  if (controls.length < need || !controls.every((c) => c.pass === true)) return { state: 'partial', why: 'negative control ' + controls.filter((c) => c.pass === true).length + ' of ' + need + ' held' }
  if (proofLane === 'web') {
    const pairs = typeof v.pairs === 'string' ? v.pairs.trim() : ''
    if (!pairs) return { state: 'partial', why: 'the request pairs were not exported' }
    const ids = pairs.match(/\bx\d+\b/g) || []
    // a file of pairs is the agent's word: only what the hub itself recorded counts
    if (!ids.length) return { state: 'partial', why: 'no stored exchange is cited, only ' + pairs.slice(0, 200) }
    const onRoute = routeTest(l, v.route)
    if (!onRoute) return { state: 'partial', why: 'the lead names no route, so no recorded request can be tied to it' }
    const seen = (await lib.exchanges(ids, { host: LIVE[0], mark: marker, field: fieldOf(l), keep: proofOf(l, 'exchanges.jsonl') })).filter((x) => x.thisRun && x.marked && x.status > 0)
    const gap = recordGap(l, seen, onRoute)
    if (gap) return { state: 'partial', why: gap }
  }
  // the evidence file is read here, not taken from the agent: it must exist and hold this lead's marker
  const file = typeof v.result === 'string' && v.result.trim() ? inFolder(v.result) : proofOf(l, 'RESULT.txt')
  // only a file in this hunt's findings folder: a transcript or database elsewhere holds the marker from the prompt
  if (!file.startsWith(HUNT + '/') || file.split('/').includes('..')) return { state: 'partial', why: file + ' is not in ' + HUNT }
  const cat = await lib.exec('cat ' + lib.shq(file))
  if (cat.exitCode !== 0) return { state: 'partial', why: file + ' could not be read' }
  if (!cat.stdout.includes(marker)) return { state: 'partial', why: file + ' does not hold the marker ' + marker }
  return { state: 'confirmed', why: '3 of 3 runs and every negative control passed; evidence in ' + file }
}

// a fresh nonce per run in every marker: a RESULT.txt left by an earlier run (written even when the runs failed) never matches
const nonce = live.length ? (await lib.exec('head -c 6 /dev/urandom | od -An -tx1')).stdout.replace(/\s/g, '') : ''
const fresh = /^[0-9a-f]{12}$/.test(nonce)
if (live.length && !fresh) log('No run nonce from the device; no lead can be confirmed this run')

for (const l of live) {
  phase('Approve')
  let proofLane = LANE === 'variant' ? (A.proofLane === 'web' ? 'web' : 'source') : LANE
  if (proofLane === 'source' && l.needsLive === true) {
    if (!LIVE.length) {
      l.status = 'partial'
      l.reason = 'only the live host can prove it; run again with args.url'
      continue
    }
    // the one lane change the workflow makes by itself: a source lead to its web proof (design 1.2)
    laneChanges.push({ lead: l.n, from: 'source', to: 'web', why: 'only the live host can prove it' })
    log('Lane: source -> web for the proof of lead ' + l.n + ' (' + l.title + ')')
    await lib.notice('lane', 'Lane: ' + LANE_NAME.source + ', proof of lead ' + l.n + ' on ' + LANE_NAME.web + '.', { from: 'source', to: 'web', lead: l.n })
    proofLane = 'web'
  }
  if (proofLane === 'web') {
    if (grantDenied) {
      l.status = 'partial'
      l.reason = 'no approval grant for the live host'
      continue
    }
    if (!grant || grantLeft <= 0) {
      const untested = l.assumptions.filter((a) => !a.tested)
      if (!(await askGrant('Lead ' + l.n + ' (' + l.title + ') needs the live host' + (untested.length ? '; untested: ' + untested.map((a) => a.text).join('; ') : '') + '.'))) {
        l.status = 'partial'
        l.reason = 'no approval grant for the live host'
        log('Lead ' + l.n + ' parked as partial: no approval grant')
        continue
      }
    } else {
      log('Grant ' + grant.id + ' covers lead ' + l.n + ' (' + grantLeft + ' requests left)')
    }
  }

  phase('Validate')
  const marker = 'CANARY-' + lib.ledger.id(T + ' ' + l.id + ' ' + l.n).slice(0, 10) + nonce
  const row = ORACLES[l.class]
  const untested = l.assumptions.filter((a) => !a.tested)
  const r = await agent(
    [
      'Run the lane oracle for lead ' + l.n + ' on target ' + T + ' and report what happened. Default verdict: not reproduced.',
      proofLane === 'web'
        ? 'Web black-box: in-scope hosts ' + LIVE.join(', ') + ' only, with the owner\u2019s test accounts (' + (scope.accounts.join(', ') || 'none listed') + '), at most ' + grantLeft + ' requests at ' + grant.rateRps + ' per second. Send with HttpSend as the two role logins (HttpRace for a race) and compare the answers; a browser only for what a page does with them. Put the header X-Canary: ' + marker + ' on every request of the proof and the controls. The hub checks its own record: 3 answered requests with that marker on the lead\u2019s route, as the lead\u2019s role. For an access bug it also needs the other account\u2019s own successful request: for a read to the same address, for a write the GET that shows the change. Give the id of each stored exchange as pairs, no ranges. When a request is refused, say so in that run: it is no result.'
        : 'White-box source: the lab stack on ' + (scope.lab.join(', ') || 'the sec-lab-' + T + ' network') + ' at the shipped version (docker exec checks the compiled code), seeded with two tenants or roles. No live host.',
      row ? 'Oracle for ' + l.class + ': ' + row.proof + ' Negative controls: ' + row.controls.join('; ') + '.' : 'Oracle (written before the run): ' + (l.observable || 'none') + '. Negative control: ' + (l.negativeControl || 'none') + '.',
      'Seed or use the marker ' + marker + ' as the canary. Run the proof 3 times, each from a fresh state and session where the app allows one, then each negative control. Write every command, request and response pair (auth headers redacted) and exit code to ' + proofOf(l, 'RESULT.txt') + ', with the marker in it.',
      untested.length ? 'Also test these assumptions where the same runs can, and answer them under assumptions, never under runs or controls: ' + untested.map((a) => a.text).join('; ') : '',
      'Never touch: ' + (scope.no.join(', ') || 'nothing listed') + '. Out of scope: ' + (scope.outOfScope.join(', ') || 'nothing listed') + '.',
      lib.fence('lead', { file: l.file, line: l.line, quote: l.quote, title: l.title, class: l.class, entry: l.entry || '', role: l.role || '', param: l.param || '', proofPlan: l.proofPlan }),
    ].filter(Boolean).join('\n\n'),
    {
      label: 'validate lead ' + l.n,
      phase: 'Validate',
      agentType: 'sec-validator',
      schema: {
        type: 'object',
        properties: {
          reproduced: { type: 'boolean' },
          runs: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, detail: { type: 'string' }, pass: { type: 'boolean' } }, required: ['label', 'detail', 'pass'] } },
          controls: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, detail: { type: 'string' }, pass: { type: 'boolean' } }, required: ['label', 'detail', 'pass'] } },
          assumptions: { type: 'array', items: { type: 'object', properties: { text: { type: 'string', description: 'The assumption as given' }, state: { type: 'string', enum: ['holds', 'fails', 'untested'] }, how: { type: 'string', description: 'What showed it, or what would test it' } }, required: ['text', 'state', 'how'] } },
          evidence: { type: 'string', description: 'The key request and response, auth redacted' },
          result: { type: 'string', description: 'Path of the evidence file' },
          pairs: { type: 'string', description: 'Web lane: the id of each stored exchange of the runs and controls, like x12, x13, x14' },
          route: { type: 'string', description: 'Web lane, only when the lead\u2019s entry names one object by a word, such as GET /users/alice: the same route with that part open, GET /users/{name}' },
          requests: { type: 'integer', minimum: 0, description: 'Requests sent to live hosts' },
          on: { type: 'string', description: 'Where it ran: the lab network or the live host' },
        },
        required: ['reproduced', 'runs', 'controls', 'evidence', 'result'],
      },
      conclave: Object.assign({ withMeta: true }, ON),
    },
  )
  const v = r && r.value
  if (proofLane === 'web') grantLeft = await lib.grantLeft(grant.id)
  const verdict = fresh ? await oracleCheck(l, v, proofLane, marker) : { state: 'partial', why: 'no run nonce, so the evidence cannot be told from an earlier run' }
  // the only place a lead becomes confirmed: step 7's runtime oracle passed
  l.status = verdict.state
  l.reason = verdict.why
  l.proofLane = proofLane
  l.oracle = v ? { model: (r && r.model) || '', on: v.on || (proofLane === 'web' ? LIVE.join(', ') : scope.lab.join(', ')), runs: (v.runs || []).concat(v.controls || []), evidence: v.evidence || '', result: v.result ? inFolder(v.result) : proofOf(l, 'RESULT.txt') } : null
  for (const a of (v && v.assumptions) || []) {
    const mine = l.assumptions.find((x) => x.text === a.text)
    if (mine && a.state !== 'untested') Object.assign(mine, { tested: true, how: (a.state === 'fails' ? 'Does not hold: ' : '') + a.how })
  }
}

// what the runtime oracle settled replaces what a tester only suspected; refuter votes settle nothing
// the last row of one entry, weakness and role stays, so a confirmed lead goes after a refuted one
const settled = leads.filter((l) => l.oracle && l.entry && (l.status === 'confirmed' || l.status === 'refuted')).sort((a, b) => (a.status === 'confirmed') - (b.status === 'confirmed'))
if (settled.length) await lib.tests.write(settled.map((l) => ({ entry: String(l.entry).slice(0, 300), weakness: l.huntClass || l.cwe || l.class, role: String(l.role || '').slice(0, 60), result: l.status === 'confirmed' ? 'vulnerable' : 'clean', evidence: (l.title + ': ' + l.reason).slice(0, 1000) })))

// ----- 8. Gate: the 7 questions for each confirmed lead; any no parks it, it is never deleted -----
phase('Gate')
for (const l of leads.filter((x) => x.status === 'confirmed')) {
  const g = await agent(
    ['Answer the 7-Question Gate for this confirmed finding. One answer per question, yes or no, with the reason. Be strict: a guess is a no.' + (l.proofLane === 'web' ? ' This was proved on the live in-scope host, so for question 1 what runs there is the shipped version; still judge whether the impact is real.' : ''), GATE.map((q, i) => i + 1 + '. ' + q).join('\n'), lib.fence('finding', { title: l.title, class: l.class, file: l.file, line: l.line, evidence: l.oracle && l.oracle.evidence, assumptions: l.assumptions.map((a) => a.text + ': ' + (a.tested ? a.how : 'untested')), program: scope.program, venue: scope.venue || '' })].join('\n\n'),
    { label: 'gate lead ' + l.n, agentType: 'sec-refuter', schema: { type: 'object', properties: { answers: { type: 'array', items: { type: 'object', properties: { yes: { type: 'boolean' }, why: { type: 'string' } }, required: ['yes', 'why'] } } }, required: ['answers'] }, conclave: ON },
  )
  const answers = (g && g.answers) || []
  const no = GATE.map((q, i) => (answers[i] && answers[i].yes === true ? null : q + ': ' + ((answers[i] && answers[i].why) || 'no answer'))).filter(Boolean)
  if (no.length) {
    l.parked = 'gate: ' + no.join('; ')
    log('Lead ' + l.n + ' parked by the gate: ' + no[0])
  }
}

// finding cards in the session: evidence, the refuter's votes and the untested assumptions
const CWE = /^CWE-\d{1,5}$/
const SEV = { P0: 'high', P1: 'high', P2: 'medium', P3: 'low' }
for (const l of leads) {
  const untested = l.assumptions.filter((a) => !a.tested).length
  await lib.notice('finding', 'Finding ' + l.n + ' ' + l.status + ': ' + l.title, {
    n: l.n,
    title: l.title,
    state: l.status === 'open' ? 'partial' : l.status,
    where: l.file + ':' + l.line,
    summary: l.invariant,
    severity: SEV[l.priority] || 'medium',
    ...(l.entry ? { entry: l.entry } : {}),
    ...(CWE.test(l.cwe || '') ? { cwe: l.cwe } : {}),
    ...(l.huntClass ? { huntClass: l.huntClass } : {}),
    ...(l.yields ? { yields: l.yields, needs: l.needs || [] } : {}),
    ...(l.oracle ? { oracle: l.oracle } : {}),
    refuter: { model: l.refuter.model, votes: l.refuter.votes, assumptions: l.assumptions },
    next: l.parked || l.reason || (untested ? untested + ' untested assumptions go into the proof plan' : 'not run'),
  })
}

// ----- 9. Record (write last): findings, the hub ledger, ledger.jsonl, then one approval for the catalogue -----
phase('Record')
const round = Number.isInteger(A.round) ? A.round : ledger.reduce((m, e) => Math.max(m, e.round || 0), 0) + 1
const VERDICT = { confirmed: 'open', partial: 'open', open: 'open', refuted: 'rejected' }
const findings = leads.map((l) => ({ id: l.id, file: l.file, line: l.line, quote: l.quote, title: l.title, class: l.class, priority: l.priority, scenario: l.invariant, status: l.status, reason: l.reason || '', parked: l.parked || '', proven: l.status === 'confirmed', votes: l.refuter.votes.map((x) => x.vote), untested: l.assumptions.filter((a) => !a.tested).map((a) => a.text), proofLane: l.proofLane || LANE }))
await lib.recordFindings(findings)
await lib.ledger.write('.', leads.map((l) => ({ id: l.id, finding: l.title + ' (' + l.file + ':' + l.line + ')', severity: SEV[l.priority] || 'medium', verdict: VERDICT[l.status] || 'open', round, ...(l.status === 'confirmed' ? { evidence: l.oracle.result } : {}) })))
const jsonl = leads.map((l) => JSON.stringify({ target: T, lead: l.id, title: l.title, class: l.class, huntClass: l.huntClass || '', cwe: l.cwe || '', where: l.file + ':' + l.line, status: l.status, yields: l.yields || '', needs: l.needs || [], reason: l.reason || '', result: l.status === 'confirmed' ? l.oracle.result : '', parked: l.parked || '', round }))
const written = await agent(
  [
    'Write back the hunt ledger for target ' + T + '. Append these lines, exactly as given, to targets/' + T + '/ledger.jsonl (create it if missing), and add every partial or parked lead to PARKED.md with its reason. Then propose the catalogue changes this run supports (new classes, routes proved safe, guard idioms) as a unified diff of targets/' + T + '/catalogue.md. Do not edit catalogue.md.',
    lib.fence('ledger-lines', jsonl.join('\n') || '(no leads this run)'),
  ].join('\n\n'),
  { label: 'record', agentType: 'sec-recon', schema: { type: 'object', properties: { appended: { type: 'integer', minimum: 0 }, catalogueDiff: { type: 'string' } }, required: ['appended', 'catalogueDiff'] }, conclave: ON },
)

// ----- 10. Chain: candidates only, from the ledger this run just wrote; a chain is a finding when one run proves it end to end -----
phase('Chain')
const usable = leads.filter((l) => l.status === 'confirmed' || l.status === 'partial')
let chains = []
if (usable.length && usable.length + ledger.filter((e) => e.verdict === 'open').length > 1) {
  const c = await agent(
    [
      'Pair the ledger primitives of target ' + T + ' into candidate chains of two or three steps. Read targets/' + T + '/ledger.jsonl. A pairs with B only when A yields a word B needs. Say first whether one finding alone already has the impact. Read only; send nothing.',
      lib.fence('this-run', usable.map((l) => ({ id: l.id, title: l.title, status: l.status, yields: l.yields || '', needs: l.needs || [] }))),
    ].join('\n\n'),
    { label: 'chain', agentType: 'sec-chainer', schema: { type: 'object', properties: { chains: { type: 'array', maxItems: 3, items: { type: 'object', properties: { steps: { type: 'array', minItems: 2, maxItems: 3, items: { type: 'string', description: 'Ledger lead id' } }, impact: { type: 'string' }, unproven: { type: 'array', items: { type: 'string' } }, proofPlan: { type: 'string' } }, required: ['steps', 'impact', 'unproven', 'proofPlan'] } } }, required: ['chains'] }, conclave: ON },
  )
  chains = ((c && c.chains) || []).map((x) => Object.assign({}, x, { state: 'candidate' }))
  log(chains.length ? chains.length + ' candidate chains, none proved end to end yet' : 'No candidate chain in the ledger')
}

// ----- 11. Report: drafts for confirmed findings the gate passed; the owner submits -----
phase('Report')
const reportable = leads.filter((l) => l.status === 'confirmed' && !l.parked)
// one after another: they share REPORT.md
const drafts = []
for (const l of reportable) {
  drafts.push(await agent(
    ['Draft REPORT.md for this confirmed finding at ' + HUNT + '/REPORT.md (one section per finding when several). Draft only; never submit. Read ' + l.oracle.result + ' first and refuse without it.', lib.fence('finding', { n: l.n, title: l.title, file: l.file, line: l.line, class: l.class, evidence: l.oracle.evidence, program: scope.program, venue: scope.venue || '' })].join('\n\n'),
    { label: 'report lead ' + l.n, agentType: 'sec-reporter', conclave: ON },
  ))
}

// the one question for the whole run comes last, so nothing above waits for an answer; an unattended run keeps the catalogue as it is
let catalogue = 'none proposed'
if (written && written.catalogueDiff.trim()) {
  const pick = await lib.ask('Apply these catalogue changes to targets/' + T + '/catalogue.md?\n\n' + written.catalogueDiff, ['Not now', 'Apply'])
  if (pick === 'Apply') {
    await agent(['Apply the approved catalogue changes to targets/' + T + '/catalogue.md exactly as in this diff.', lib.fence('diff', written.catalogueDiff)].join('\n\n'), { label: 'catalogue', agentType: 'sec-recon', conclave: ON })
    catalogue = 'applied'
  } else catalogue = 'proposed, not applied'
}

const count = (s) => leads.filter((l) => l.status === s).length
return {
  lane: LANE,
  target: T,
  leads: leads.map((l) => ({ n: l.n, title: l.title, where: l.file + ':' + l.line, class: l.class, status: l.status, reason: l.reason || '', parked: l.parked || '', proofLane: l.proofLane || LANE })),
  findings,
  coverage,
  live: { families, tests: liveTests.length, leads: liveLeads.length, lateRoutes: lateRoutes.length },
  unswept,
  overLimit: overLimit.map((l) => ({ title: l.title, where: l.file + ':' + l.line, priority: l.priority })),
  chains,
  laneChanges,
  grants: { asked: grantAsks, granted: grant ? grant.id : null, denied: grantDenied },
  catalogue,
  drafts: drafts.filter(Boolean).length,
  report: leads.length
    ? count('confirmed') + ' confirmed, ' + count('partial') + ' partial, ' + count('refuted') + ' refuted of ' + leads.length + ' leads. Confirmed means the runtime oracle passed 3 of 3 with its negative controls; refuter votes never confirm.'
    : 'No lead survived the filters.',
}
