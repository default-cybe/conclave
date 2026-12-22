/**
 * browser_capture's reducer (browser/endpoints.ts): path templates, types, the
 * kind of auth, sibling collapse and caps, and that no value comes through.
 * No browser needed.
 */
import { describe, expect, test } from 'bun:test';
import { EndpointRecorder, endpointLines, templateSegment, typeOf, type Exchange } from '../../src/browser/endpoints';

const O = 'https://app.acme.com';
const JSON_TYPE = { 'content-type': 'application/json; charset=utf-8' };
const ex = (path: string, over: Partial<Exchange> = {}): Exchange => ({ method: 'GET', url: `${O}${path}`, headers: {}, status: 200, responseHeaders: JSON_TYPE, ...over });
const record = (...xs: Exchange[]) => {
  const r = new EndpointRecorder();
  for (const x of xs) r.add(x);
  return r.list();
};

describe('path templates', () => {
  test.each([
    ['42', '{id}'],
    ['3f2504e0-4f89-41d3-9a0c-0305e82c3301', '{uuid}'],
    ['2026-12-22', '{date}'],
    ['kai%40example.com', '{email}'],
    ['d41d8cd98f00b204e9800998ecf8427e', '{hash}'],
    ['dGhpcyBpcyBhIHRva2Vu', '{segment}'],
    ['order-20261222', '{segment}'],
    ['V1StGXR8_Z5jdHi6B-myT', '{token}'],
    ['a%20b', '{segment}'],
  ])('%s is %s', (raw, want) => expect(templateSegment(raw)).toBe(want));

  test.each(['users', 'v2', 'oauth2', 'user-profile', 'getUserV2Profile', 'index.html', 'feedbackface', 'internationalization', ''])('%s stays', (s) => expect(templateSegment(s)).toBe(s));
});

test('types: JSON values by kind, query and form text by what it holds', () => {
  expect([1, 1.5, true, null, [], {}, 'x', '1'].map((v) => typeOf(v))).toEqual(['integer', 'number', 'boolean', 'null', 'array', 'object', 'string', 'string']);
  expect(['1', '1.5', 'true', '', 'a@b.co', 'https://x.y/z', '2026-12-22', 'x'].map((v) => typeOf(v, true))).toEqual(['integer', 'number', 'boolean', 'empty', 'email', 'url', 'date', 'string']);
});

describe('auth kind', () => {
  const auth = (headers: Record<string, string>) => record(ex('/a', { headers }))[0].auth;
  test('names the kind and the cookie or header, never the value', () => {
    expect(auth({})).toEqual(['none']);
    expect(auth({ authorization: 'Bearer abc.def.ghi' })).toEqual(['bearer']);
    expect(auth({ authorization: 'Basic a2FpOmh1bnRlcjI=' })).toEqual(['basic']);
    expect(auth({ cookie: 'sid=zzzzzzz; theme=dark' })).toEqual(['cookie sid', 'cookie theme']);
    expect(auth({ 'x-api-key': 'k-1234567' })).toEqual(['header x-api-key']);
    expect(auth({ 'x-csrf-token': 'k-1234567', 'sec-fetch-site': 'same-origin' })).toEqual(['none']);
  });
});

describe('bodies', () => {
  test('JSON, form, multipart and GraphQL field names with types', () => {
    const post = (path: string, type: string, body: string) => ex(path, { method: 'POST', headers: { 'content-type': type }, body });
    const list = record(
      post('/json', 'application/json', '{"name":"Kai","age":30,"tags":[]}'),
      post('/form', 'application/x-www-form-urlencoded', 'q=hello&page=2'),
      post('/multi', 'multipart/form-data; boundary=B', '--B\r\nContent-Disposition: form-data; name="title"\r\n\r\nhi\r\n--B\r\nContent-Disposition: form-data; name="doc"; filename="secret-plan.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF\r\n--B--\r\n'),
      post('/graphql', 'application/json', '{"operationName":"GetUser","query":"query GetUser($id: ID!) { user(id: $id) { name } }","variables":{"id":"7"}}'),
    );
    expect(list.map((e) => [e.path, e.operation, e.body])).toEqual([
      ['/form', undefined, { kind: 'form', fields: { q: 'string', page: 'integer' } }],
      ['/graphql', 'GetUser', { kind: 'graphql', fields: { id: 'string' } }],
      ['/json', undefined, { kind: 'json', fields: { name: 'string', age: 'integer', tags: 'array' } }],
      ['/multi', undefined, { kind: 'form', fields: { title: 'string', doc: 'file' } }],
    ]);
  });
});

test('three siblings with the same response shape become one endpoint; other shapes stay apart', () => {
  const user = (n: string) => ex(`/users/${n}`, { responseBody: '{"id":1,"email":"x@y.zz"}' });
  const two = record(user('alice'), user('bob'));
  expect(two.map((e) => e.path)).toEqual(['/users/alice', '/users/bob']);
  const r = record(user('alice'), user('bob'), user('carol'), user('dave'), ex('/users/settings', { responseBody: '{"theme":"dark"}' }));
  expect(r.map((e) => [e.path, e.seen])).toEqual([
    ['/users/{name}', 4],
    ['/users/settings', 1],
  ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))) as never);
});

test('facts: with and without auth, and a write with no anti-forgery field', () => {
  const list = record(
    ex('/me'),
    ex('/me', { headers: { authorization: 'Bearer abcdefgh' } }),
    ex('/save', { method: 'POST' }),
    ex('/safe', { method: 'POST', headers: { 'x-csrf-token': 'abcdefgh' } }),
    ex('/form', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'authenticity_token=abcdefgh' }),
  );
  expect(Object.fromEntries(list.map((e) => [e.path, e.facts]))).toEqual({ '/me': ['called both with and without auth'], '/save': ['no CSRF token field seen'], '/safe': [], '/form': [] });
});

describe('no value comes through', () => {
  // words only, so nothing but the credential rule can catch them
  const S = { header: 'marigoldtrumpet', cookie: 'velvetharbour', query: 'copperlantern', body: 'winterorchard', answer: 'silverthicket' };

  test('a value seen in a credential position is not kept as a name, before or after it is seen', () => {
    const list = record(
      ex(`/x/${S.header}`),
      ex(`/y/${S.cookie}?${S.query}=1`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ [S.body]: 1 }), responseBody: JSON.stringify({ [S.answer]: 1 }) }),
      ex(`/z?access_token=${S.query}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${S.header}`, cookie: `sid=${S.cookie}`, 'content-type': 'application/json' },
        body: JSON.stringify({ password: S.body }),
        responseBody: JSON.stringify({ session: { a: S.answer } }),
      }),
      ex(`/x/${S.header}-${S.cookie}`),
    );
    const text = `${JSON.stringify(list)}\n${endpointLines(list).join('\n')}`;
    for (const v of Object.values(S)) expect(text).not.toContain(v);
    expect(text).toContain('/x/{token}');
    expect(text).toContain('access_token');
  });

  test('ordinary values are not in the output either', () => {
    const text = JSON.stringify(record(ex('/s?q=PLAINVALUE&n=5', { method: 'POST', headers: { 'content-type': 'application/json', 'x-trace': 'TRACEVALUE' }, body: '{"note":"BODYVALUE"}', responseBody: '{"title":"ANSWERVALUE"}' })));
    for (const v of ['PLAINVALUE', 'TRACEVALUE', 'BODYVALUE', 'ANSWERVALUE']) expect(text).not.toContain(v);
  });
});

test('caps: 500 endpoints, 60 fields, and a body over 2 MB is not read', () => {
  const word = (i: number) => [...String(i)].map((d) => 'abcdefghij'[Number(d)]).join('');
  const r = new EndpointRecorder();
  for (let i = 0; i < 510; i++) r.add(ex(`/p/${word(i)}`));
  expect(r.list()).toHaveLength(500);
  expect(r.dropped).toBe(10);

  const many = JSON.stringify(Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`f${word(i)}`, 1])));
  const query = Array.from({ length: 80 }, (_, i) => `q${word(i)}=1`).join('&');
  const [e] = record(ex(`/f?${query}`, { method: 'POST', headers: JSON_TYPE, body: many, responseBody: many }));
  expect([Object.keys(e.query).length, Object.keys(e.body!.fields).length, e.response.fields.length]).toEqual([60, 60, 60]);

  const big = JSON.stringify({ blob: 'x'.repeat(2_000_001) });
  const [b] = record(ex('/big', { method: 'POST', headers: JSON_TYPE, body: big, responseBody: big }));
  expect(b.body).toBeUndefined();
  expect(b.response.fields).toEqual([]);
});
