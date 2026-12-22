/**
 * The Convert and Look up tools' logic (features/review/codec.ts).
 *
 *   bun test packages/web/test/codec.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { deflateRawSync, deflateSync, gzipSync } from 'node:zlib';
import { CODEC_MAX_CHARS, detect, lookup, OPS, RESOURCES, runOp, type Op } from '../src/features/review/codec';

const ok = async (op: Op, text: string) => {
  const r = await runOp(op, text);
  if (!r.ok) throw new Error(`${op}: ${r.error}`);
  return r.value;
};
const b64url = (s: string) => Buffer.from(s).toString('base64url');

describe('runOp', () => {
  const text = 'Grüße, 世界 🔐 <a href="x">&\'</a> +%';
  for (const kind of ['base64', 'url', 'hex', 'html'] as const)
    test(`${kind} round trip with text that is not ASCII`, async () => {
      const coded = await ok(`${kind}-encode`, text);
      expect(coded).not.toBe(text);
      expect(await ok(`${kind}-decode`, coded)).toBe(text);
    });

  test('known values', async () => {
    expect(await ok('base64-encode', 'é')).toBe('w6k=');
    expect(await ok('hex-encode', 'é')).toBe('c3a9');
    expect(await ok('hex-decode', '0x68 \\x69')).toBe('hi');
    expect(await ok('url-decode', 'a+b%20c')).toBe('a b c');
    expect(await ok('html-decode', '&lt;&#x41;&#66;&unknown;&#0;')).toBe('<AB&unknown;&#0;');
    expect(await ok('rot13', 'Hello, Zed')).toBe('Uryyb, Mrq');
    expect(await ok('rot13', await ok('rot13', 'Hello, Zed'))).toBe('Hello, Zed');
  });

  test('base64url without padding', async () => {
    const coded = b64url('??>>~~é');
    expect(coded).toMatch(/[-_]/);
    expect(coded).not.toContain('=');
    expect(await ok('base64-decode', coded)).toBe('??>>~~é');
  });

  test('bytes that are not text show as hex', async () => {
    expect(await ok('base64-decode', '/wD+')).toBe('Not text, shown as hex:\nff 00 fe');
    expect(await ok('hex-decode', 'ff00fe')).toBe('Not text, shown as hex:\nff 00 fe');
  });

  test('hashes', async () => {
    expect(await ok('SHA-256', 'abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await ok('SHA-1', 'abc')).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
  });

  test('a JWT is read, and never called verified', async () => {
    const [head, body] = [b64url('{"alg":"none"}'), b64url('{"sub":"zoë"}')];
    const bare = await ok('jwt', `Bearer ${head}.${body}.`);
    expect(bare).toContain('"alg": "none"');
    expect(bare).toContain('"sub": "zoë"');
    expect(bare).toEndWith('This token has no signature.');
    expect(await ok('jwt', `${head}.${body}.c2ln`)).toEndWith('The signature was not checked.');
  });

  test('bad, empty and oversized input is an error, not a throw', async () => {
    const bad: Array<[Op, string]> = [
      ['base64-decode', '***'],
      ['url-decode', '%zz'],
      ['url-encode', '\ud800'],
      ['hex-decode', 'abc'],
      ['hex-decode', 'zz'],
      ['jwt', 'only.two'],
      ['jwt', 'a.b.c'],
    ];
    for (const [op, text] of bad) {
      const r = await runOp(op, text);
      expect(r.ok === false && r.error.startsWith('Could not read it')).toBe(true);
    }
    for (const { value } of OPS) {
      expect((await runOp(value, '')).ok).toBe(false);
      const big = await runOp(value, 'a'.repeat(CODEC_MAX_CHARS + 1));
      expect(big.ok === false && big.error.startsWith('Too long')).toBe(true);
    }
  });
});

describe('detect', () => {
  const found = async (text: string) => {
    const r = await detect(text);
    if (!r.ok) throw new Error(r.error);
    return r.value;
  };
  const names = async (text: string) => (await found(text)).steps.map((s) => s.name);
  const b64 = (s: string | Uint8Array) => Buffer.from(s).toString('base64');
  const json = '{"user":"zoë","role":"admin"}';
  const pretty = JSON.stringify(JSON.parse(json), null, 2);
  const words = 'hello there, this is secret';

  test('each format alone', async () => {
    const hexed = Buffer.from(words).toString('hex');
    const pairs = hexed.match(/../g)!;
    const cases: Array<[string, string[], string]> = [
      ['a%20b%3Dc%26d', ['URL decode'], 'a b=c&d'],
      [b64(words), ['Base64 decode'], words],
      ['4pyTIG9r', ['Base64 decode'], '✓ ok'],
      ['aGk=', ['Base64 decode'], 'hi'],
      // what PowerShell's -EncodedCommand takes
      [Buffer.from('Get-Process | Out-File p.txt', 'utf16le').toString('base64'), ['Base64 decode'], 'Get-Process | Out-File p.txt'],
      [b64url('??>>~~é and more'), ['Base64url decode'], '??>>~~é and more'],
      [b64(words).match(/.{1,8}/g)!.join('\n'), ['Base64 decode'], words],
      [hexed, ['Hex decode'], words],
      [`0x${hexed}`, ['Hex decode'], words],
      [pairs.map((p) => `\\x${p}`).join(''), ['Hex decode'], words],
      [pairs.join(' '), ['Hex decode'], words],
      [pairs.join(':'), ['Hex decode'], words],
      ['&lt;b&gt;&#x41;&amp;', ['HTML entities decode'], '<b>A&'],
      ['\\u0068\\u0069 \\u{1F510} caf\\xc3\\xa9', ['Unescape'], 'hi 🔐 café'],
      ['01101000 01101001', ['Binary decode'], 'hi'],
      ['NBSWY3DPEB3W64TMMQ======', ['Base32 decode'], 'hello world'],
      [json, ['JSON'], pretty],
      ['1700000000', ['Unix time'], '2023-11-14 22:13:20 UTC'],
      ['1700000000123', ['Unix time'], '2023-11-14 22:13:20.123 UTC'],
      [deflateRawSync(words).toString('base64'), ['Base64 decode', 'Deflate decompress'], words],
      [deflateSync(words).toString('base64'), ['Base64 decode', 'Zlib decompress'], words],
    ];
    for (const [input, steps, text] of cases) {
      const r = await found(input);
      expect([input, r.steps.map((s) => s.name), r.text]).toEqual([input, steps, text]);
    }
  });

  test('a JWT, with and without Bearer', async () => {
    const jwt = `${b64url('{"alg":"HS256"}')}.${b64url('{"sub":"1"}')}.c2ln`;
    for (const input of [jwt, `Bearer ${jwt}`]) {
      const r = await found(input);
      expect(r.steps.map((s) => s.op)).toEqual(['jwt']);
      expect(r.text).toContain('"sub": "1"');
    }
  });

  test('three layers, outermost first, with the text after each', async () => {
    const coded = encodeURIComponent(b64(gzipSync(json)));
    expect(coded).toContain('%');
    const r = await found(coded);
    expect(r.steps.map((s) => s.name)).toEqual(['URL decode', 'Base64 decode', 'Gzip decompress', 'JSON']);
    expect(r.steps[0].text).toBe(decodeURIComponent(coded));
    expect(r.steps[1].text).toStartWith('Not text, shown as hex:\n1f 8b');
    expect(r.steps[2].text).toBe(json);
    expect(r.text).toBe(pretty);
  });

  test('stops at eight layers', async () => {
    let s = words;
    for (let i = 0; i < 10; i++) s = b64(s);
    expect((await found(s)).steps).toHaveLength(8);
  });

  test('ordinary text is left alone', async () => {
    const plain = [
      'password', 'invoice', 'Password', 'ADMINISTRATOR', 'Administrator', 'deadbeef cafe', 'deadbeef', 'cafebabe', 'face feed', 'decade added', '1234', '41424344', '3.14159',
      'https://example.com/a/b', 'https://example.com/search?q=a+b', 'src/api/invoices.ts:41', '/usr/local/bin/node', 'src/features/review', 'C:\\Users\\xavier\\notes',
      'The quick brown fox jumps over the lazy dog.', 'const total = items.reduce((a, b) => a + b.price, 0);\nif (total > 100) console.log(`big: ${total}%`);',
      'printf("%d: %02x\\n", i, byte);', 'const re = /[\\x00-\\x1f]/g; // control', 'internationalization', 'getElementById', 'my-component-name', 'MZ is two letters',
      'findings', 'Meetings', 'Question', 'MemoryPage', 'PENDING_ID', 'KEYWORDS', 'env=', 'alt=', '0x20', '0x2e',
    ];
    for (const text of plain) expect([text, await names(text)]).toEqual([text, []]);
  });

  test('a hash, UUID or PEM block is named and left alone', async () => {
    const named: Array<[string, RegExp]> = [
      ['550e8400-e29b-41d4-a716-446655440000', /^UUID/],
      ['5f4dcc3b5aa765d61d8327deb882cf99', /^MD5 or NTLM hash/],
      ['2fd4e1c67a2d28fced849ee1bb76e7391b93eb12', /^SHA-1 hash/],
      ['ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', /^SHA-256 hash/],
      ['ab'.repeat(64), /^SHA-512 hash/],
      ['-----BEGIN PUBLIC KEY-----\nMFkw\n-----END PUBLIC KEY-----', /^PEM block/],
      [`$2b$12$${'a'.repeat(53)}`, /^bcrypt/],
      ['$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA', /^argon2/],
    ];
    for (const [text, what] of named) {
      const r = await found(text);
      expect([r.steps, r.text]).toEqual([[], text]);
      expect(r.found).toMatch(what);
    }
    // 32 hex digits that spell clear text are hex
    expect((await found(Buffer.from('sixteen letters!').toString('hex'))).text).toBe('sixteen letters!');
  });

  test('a decompression bomb is refused', async () => {
    const zeros = Buffer.alloc(20_000_000);
    for (const bomb of [gzipSync(zeros), deflateSync(zeros), deflateRawSync(zeros)].map((b) => b.toString('base64'))) {
      const r = await detect(bomb);
      expect(r.ok === false && r.error).toContain('unpacks past 200,000 bytes');
    }
  });

  test('deep brackets are not indented into millions of characters', async () => {
    const deep = '['.repeat(4000) + ']'.repeat(4000);
    for (const input of [deep, gzipSync(deep).toString('base64')]) expect((await found(input)).text).toBe(deep);
    // ordinary nesting still is, and brackets inside a string do not count
    expect((await found(JSON.stringify({ a: '['.repeat(5000), b: [1] }))).text).toContain('\n  "b": [\n    1\n  ]');
  });

  test('broken and oversized input does not throw', async () => {
    const cut = gzipSync(words).subarray(0, 15).toString('base64');
    expect((await found(cut)).found).toContain('damaged');
    for (const text of ['%zz', '%ff%fe', '\\u{ffffff}', '\ud800', '***', 'eyJhIjoxfQ.bm90.x', '{bad', '&#99999999;']) expect((await detect(text)).ok).toBe(true);
    expect((await detect('  ')).ok).toBe(false);
    const big = await detect('a'.repeat(CODEC_MAX_CHARS + 1));
    expect(big.ok === false && big.error.startsWith('Too long')).toBe(true);
    expect((await detect('a'.repeat(CODEC_MAX_CHARS))).ok).toBe(true);
  });
});

describe('lookup', () => {
  const urls = (t: string) => lookup(t)!.links.map((l) => l.url);

  test('knows a CVE, CWE, domain, URL, hash and keyword', () => {
    expect(lookup('  ')).toBeNull();
    expect(lookup(' cve-2021-44228 ')!.kind).toBe('CVE');
    expect(urls('cve-2021-44228')).toContain('https://nvd.nist.gov/vuln/detail/CVE-2021-44228');
    expect(lookup('CWE-79')).toEqual({ kind: 'CWE', links: [{ label: 'MITRE CWE', url: 'https://cwe.mitre.org/data/definitions/79.html' }] });
    expect(lookup('Example.com')!.kind).toBe('Domain');
    expect(urls('https://app.example.com:8443/a?b=c#d')).toEqual(['https://crt.sh/?q=app.example.com', 'https://www.wappalyzer.com/lookup/app.example.com/']);
    expect(lookup('a'.repeat(32))!.kind).toBe('MD5 or NTLM hash');
    expect(lookup('b'.repeat(64))!.kind).toBe('SHA-256 hash');
    // the hash itself is not put in a link
    expect(urls('b'.repeat(64)).join()).not.toContain('bbbb');
    expect(lookup('apache struts')!.kind).toBe('Product or keyword');
  });

  test('a crafted value cannot break out of a link', () => {
    const crafted = ['"><script>alert(1)</script>', "x' onclick='y", 'a b/../../c', 'javascript:alert(1)', '//evil.example/x', 'x&resultType=y#z', 'CVE-2021-44228" x', 'https://user@evil.com/"', 'example.com" onload="x', '\ud83d'];
    for (const text of crafted) {
      const plain = urls('zzz');
      const got = urls(text);
      expect(got.length).toBeGreaterThan(0);
      for (const [i, url] of got.entries()) {
        expect(url).toStartWith('https://');
        expect(url).not.toMatch(/["'<>\s\\]/);
        if (lookup(text)!.kind !== 'Product or keyword') continue;
        // same site, path and parameters as a harmless word: only the value differs
        const rest = url.slice(plain[i].indexOf('zzz'));
        expect(url.slice(0, plain[i].indexOf('zzz'))).toBe(plain[i].split('zzz')[0]);
        expect(rest.replace(plain[i].split('zzz')[1], '')).not.toMatch(/[/&#?=:]/);
      }
    }
  });

  test('the fixed links are https too', () => {
    for (const l of RESOURCES.flatMap((g) => g.links)) expect(l.url).toStartWith('https://');
  });
});
