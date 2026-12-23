/**
 * The OpenAPI document and the clients made from a browser_capture recording
 * (security/api-client.ts). The clients are compiled, and run against a local
 * server; no real host is contacted.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Endpoint } from '../../src/browser/endpoints';
import { apiFiles } from '../../src/security/api-client';
import { tempDir } from '../tools/helpers';

const python = Bun.which('python3');
const tsc = join(import.meta.dir, '../../../../node_modules/.bin/tsc');
let tmp: { dir: string; cleanup: () => void };
beforeAll(() => {
  tmp = tempDir();
});
afterAll(() => tmp.cleanup());

const endpoint = (o: Partial<Endpoint>): Endpoint => ({
  method: 'GET',
  origin: 'http://app.test',
  path: '/',
  query: {},
  response: { status: [200], types: ['application/json'], fields: [] },
  auth: ['none'],
  seen: 1,
  facts: [],
  ...o,
});

const NORMAL: Endpoint[] = [
  endpoint({ path: '/api/users/{id}', query: { page: 'integer', q: 'string|null' }, auth: ['bearer', 'cookie sid'], response: { status: [200, 404], types: ['application/json'], fields: ['id', 'name'] }, seen: 3 }),
  endpoint({ method: 'POST', path: '/api/users/{id}', body: { kind: 'json', fields: { name: 'string', admin: 'boolean' } }, auth: ['header X-Api-Key'] }),
  endpoint({ method: 'POST', path: '/login', body: { kind: 'form', fields: { user: 'string', class: 'string' } } }),
  endpoint({ method: 'PUT', path: '/files/{token}/{token}', body: { kind: 'form', fields: { doc: 'file', note: 'string' } }, auth: ['basic'] }),
  endpoint({ method: 'POST', path: '/graphql', operation: 'GetUser', body: { kind: 'graphql', fields: { id: 'uuid' } } }),
  endpoint({ method: 'POST', path: '/graphql', operation: 'SaveUser', body: { kind: 'graphql', fields: { id: 'integer' } }, seen: 4 }),
  endpoint({ method: 'WS', origin: 'ws://app.test', path: '/ws' }),
];

const EVIL = [
  '"; throw new Error("PWNED"); //',
  "'''\nimport os; os.system('PWNED')\n'''",
  '"""\nPWNED = 1\n"""',
  '*/ PWNED(); /*',
  '${PWNED()}',
  '`+PWNED()+`',
  '\\',
  '\\"',
  'a\r\nPWNED()',
  'a\u2028PWNED()',
  'a\u0085PWNED()',
  '\ud800',
  '\u{1f600}',
  '__proto__',
  'constructor',
  'class',
  '',
  '\u0000',
  '{PWNED}',
];
const evilFields = Object.fromEntries(EVIL.map((n, i) => [n, EVIL[(i + 1) % EVIL.length]]));
const HOSTILE: Endpoint[] = EVIL.flatMap((n) => [
  endpoint({ path: `/${n}/{id}`, query: { ...evilFields }, auth: [`header ${n}`, `cookie ${n}`, n], response: { status: [200], types: [n], fields: [n] } }),
  endpoint({ method: 'POST', origin: `http://${n}`, path: `/x/${n}`, operation: n, body: { kind: 'graphql', fields: { ...evilFields } } }),
  endpoint({ method: 'POST', path: `/{${n}}`, body: { kind: 'form', fields: { ...evilFields, [n]: 'file' } } }),
  endpoint({ method: n, path: n }),
]);

function run(cmd: string[], cwd: string): { code: number; out: string } {
  const p = Bun.spawnSync(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' });
  return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
}

function save(name: string, list: Endpoint[]): string {
  const dir = join(tmp.dir, name);
  mkdirSync(dir, { recursive: true });
  const files = apiFiles(list);
  writeFileSync(join(dir, 'api_client.ts'), files.typescript);
  writeFileSync(join(dir, 'api_client.py'), files.python);
  return dir;
}

/** The rules of OpenAPI 3.1 that a wrong generator breaks. */
function checkOpenapi(text: string): any {
  const doc = JSON.parse(text);
  expect(doc.openapi).toBe('3.1.0');
  expect(doc.info).toMatchObject({ title: expect.any(String), version: expect.any(String) });
  const schemes = doc.components.securitySchemes;
  for (const [id, s] of Object.entries<any>(schemes)) {
    expect(id).toMatch(/^[a-zA-Z0-9._-]+$/);
    if (s.type === 'http') expect(['bearer', 'basic', 'digest']).toContain(s.scheme);
    else expect(s).toEqual({ type: 'apiKey', in: expect.stringMatching(/^(header|cookie)$/), name: expect.any(String) });
  }
  const ids: string[] = [];
  const shapes: string[] = [];
  for (const [path, item] of Object.entries<any>(doc.paths)) {
    expect(path).toStartWith('/');
    shapes.push(path.replace(/\{\w+\}/g, '{}'));
    const inPath = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    for (const [method, op] of Object.entries<any>(item)) {
      expect(['get', 'put', 'post', 'delete', 'options', 'head', 'patch']).toContain(method);
      ids.push(op.operationId);
      expect(op.parameters.filter((p: any) => p.in === 'path').map((p: any) => p.name)).toEqual(inPath);
      for (const p of op.parameters) expect(p.required === true).toBe(p.in === 'path');
      const names = op.parameters.map((p: any) => `${p.in} ${p.name}`);
      expect(new Set(names).size).toBe(names.length);
      expect(Object.keys(op.responses).length).toBeGreaterThan(0);
      for (const [code, r] of Object.entries<any>(op.responses)) {
        expect(code).toMatch(/^([1-5]\d\d|default)$/);
        expect(r.description).toBeString();
      }
      for (const need of op.security) for (const id of Object.keys(need)) expect(Object.hasOwn(schemes, id)).toBe(true);
      if (op.requestBody) expect(Object.keys(op.requestBody.content).length).toBeGreaterThan(0);
      expect(op['x-seen']).toBeGreaterThan(0);
    }
  }
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(shapes).size).toBe(shapes.length);
  return doc;
}

describe('the OpenAPI document', () => {
  test('has the parameters, bodies, statuses, credentials and counts of the recording', () => {
    const doc = checkOpenapi(apiFiles(NORMAL).openapi);
    const get = doc.paths['/api/users/{id}'].get;
    expect(get.parameters).toEqual([
      { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
      { name: 'page', in: 'query', schema: { type: 'integer' } },
      { name: 'q', in: 'query', schema: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
    ]);
    expect(Object.keys(get.responses)).toEqual(['200', '404']);
    expect(get.security).toEqual([{ bearer: [], cookie_sid: [] }]);
    expect(get['x-seen']).toBe(3);
    expect(doc.components.securitySchemes).toEqual({
      bearer: { type: 'http', scheme: 'bearer' },
      cookie_sid: { type: 'apiKey', in: 'cookie', name: 'sid' },
      header_x_api_key: { type: 'apiKey', in: 'header', name: 'X-Api-Key' },
      basic: { type: 'http', scheme: 'basic' },
    });
    expect(doc.paths['/login'].post.requestBody.content['application/x-www-form-urlencoded'].schema.properties).toEqual({ user: { type: 'string' }, class: { type: 'string' } });
    expect(Object.keys(doc.paths['/files/{token}/{token_2}'].put.requestBody.content)).toEqual(['multipart/form-data']);
    // two GraphQL operations are one operation of the path
    const graphql = doc.paths['/graphql'].post;
    expect(graphql['x-seen']).toBe(5);
    expect(graphql.requestBody.content['application/json'].schema.properties.operationName.examples).toEqual(['GetUser', 'SaveUser']);
    expect(doc['x-not-http']).toEqual([{ method: 'WS', url: 'ws://app.test/ws', 'x-seen': 1 }]);
  });

  test('stays valid for hostile names, hidden names and no endpoints', () => {
    checkOpenapi(apiFiles(HOSTILE).openapi);
    checkOpenapi(apiFiles([]).openapi);
    const doc = checkOpenapi(apiFiles([endpoint({ origin: 'http://{host}.app.test', path: '/a/{id}', query: { '{field}': 'string' }, auth: ['header {field}'] }), endpoint({ path: '/a/{uuid}' })]).openapi);
    expect(Object.keys(doc.paths)).toEqual(['/a/{id}']);
    expect(doc.paths['/a/{id}'].get['x-hidden-names']).toBe(true);
    expect(doc.servers[0]).toMatchObject({ url: 'http://{host1}.app.test', variables: { host1: { default: 'host' } } });
  });
});

describe('the clients', () => {
  test('the same recording gives the same files', () => {
    expect(apiFiles(structuredClone(NORMAL))).toEqual(apiFiles(NORMAL));
    expect(apiFiles(structuredClone(HOSTILE))).toEqual(apiFiles(HOSTILE));
  });

  test.each([['normal', NORMAL], ['hostile', HOSTILE], ['empty', []]] as Array<[string, Endpoint[]]>)('%s names: both compile', (name, list) => {
    const dir = save(name, list);
    const ts = run([tsc, '--noEmit', '--strict', '--target', 'es2022', '--module', 'esnext', '--lib', 'es2023,dom,dom.iterable', 'api_client.ts'], dir);
    expect(ts).toEqual({ code: 0, out: '' });
    if (python) expect(run([python, '-m', 'py_compile', 'api_client.py'], dir)).toEqual({ code: 0, out: '' });
  }, 60_000);

  test('hostile names stay inside strings and comments, one function per endpoint', () => {
    const { typescript, python: py } = apiFiles(HOSTILE);
    const calls = HOSTILE.filter((e) => ['GET', 'POST'].includes(e.method)).length;
    const tsNames = [...typescript.matchAll(/^export function (\w+)\(/gm)].map((m) => m[1]);
    const pyNames = [...py.matchAll(/^def ([a-z]\w*)\(/gm)].map((m) => m[1]).filter((n) => n !== 'request');
    for (const names of [tsNames, pyNames]) {
      expect(names).toHaveLength(calls);
      expect(new Set(names).size).toBe(calls);
    }
    for (const code of [typescript, py]) expect(code).toMatch(/^[\x20-\x7e\n]*$/);
    const bare = (code: string, line: string) => code.split('\n').filter((l) => !l.trimStart().startsWith(line)).join('\n').replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
    // an identifier is made of the name's words, in lower or Pascal case
    expect(bare(typescript, '//')).not.toContain('PWNED');
    expect(bare(py, '#')).not.toContain('PWNED');
  });

  test('they send what was recorded, with credentials from the environment only', async () => {
    const seen: Array<{ line: string; auth: Array<string | null>; type: string; body: string }> = [];
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: async (req) => {
        const u = new URL(req.url);
        seen.push({ line: `${req.method} ${u.pathname}${u.search}`, auth: ['authorization', 'cookie', 'x-api-key'].map((h) => req.headers.get(h)), type: (req.headers.get('content-type') ?? '').split(';')[0], body: await req.text() });
        return new Response('', { status: 302, headers: { location: '/followed' } });
      },
    });
    try {
      const dir = save('live', NORMAL.map((e) => ({ ...e, origin: `http://127.0.0.1:${server.port}` })));
      const env = { API_TOKEN: 'tok', API_COOKIE: 'sid=1', API_BASIC: 'u:p', API_HEADER_X_API_KEY: 'key' };
      writeFileSync(
        join(dir, 'use.ts'),
        `import * as c from './api_client';
const r = await c.getApiUsersById('a/b', { page: 2, q: 'x y' });
await c.postApiUsersById(1, { name: 'n', admin: true });
await c.postLogin({ user: 'u', class: 'k' });
await c.putFilesByTokenByToken2('a', 'b', { doc: new Blob(['DOC']), note: 'hi' });
await c.postGraphqlGetUser('query', { id: '1' });
console.log(r.status);`,
      );
      writeFileSync(
        join(dir, 'use.py'),
        `import api_client as c
r = c.get_api_users_by_id("a/b", {"page": 2, "q": "x y"})
c.post_api_users_by_id(1, {"name": "n", "admin": True})
c.post_login({"user": "u", "class": "k"})
c.put_files_by_token_by_token_2("a", "b", {"doc": b"DOC", "note": "hi"})
c.post_graphql_get_user("query", {"id": "1"})
print(r.status)`,
      );
      for (const cmd of [[process.execPath, 'use.ts'], ...(python ? [[python, 'use.py']] : [])]) {
        seen.length = 0;
        const p = Bun.spawn(cmd, { cwd: dir, env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe' });
        expect([await new Response(p.stdout).text(), await new Response(p.stderr).text()]).toEqual(['302\n', '']);
        expect(seen.map((s) => s.line)).toEqual(['GET /api/users/a%2Fb?page=2&q=x+y', 'POST /api/users/1', 'POST /login', 'PUT /files/a/b', 'POST /graphql']);
        expect(seen.map((s) => s.auth)).toEqual([['Bearer tok', 'sid=1', null], [null, null, 'key'], [null, null, null], [`Basic ${btoa('u:p')}`, null, null], [null, null, null]]);
        expect(seen.map((s) => s.type)).toEqual(['', 'application/json', 'application/x-www-form-urlencoded', 'multipart/form-data', 'application/json']);
        expect(JSON.parse(seen[1].body)).toEqual({ name: 'n', admin: true });
        expect(seen[2].body).toBe('user=u&class=k');
        expect(seen[3].body).toMatch(/name="doc"; filename=[^]*DOC[^]*name="note"\r\n\r\nhi\r\n/);
        expect(JSON.parse(seen[4].body)).toEqual({ operationName: 'GetUser', query: 'query', variables: { id: '1' } });
      }
    } finally {
      await server.stop(true);
    }
  }, 60_000);

  test('two hosts never share a credential variable', () => {
    const { typescript } = apiFiles([endpoint({ auth: ['bearer'] }), endpoint({ origin: 'http://other.test', auth: ['bearer'] })]);
    expect(typescript.match(/API_TOKEN_\w+/g)).toEqual(['API_TOKEN_APP_TEST', 'API_TOKEN_OTHER_TEST']);
  });
});
