/**
 * What browser_capture recorded (browser/endpoints.ts), as an OpenAPI 3.1
 * document and a small client in TypeScript and in Python. The idea is that of
 * github.com/kalil0321/reverse-api-engineer (MIT), which asks a model to write
 * them; here it is plain code, so the same recording gives the same files.
 *
 * Names come from the target. Each one reaches a file through `literal` (a
 * string), `comment` or `snake` (an identifier), and through nothing else.
 *
 * shortcut: the recording does not tell a multipart form without a file from a urlencoded one, so such a form is sent urlencoded; record the content type when an app needs it.
 */
import type { Endpoint } from '../browser/endpoints';

export interface ApiFiles {
  openapi: string;
  typescript: string;
  python: string;
}

// names ----------------------------------------------------------------------

const HTTP = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
/** What the recorder writes for a name that read as data. */
const HIDDEN = /^\{\w+\}$/;
const PARAM = /^\{(\w+|\.\.\.)\}$/;
const PARAM_NAMES = new Set(['id', 'uuid', 'date', 'email', 'hash', 'token', 'name', 'segment', 'rest']);
const MAX_NAME = 80;

/** A string as a double-quoted literal in ASCII, for TypeScript or Python. */
function literal(s: string, lang: 'ts' | 'py'): string {
  return JSON.stringify(s).replace(/[^\x20-\x7e]/gu, (c) => {
    const n = c.codePointAt(0)!;
    if (n <= 0xffff) return `\\u${n.toString(16).padStart(4, '0')}`;
    return lang === 'ts' ? `\\u{${n.toString(16)}}` : `\\U${n.toString(16).padStart(8, '0')}`;
  });
}

/** Text that stays on its comment line. */
const comment = (s: string) => s.replace(/[^\x20-\x7e]/g, '?');

/** The ASCII words of a name in snake_case, or ''. */
const snake = (s: string) => (s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').match(/[A-Za-z0-9]+/g) ?? []).join('_').toLowerCase().slice(0, MAX_NAME);
const pascal = (s: string) => s.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');

function unique(used: Set<string>, name: string): string {
  let out = name;
  for (let i = 2; used.has(out); i++) out = `${name}_${i}`;
  used.add(out);
  return out;
}

/** A path as fixed parts and parameters. `arg` is a valid name in both languages. */
type Part = { text: string } | { arg: string };
function pathParts(path: string): Part[] {
  const used = new Set<string>();
  return path.replace(/^\//, '').split('/').map((s) => {
    const m = PARAM.exec(s);
    // through a Buffer: encodeURIComponent throws on half a surrogate pair
    if (!m) return { text: encodeURIComponent(Buffer.from(s).toString()) };
    const name = snake(m[1]) || 'rest';
    // p_ keeps an unknown name apart from keywords and the function's other arguments
    return { arg: unique(used, PARAM_NAMES.has(name) ? name : `p_${name}`) };
  });
}
const argsOf = (parts: Part[]) => parts.flatMap((p) => ('arg' in p ? [p.arg] : []));

const known = (r: Record<string, string>) => Object.entries(r).filter(([k]) => !HIDDEN.test(k));
const hides = (e: Endpoint) => [...Object.keys(e.query), ...Object.keys(e.body?.fields ?? {}), ...e.auth.map((a) => a.replace(/^\w+ /, ''))].some((n) => HIDDEN.test(n));
const union = <T>(all: T[][]) => [...new Set(all.flat())];

interface Call {
  e: Endpoint;
  name: string;
  parts: Part[];
}

function callsOf(list: Endpoint[]): Call[] {
  const used = new Set<string>();
  return list.filter((e) => HTTP.has(e.method)).map((e) => {
    const parts = pathParts(e.path);
    const words = parts.map((p) => ('arg' in p ? `by_${p.arg}` : snake(p.text))).filter(Boolean);
    const name = [e.method.toLowerCase(), ...(words.length ? words : ['root']), snake(e.operation ?? '')].filter(Boolean).join('_');
    return { e, parts, name: unique(used, name.slice(0, MAX_NAME).replace(/_$/, '')) };
  });
}

type BodyKind = 'json' | 'form' | 'multipart' | 'graphql';
function kindOf(body: NonNullable<Endpoint['body']>): BodyKind {
  if (body.kind !== 'form') return body.kind === 'graphql' ? 'graphql' : 'json';
  return Object.values(body.fields).some((t) => t.split('|').includes('file')) ? 'multipart' : 'form';
}
/** The operation a GraphQL request named. */
const operationOf = (e: Endpoint) => (e.operation && !HIDDEN.test(e.operation) ? e.operation : undefined);

// OpenAPI --------------------------------------------------------------------

const SCHEMA: Record<string, object> = {
  string: { type: 'string' },
  empty: { type: 'string' },
  uuid: { type: 'string', format: 'uuid' },
  email: { type: 'string', format: 'email' },
  date: { type: 'string', format: 'date' },
  'date-time': { type: 'string', format: 'date-time' },
  url: { type: 'string', format: 'uri' },
  file: { type: 'string', contentMediaType: 'application/octet-stream' },
  integer: { type: 'integer' },
  number: { type: 'number' },
  boolean: { type: 'boolean' },
  array: { type: 'array' },
  object: { type: 'object' },
  null: { type: 'null' },
};

/** The parts of a recorded type such as "integer|null". An unknown one is ''. */
const typesOf = (type: string) => [...new Set(type.split('|').map((t) => (Object.hasOwn(SCHEMA, t) ? t : '')))];

function schemaOf(type: string): object {
  const all = typesOf(type).map((t) => SCHEMA[t] ?? {});
  return all.length === 1 ? all[0] : { anyOf: all };
}
// fromEntries: a field named __proto__ stays a field
const objectOf = (fields: Array<[string, string]>) => ({ type: 'object', properties: Object.fromEntries(fields.map(([k, t]) => [k, schemaOf(t)])) });

function server(origin: string): object {
  const variables: Record<string, object> = {};
  const url = origin.replaceAll('{host}', () => {
    const name = `host${Object.keys(variables).length + 1}`;
    variables[name] = { default: 'host', description: 'This part of the host read as data and was not recorded.' };
    return `{${name}}`;
  });
  return { url, ...(url === origin ? {} : { variables }) };
}

function scheme(auth: string): object | undefined {
  if (auth === 'bearer' || auth === 'basic' || auth === 'digest') return { type: 'http', scheme: auth };
  if (auth === 'authorization header') return { type: 'apiKey', in: 'header', name: 'Authorization' };
  const m = /^(cookie|header) (.+)$/s.exec(auth);
  return m && !HIDDEN.test(m[2]) ? { type: 'apiKey', in: m[1], name: m[2] } : undefined;
}

function mergeFields(all: Array<Record<string, string>>): Array<[string, string]> {
  const out = new Map<string, string>();
  for (const [k, t] of all.flatMap(known)) out.set(k, out.has(k) ? `${out.get(k)}|${t}` : t);
  return [...out];
}

function requestBody(all: Endpoint[]): object | undefined {
  if (!all.some((e) => e.body)) return undefined;
  const of = (kind: BodyKind) => all.filter((e) => e.body && kindOf(e.body) === kind);
  const fields = (list: Endpoint[]) => objectOf(mergeFields(list.map((e) => e.body!.fields)));
  const json: object[] = of('json').length ? [fields(of('json'))] : [];
  if (of('graphql').length) {
    const examples = [...new Set(of('graphql').flatMap((e) => operationOf(e) ?? []))];
    json.push({ type: 'object', properties: { operationName: { type: 'string', ...(examples.length ? { examples } : {}) }, query: { type: 'string' }, variables: fields(of('graphql')) }, required: ['query'] });
  }
  return {
    content: {
      ...(json.length ? { 'application/json': { schema: json.length === 1 ? json[0] : { anyOf: json } } } : {}),
      ...(of('form').length ? { 'application/x-www-form-urlencoded': { schema: fields(of('form')) } } : {}),
      ...(of('multipart').length ? { 'multipart/form-data': { schema: fields(of('multipart')) } } : {}),
    },
  };
}

function openapi(list: Endpoint[], calls: Call[]): string {
  const origins = union(calls.map((c) => [c.e.origin]));
  const used = new Set<string>();
  const schemes = new Map<string, { id: string; scheme: object }>();
  for (const auth of union(calls.map((c) => c.e.auth))) {
    const s = scheme(auth);
    if (s) schemes.set(auth, { id: unique(used, snake(auth) || 'auth'), scheme: s });
  }

  // one method on one path is one operation: hosts, GraphQL operations and paths that differ only in a parameter's name share it
  const paths = new Map<string, { path: string; args: string[]; methods: Map<string, Call[]> }>();
  for (const c of calls) {
    const key = c.parts.map((p) => ('arg' in p ? '{}' : p.text)).join('/');
    let at = paths.get(key);
    if (!at) paths.set(key, (at = { path: `/${c.parts.map((p) => ('arg' in p ? `{${p.arg}}` : p.text)).join('/')}`, args: argsOf(c.parts), methods: new Map() }));
    at.methods.set(c.e.method, [...(at.methods.get(c.e.method) ?? []), c]);
  }

  const operation = (args: string[], same: Call[]): object => {
    const all = same.map((c) => c.e);
    const body = requestBody(all);
    const auth = union(all.map((e) => e.auth));
    const needed = auth.flatMap((a) => schemes.get(a)?.id ?? []);
    const status = union(all.map((e) => e.response.status)).filter((s) => Number.isInteger(s) && s >= 100 && s <= 599);
    return {
      operationId: same[0].name,
      ...(origins.length > 1 ? { servers: union(all.map((e) => [e.origin])).map(server) } : {}),
      parameters: [
        ...args.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
        ...mergeFields(all.map((e) => e.query)).map(([name, t]) => ({ name, in: 'query', schema: schemaOf(t) })),
      ],
      ...(body ? { requestBody: body } : {}),
      responses: status.length ? Object.fromEntries(status.map((s) => [s, { description: 'Seen in the recording.' }])) : { default: { description: 'No answer was recorded.' } },
      security: [...(auth.includes('none') || !needed.length ? [{}] : []), ...(needed.length ? [Object.fromEntries(needed.map((id) => [id, []]))] : [])],
      'x-seen': all.reduce((n, e) => n + e.seen, 0),
      'x-seen-response': { types: union(all.map((e) => e.response.types)), fields: union(all.map((e) => e.response.fields)).filter((f) => !HIDDEN.test(f)) },
      ...(all.some(hides) ? { 'x-hidden-names': true } : {}),
    };
  };

  const rest = list.filter((e) => !HTTP.has(e.method));
  const doc = {
    openapi: '3.1.0',
    info: {
      title: 'Recorded API',
      version: '0.0.0',
      description:
        'Made from recorded traffic. Whether a parameter is required was not seen, nor which of the listed credentials the server checks. x-seen counts requests. x-hidden-names marks an operation with a name that read as data and was left out.',
    },
    ...(origins.length ? { servers: origins.map(server) } : {}),
    paths: Object.fromEntries([...paths.values()].map((p) => [p.path, Object.fromEntries([...p.methods].map(([m, same]) => [m.toLowerCase(), operation(p.args, same)]))])),
    components: { securitySchemes: Object.fromEntries([...schemes.values()].map((s) => [s.id, s.scheme])) },
    ...(rest.length ? { 'x-not-http': rest.map((e) => ({ method: e.method, url: `${e.origin}${e.path}`, 'x-seen': e.seen })) } : {}),
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

// clients --------------------------------------------------------------------

/** A header, what goes before the value, and the environment variable with the value. */
type Credential = [header: string, prefix: string, env: string];

function credentialOf(auth: string): Credential | undefined {
  if (auth === 'bearer') return ['authorization', 'Bearer ', 'token'];
  if (auth === 'basic') return ['authorization', 'Basic ', 'basic'];
  if (auth === 'digest' || auth === 'authorization header') return ['authorization', '', 'authorization'];
  if (auth.startsWith('cookie ')) return ['cookie', '', 'cookie'];
  const name = auth.slice('header '.length);
  return auth.startsWith('header ') && !HIDDEN.test(name) ? [name, '', `header_${snake(name)}`] : undefined;
}

/** The credentials each function sends. With more than one host each has its own variables, so no host gets another's key. */
function credentials(calls: Call[]): Map<string, Credential[]> {
  const used = new Set<string>();
  const envs = new Map<string, string>();
  const many = new Set(calls.map((c) => c.e.origin)).size > 1;
  return new Map(
    calls.map(({ e, name }) => {
      const own = new Map<string, Credential>();
      for (const auth of e.auth) {
        const c = credentialOf(auth);
        if (!c) continue;
        const [header, prefix, env] = c;
        const key = JSON.stringify([e.origin, header, prefix]);
        if (!envs.has(key)) envs.set(key, unique(used, `API_${env}${many ? `_${snake(e.origin.replace(/^\w+:\/\//, ''))}` : ''}`.toUpperCase()));
        own.set(key, [header, prefix, envs.get(key)!]);
      }
      return [name, [...own.values()]];
    }),
  );
}

const TS_TYPE: Record<string, string> = { integer: 'number', number: 'number', boolean: 'boolean', null: 'null', array: 'unknown[]', object: 'Record<string, unknown>', file: 'Blob', '': 'unknown' };
const PY_TYPE: Record<string, string> = { integer: 'int', number: 'float', boolean: 'bool', null: 'None', array: 'list', object: 'dict', file: 'bytes', '': 'object' };
const typeIn = (map: Record<string, string>, text: string, type: string) => [...new Set(typesOf(type).map((t) => map[t] ?? text))].join(' | ');

/** What both clients say above a function. */
function about(e: Endpoint): string {
  return comment(
    [
      `${e.method} ${e.origin}${e.path}${e.operation ? ` ${e.operation}` : ''}, seen ${e.seen} times.`,
      e.response.status.length ? `Answered ${e.response.status.join(', ')}.` : '',
      e.response.fields.length ? `Fields in the answer: ${e.response.fields.join(', ')}.` : '',
      hides(e) ? 'It has a name that read as data and is not here.' : '',
    ]
      .filter(Boolean)
      .join(' '),
  );
}

const hostNames = (calls: Call[]) => new Map(union(calls.map((c) => [c.e.origin])).map((o, i) => [o, `HOST_${i + 1}`]));
const FILL_IN = 'Part of this host was not recorded: put the real name in.';

/** GET and HEAD carry no body in fetch. */
const bodyOf = (e: Endpoint) => (e.method === 'GET' || e.method === 'HEAD' ? undefined : e.body);

function typescript(calls: Call[]): string {
  const lit = (s: string) => literal(s, 'ts');
  const hosts = hostNames(calls);
  const creds = credentials(calls);
  const used = new Set<string>();
  const shape = (fields: Record<string, string>) => `{ ${known(fields).map(([k, t]) => `${lit(k)}?: ${typeIn(TS_TYPE, 'string', t)}`).join('; ')} }`;
  const functions = calls.map(({ e, name, parts }) => {
    const body = bodyOf(e);
    const kind = body && kindOf(body);
    const query = known(e.query).length > 0;
    const op = operationOf(e);
    const own = creds.get(name)!;
    const args = [
      ...argsOf(parts).map((a) => `${a}: string | number`),
      ...(kind === 'graphql' ? ['document: string'] : []),
      // optional, with no {} as the default: that does not typecheck for a field named constructor
      ...(query ? [`query?: ${shape(e.query)}`] : []),
      ...(body ? [`body?: ${shape(body.fields)}`] : []),
    ];
    const path = parts.map((p) => ('arg' in p ? `"/" + encodeURIComponent(${p.arg})` : lit(`/${p.text}`))).join(' + ');
    const sent = [
      ...(query ? ['query'] : []),
      ...(kind === 'graphql' ? [`json: { ${op ? `operationName: ${lit(op)}, ` : ''}query: document, variables: body ?? {} }`] : kind ? [`${kind}: body ?? {}`] : []),
      ...(own.length ? [`credentials: [${own.map((c) => `[${c.map(lit).join(', ')}]`).join(', ')}]`] : []),
    ];
    const title = pascal(name);
    return [
      `// ${about(e)}`,
      `export function ${unique(used, title.charAt(0).toLowerCase() + title.slice(1))}(${args.join(', ')}): Promise<Response> {`,
      `  return request(${lit(e.method)}, ${hosts.get(e.origin)}, ${path}${sent.length ? `, { ${sent.join(', ')} }` : ''});`,
      '}\n',
    ].join('\n');
  });
  return `// API client made from recorded traffic. Test only what you are authorised to test.
// A credential is read from its environment variable and left out when that is not set.
// API_BASIC variables hold "user:password". API_COOKIE variables hold the whole Cookie header.
declare const process: { env: Record<string, string | undefined> };

${[...hosts].map(([o, n]) => `${o.includes('{host}') ? `// ${FILL_IN}\n` : ''}const ${n} = ${lit(o)};\n`).join('')}
export interface Sent {
  query?: Record<string, unknown>;
  json?: unknown;
  form?: Record<string, unknown>;
  multipart?: Record<string, unknown>;
  /** Header, prefix, environment variable. */
  credentials?: Array<[string, string, string]>;
}

/** Redirects are not followed: the next host may be out of scope. */
export async function request(method: string, host: string, path: string, sent: Sent = {}): Promise<Response> {
  const url = new URL(host + path);
  for (const [k, v] of Object.entries(sent.query ?? {})) if (v !== undefined) url.searchParams.append(k, String(v));
  const headers = new Headers();
  for (const [name, prefix, env] of sent.credentials ?? []) {
    const value = process.env[env];
    if (value && !headers.has(name)) headers.set(name, prefix + (prefix === "Basic " ? btoa(value) : value));
  }
  let body: string | URLSearchParams | FormData | undefined;
  if (sent.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(sent.json);
  } else if (sent.form || sent.multipart) {
    body = sent.multipart ? new FormData() : new URLSearchParams();
    for (const [k, v] of Object.entries(sent.multipart ?? sent.form ?? {})) {
      if (v instanceof Blob && body instanceof FormData) body.append(k, v);
      else if (v !== undefined) body.append(k, String(v));
    }
  }
  return fetch(url, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(30_000) });
}

${functions.join('\n')}`;
}

function python(calls: Call[]): string {
  const lit = (s: string) => literal(s, 'py');
  const hosts = hostNames(calls);
  const creds = credentials(calls);
  const used = new Set<string>();
  const functions = calls.map(({ e, name, parts }) => {
    const body = bodyOf(e);
    const kind = body && kindOf(body);
    const query = known(e.query).length > 0;
    const op = operationOf(e);
    const own = creds.get(name)!;
    const types: string[] = [];
    const dict = (suffix: string, fields: Record<string, string>) => {
      const type = unique(used, pascal(name) + suffix);
      types.push(`${type} = TypedDict(${lit(type)}, {${known(fields).map(([k, t]) => `${lit(k)}: ${lit(typeIn(PY_TYPE, 'str', t))}`).join(', ')}}, total=False)\n`);
      return type;
    };
    const args = [
      ...argsOf(parts).map((a) => `${a}: str | int`),
      ...(kind === 'graphql' ? ['document: str'] : []),
      ...(query ? [`query: ${dict('Query', e.query)} | None = None`] : []),
      ...(body ? [`body: ${dict('Body', body.fields)} | None = None`] : []),
    ];
    const path = parts.map((p) => ('arg' in p ? `"/" + urllib.parse.quote(str(${p.arg}), safe="")` : lit(`/${p.text}`))).join(' + ');
    const sent = [
      ...(query ? ['query=query'] : []),
      ...(kind === 'graphql' ? [`json_body={${op ? `"operationName": ${lit(op)}, ` : ''}"query": document, "variables": body or {}}`] : kind ? [`${kind === 'json' ? 'json_body' : kind}=body or {}`] : []),
      ...(own.length ? [`credentials=[${own.map((c) => `(${c.map(lit).join(', ')})`).join(', ')}]`] : []),
    ];
    return [
      ...(types.length ? [`${types.join('')}\n`] : []),
      `# ${about(e)}`,
      `def ${name}(${args.join(', ')}) -> Reply:`,
      `    return request(${[lit(e.method), hosts.get(e.origin), path, ...sent].join(', ')})\n`,
    ].join('\n');
  });
  return `# API client made from recorded traffic. Test only what you are authorised to test.
# A credential is read from its environment variable and left out when that is not set.
# API_BASIC variables hold "user:password". API_COOKIE variables hold the whole Cookie header.
from __future__ import annotations

import base64
import json
import os
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import Any, NamedTuple, TypedDict

${[...hosts].map(([o, n]) => `${o.includes('{host}') ? `# ${FILL_IN}\n` : ''}${n} = ${lit(o)}\n`).join('')}

class Reply(NamedTuple):
    status: int
    headers: Any
    body: bytes


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """The next host may be out of scope."""

    def redirect_request(self, *args: Any) -> None:
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def _text(value: Any) -> str:
    return str(value).lower() if isinstance(value, bool) else str(value)


def _multipart(fields: Any) -> tuple[bytes, str]:
    boundary = uuid.uuid4().hex
    out = b""
    for name, value in fields.items():
        is_file = isinstance(value, bytes)
        out += f'--{boundary}\\r\\nContent-Disposition: form-data; name="{urllib.parse.quote(name, safe="[] ")}"'.encode()
        out += b'; filename="file"\\r\\nContent-Type: application/octet-stream' if is_file else b""
        out += b"\\r\\n\\r\\n" + (value if is_file else _text(value).encode()) + b"\\r\\n"
    return out + f"--{boundary}--\\r\\n".encode(), f"multipart/form-data; boundary={boundary}"


def request(method: str, host: str, path: str, query: Any = None, json_body: Any = None, form: Any = None, multipart: Any = None, credentials: Any = ()) -> Reply:
    url = host + path
    if query:
        url += "?" + urllib.parse.urlencode({k: _text(v) for k, v in query.items()})
    headers = {}
    for name, prefix, env in credentials:
        value = os.environ.get(env)
        if value and name not in headers:
            headers[name] = prefix + (base64.b64encode(value.encode()).decode() if prefix == "Basic " else value)
    data = None
    if json_body is not None:
        data, headers["content-type"] = json.dumps(json_body).encode(), "application/json"
    elif multipart is not None:
        data, headers["content-type"] = _multipart(multipart)
    elif form is not None:
        data, headers["content-type"] = urllib.parse.urlencode({k: _text(v) for k, v in form.items()}).encode(), "application/x-www-form-urlencoded"
    try:
        with _opener.open(urllib.request.Request(url, data=data, headers=headers, method=method), timeout=30) as r:
            return Reply(r.status, r.headers, r.read())
    except urllib.error.HTTPError as err:
        return Reply(err.code, err.headers, err.read())


${functions.join('\n\n')}`;
}

/** The three files for one recording. A WebSocket is only listed in the OpenAPI document. */
export function apiFiles(list: Endpoint[]): ApiFiles {
  const calls = callsOf(list);
  return { openapi: openapi(list, calls), typescript: typescript(calls), python: python(calls) };
}
