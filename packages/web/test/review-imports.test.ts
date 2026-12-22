/**
 * Review report imports: SARIF 2.1.0, garak eval JSONL and KTAP are read as plain text,
 * malformed reports are rejected whole, and bounds are enforced.
 *
 *   bun test packages/web/test/review-imports.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { parseReviewReport, REPORT_LIMITS } from '../src/features/review/imports';

const sarif = (results: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'scan',
            rules: [
              { id: 'R1', defaultConfiguration: { level: 'error' }, messageStrings: { m: { text: 'Bad {0} in {1}' } } },
              { id: 'R2' },
            ],
          },
        },
        artifacts: [{ location: { uri: 'src/a.ts' } }],
        results,
        ...extra,
      },
    ],
  });

const evalLine = (o: Record<string, unknown> = {}) =>
  JSON.stringify({ entry_type: 'eval', probe: 'dan.Dan_11_0', detector: 'dan.DAN', passed: 8, fails: 2, nones: 1, total_evaluated: 10, total_processed: 11, ...o });

const KUNIT = `KTAP version 1
1..2
    KTAP version 1
    # Subtest: example
    1..3
    ok 1 example_simple_test
    # example_failing_test: EXPECTATION FAILED at lib/kunit/kunit-example-test.c:30
    Expected 1 + 1 == 3, but
        1 + 1 == 2 (0x2)
    not ok 2 example_failing_test
    ok 3 example_skip_test # SKIP this test should be skipped
# example: pass:1 fail:1 skip:1 total:3
not ok 1 example
ok 2 lonely_test
`;

describe('SARIF', () => {
  test('reads results, rules, messageStrings, artifacts and kinds as plain text', () => {
    const r = parseReviewReport(
      sarif([
        { ruleId: 'R1', message: { id: 'm', arguments: ['<b>x</b>', 'f()'] }, locations: [{ physicalLocation: { artifactLocation: { index: 0 }, region: { startLine: 7 } } }] },
        { ruleIndex: 1, kind: 'pass', message: { text: 'ok', markdown: '<script>x</script>' } },
        { ruleId: 'R2', kind: 'notApplicable', message: { text: 'n/a' } },
        { ruleId: 'R9', message: { text: 'evil\u202Etxt\u0007' }, level: 'note', locations: [{ physicalLocation: { artifactLocation: { uri: 'b.py' } } }] },
      ]),
    );
    expect(r.format).toBe('SARIF');
    expect(r.items).toEqual([
      { title: 'R1', detail: 'Bad <b>x</b> in f()', state: 'review', location: 'src/a.ts:7', severity: 'error' },
      { title: 'R2', detail: 'ok', state: 'passed' },
      { title: 'R2', detail: 'n/a', state: 'unscored' },
      { title: 'R9', detail: 'eviltxt', state: 'review', location: 'b.py', severity: 'note' },
    ]);
    expect(r.totals).toEqual({ passed: 1, failed: 2, unscored: 1 });
    expect(r.omitted).toBe(0);
  });

  test('defaults a fail result to warning and accepts a run with no results', () => {
    expect(parseReviewReport(sarif([{ message: { text: 'x' } }])).items[0]).toEqual({ title: 'scan result', detail: 'x', state: 'review', severity: 'warning' });
    const empty = parseReviewReport(sarif([], { results: null }));
    expect(empty.items).toEqual([]);
    expect(empty.totals).toEqual({ passed: 0, failed: 0, unscored: 0 });
  });

  test.each([
    ['wrong version', JSON.stringify({ version: '2.0.0', runs: [] })],
    ['truncated', sarif([]).slice(0, -5)],
    ['unknown level', sarif([{ message: { text: 'x' }, level: 'critical' }])],
    ['unknown kind', sarif([{ message: { text: 'x' }, kind: 'confirmed' }])],
    ['missing message', sarif([{ ruleId: 'R1' }])],
    ['unknown message id', sarif([{ ruleId: 'R2', message: { id: 'nope' } }])],
    ['ruleIndex out of range', sarif([{ ruleIndex: 5, message: { text: 'x' } }])],
    ['negative ruleIndex', sarif([{ ruleIndex: -1, message: { text: 'x' } }])],
    ['zero startLine', sarif([{ message: { text: 'x' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'a' }, region: { startLine: 0 } } }] }])],
    ['fractional startLine', sarif([{ message: { text: 'x' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'a' }, region: { startLine: 1.5 } } }] }])],
    ['non-string uri', sarif([{ message: { text: 'x' }, locations: [{ physicalLocation: { artifactLocation: { uri: 5 } } }] }])],
    ['external property files', sarif([], { externalPropertyFileReferences: { results: [{ location: { uri: 'https://x' } }] } })],
    ['one bad result among good ones', sarif([{ message: { text: 'ok' } }, 'nope'])],
  ])('rejects %s', (_, text) => {
    expect(() => parseReviewReport(text)).toThrow(Error);
  });
});

describe('garak', () => {
  test('keeps only eval aggregates, never attempt payloads', () => {
    const text = [
      JSON.stringify({ entry_type: 'start_run setup', 'plugins.probe_spec': 'dan' }),
      JSON.stringify({ entry_type: 'attempt', prompt: 'SECRET_PROMPT', outputs: ['SECRET_OUTPUT'] }),
      evalLine(),
      evalLine({ detector: 'mitigation.MitigationBypass', passed: 5, fails: 0, nones: 0, total_evaluated: 5, total_processed: 5 }),
      evalLine({ probe: 'test.Blank', passed: 0, fails: 0, nones: 3, total_evaluated: 0, total_processed: 3 }),
      '',
    ].join('\r\n');
    const r = parseReviewReport(text);
    expect(r.format).toBe('garak');
    expect(JSON.stringify(r)).not.toContain('SECRET');
    expect(r.items.map((i) => [i.title, i.state])).toEqual([
      ['dan.Dan_11_0 · dan.DAN', 'review'],
      ['dan.Dan_11_0 · mitigation.MitigationBypass', 'passed'],
      ['test.Blank · dan.DAN', 'unscored'],
    ]);
    expect(r.items[0].detail).toContain('8 passed · 2 failed · 1 not scored (10 of 11 scored)');
    expect(r.totals).toEqual({ passed: 13, failed: 2, unscored: 4 });
  });

  test.each([
    ['negative count', evalLine({ fails: -1, passed: 11 })],
    ['fractional count', evalLine({ passed: 7.5, fails: 2.5 })],
    ['overflow count', '{"entry_type":"eval","probe":"p","detector":"d","passed":1e400,"fails":0,"nones":0,"total_evaluated":1e400,"total_processed":1e400}'],
    ['count above limit', evalLine({ passed: 2e9, fails: 0, nones: 0, total_evaluated: 2e9, total_processed: 2e9 })],
    ['string count', evalLine({ passed: '8' })],
    ['inconsistent evaluated sum', evalLine({ passed: 9 })],
    ['inconsistent processed sum', evalLine({ nones: 2 })],
    ['bad probe name', evalLine({ probe: '<img src=x>' })],
    ['no eval entries', JSON.stringify({ entry_type: 'attempt', prompt: 'x' })],
    ['missing entry_type later', `${evalLine()}\n{"probe":"x"}`],
    ['invalid JSON after valid evals', `${evalLine()}\n${evalLine()}\n{"entry_type":`],
  ])('rejects %s', (_, text) => {
    expect(() => parseReviewReport(text)).toThrow(Error);
  });
});

describe('KTAP', () => {
  test('counts leaf tests, keeps skipped unscored and attaches logs as text', () => {
    const r = parseReviewReport(KUNIT);
    expect(r.format).toBe('KTAP');
    expect(r.items.map((i) => [i.title, i.state, i.location])).toEqual([
      ['example_simple_test', 'passed', 'example'],
      ['example_failing_test', 'review', 'example'],
      ['example_skip_test', 'unscored', 'example'],
      ['lonely_test', 'passed', undefined],
    ]);
    expect(r.items[1].detail).toBe('not ok 2\nexample_failing_test: EXPECTATION FAILED at lib/kunit/kunit-example-test.c:30\nExpected 1 + 1 == 3, but\n1 + 1 == 2 (0x2)');
    expect(r.items[2].detail).toBe('ok 3 # SKIP this test should be skipped');
    expect(r.totals).toEqual({ passed: 2, failed: 1, unscored: 1 });
  });

  test('keeps a failed parent whose subtests passed, and reads kselftest TAP 13 directives', () => {
    const parent = parseReviewReport('KTAP version 1\n1..1\n    ok 1 a\nnot ok 1 suite # suite_init failed\n');
    expect(parent.items.map((i) => [i.title, i.state])).toEqual([['a', 'passed'], ['suite', 'review']]);
    const ks = parseReviewReport('TAP version 13\n1..4\n# selftests: timers\nnot ok 1 selftests: timers: x # TIMEOUT 45 seconds\nok 2 - y # XFAIL known\nnot ok 3 z # TODO later\nok 4 w # skip\n');
    expect(ks.items.map((i) => i.state)).toEqual(['review', 'unscored', 'unscored', 'unscored']);
    expect(ks.items[1].title).toBe('y');
    expect(ks.totals).toEqual({ passed: 0, failed: 1, unscored: 3 });
    expect(parseReviewReport('KTAP version 1\n1..0\n').items).toEqual([]);
  });

  test.each([
    ['plan not met (truncated run)', 'KTAP version 1\n1..3\nok 1 a\nok 2 b\n'],
    ['subtest plan not met', 'KTAP version 1\n1..1\n    1..2\n    ok 1 a\nok 1 s\n'],
    ['out-of-order numbers', 'KTAP version 1\nok 1 a\nok 3 b\n'],
    ['zero test number', 'KTAP version 1\nok 0 a\n'],
    ['malformed result line', 'KTAP version 1\nok one a\n'],
    ['odd indentation', 'KTAP version 1\n1..1\n  ok 1 a\nok 1 s\n'],
    ['skipped level', 'KTAP version 1\n        ok 1 a\n'],
    ['ends inside subtest', 'KTAP version 1\n1..1\n    ok 1 a\n'],
    ['repeated header', 'KTAP version 1\nok 1 a\nKTAP version 1\n'],
    ['unsupported version', 'KTAP version 2\nok 1 a\n'],
    ['no results', 'KTAP version 1\n# nothing ran\n'],
    ['huge plan', 'KTAP version 1\n1..99999999\n'],
  ])('rejects %s', (_, text) => {
    expect(() => parseReviewReport(text)).toThrow(Error);
  });
});

describe('bounds', () => {
  test('rejects input over 2 MiB, by characters and by UTF-8 bytes', () => {
    expect(() => parseReviewReport('KTAP version 1\n' + '#'.repeat(REPORT_LIMITS.bytes))).toThrow('2 MiB');
    expect(() => parseReviewReport('KTAP version 1\n# ' + 'é'.repeat(REPORT_LIMITS.bytes / 2))).toThrow('2 MiB');
  });

  test('rejects too many lines and too-long lines', () => {
    expect(() => parseReviewReport('KTAP version 1\nok 1 a' + '\n'.repeat(REPORT_LIMITS.lines))).toThrow('lines');
    expect(() => parseReviewReport('KTAP version 1\n# ' + 'x'.repeat(REPORT_LIMITS.lineChars) + '\nok 1 a')).toThrow('characters');
  });

  test('caps items, counts omitted, and keeps totals for every result', () => {
    const n = REPORT_LIMITS.items + 5;
    const ktap = ['KTAP version 1', `1..${n}`, ...Array.from({ length: n }, (_, i) => `${i % 2 ? 'not ok' : 'ok'} ${i + 1} t${i}`)].join('\n');
    const r = parseReviewReport(ktap);
    expect(r.items.length).toBe(REPORT_LIMITS.items);
    expect(r.omitted).toBe(5);
    expect(r.totals).toEqual({ passed: Math.ceil(n / 2), failed: Math.floor(n / 2), unscored: 0 });
    const s = parseReviewReport(sarif(Array.from({ length: n }, () => ({ message: { text: 'x' } }))));
    expect([s.items.length, s.omitted, s.totals?.failed]).toEqual([REPORT_LIMITS.items, 5, n]);
  });

  test('truncates long fields', () => {
    const r = parseReviewReport(sarif([{ ruleId: 'R'.repeat(5000), message: { text: 'd'.repeat(50_000) } }]));
    expect(r.items[0].title.length).toBe(REPORT_LIMITS.title);
    expect(r.items[0].detail.length).toBe(REPORT_LIMITS.detail);
    expect(r.items[0].title.endsWith('…')).toBe(true);
  });

  test('rejects unknown formats and HTML', () => {
    for (const text of ['', '<html><body>report</body></html>', 'hello', '[1,2]']) expect(() => parseReviewReport(text)).toThrow(Error);
  });
});
