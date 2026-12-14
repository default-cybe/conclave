import { describe, expect, test } from 'bun:test';
import { renderConfig } from '../src/cliproxy/config';
import { CliRunner, isProblem, scrub, type CliProcess } from '../src/cliproxy/runner';

function harness() {
  let stdout!: ReadableStreamDefaultController<Uint8Array>;
  let stderr!: ReadableStreamDefaultController<Uint8Array>;
  let exit!: (code: number) => void;
  const proc: CliProcess = {
    stdout: new ReadableStream({ start(controller) { stdout = controller; } }),
    stderr: new ReadableStream({ start(controller) { stderr = controller; } }),
    exited: new Promise<number>((resolve) => { exit = resolve; }),
    kill() { exit(0); },
  };
  const warnings: string[] = [];
  const runner = new CliRunner({
    bin: 'never-executed', args: [], env: {}, cwd: '/unused', port: 41001,
    spawn: () => proc,
    fetch: Object.assign(async () => new Response('ok'), { preconnect: fetch.preconnect }),
    secrets: () => ['management-key-12345678', 'client-key-12345678'],
    onWarning: (line) => warnings.push(line),
  });
  return {
    runner, warnings, exit,
    stdout: (line: string) => stdout.enqueue(new TextEncoder().encode(`${line}\n`)),
    stderr: (line: string) => stderr.enqueue(new TextEncoder().encode(`${line}\n`)),
    close() { stdout.close(); stderr.close(); },
  };
}

const sensitiveLines = [
  ...['refreshToken', 'accessToken', 'idToken', 'clientSecret', 'refresh_token', 'access_token', 'id_token', 'client_secret'].flatMap((key) => [
    [`{"${key}":"private-value"}`, `{"${key}":"[key]"}`],
    [`{"${key.toUpperCase()}":"private-value"}`, `{"${key.toUpperCase()}":"[key]"}`],
  ]),
  ['{"clientSecret":"private value with spaces"}', '{"clientSecret":"[key]"}'],
  [JSON.stringify({ clientSecret: 'private value with "quoted" words' }), '{"clientSecret":"[key]"}'],
  ["{'accessToken':'private value'}", "{'accessToken':'[key]'}"],
  ['client_secret=private-value', 'client_secret=[key]'],
  ['refresh_token private-value', 'refresh_token [key]'],
  ...['o', 'u', 'p', 's', 'r'].map((kind) => [`gh${kind}_privateVALUE123`, '[key]']),
  ['token private-value', 'token [key]'],
  ['TOKEN x', 'TOKEN [key]'],
  ['Bearer x', 'Bearer [key]'],
  ['bearer short', 'bearer [key]'],
  ['BEARER private/value+=', 'BEARER [key]'],
  ['Signed in person+test@Example.test', 'Signed in [email]'],
];

for (const [input, expected] of sensitiveLines) {
  test(`scrubs plugin diagnostic ${input}`, async () => {
    expect(scrub(input, [])).toBe(expected);
    const h = harness();
    h.stdout(`kiro4cpa: ${input}`);
    h.stderr(`copilot: ${input}`);
    h.stdout(`level=info msg=${JSON.stringify(`kiro4cpa: ${input}`)}`);
    await h.runner.start();
    await Bun.sleep(0);
    expect(h.warnings).toHaveLength(3);
    expect(h.warnings.filter((line) => line === `kiro4cpa: ${expected}`)).toHaveLength(2);
    expect(h.warnings).toContain(`copilot: ${expected}`);
    expect(h.runner.lastLines).toEqual(h.warnings);
    await h.runner.stop();
    h.close();
  });
}

describe('CLIProxyAPI quick-win config and runner', () => {
  test('bounds upstream TLS handshakes under requests without changing routing', () => {
    const config = Bun.YAML.parse(renderConfig({ port: 41001, managementHash: 'fake-hash', clientKey: 'fake-client', authDir: '/unused' })) as any;
    expect(config.requests).toEqual({ 'tls-handshake-timeout-seconds': 15 });
    expect(config.routing).toMatchObject({ strategy: 'fill-first', 'session-affinity': true, 'session-affinity-rebind-on': 'quota' });
  });

  test('keeps and emits redacted Kiro and Copilot diagnostics from both output streams', async () => {
    const h = harness();
    h.stdout('2026/12/12 10:00:00 kiro4cpa: management-key-12345678 access_token=kiro-secret');
    h.stderr('[2026-12-12 10:00:00] [--------] [info] [plugin.go:12] github-copilot: client-key-12345678 Authorization: Bearer abcdefghijklmnop');
    await h.runner.start();
    await Bun.sleep(0);
    expect(h.warnings).toHaveLength(2);
    expect(h.warnings.join('\n')).toContain('kiro4cpa: [key] access_token=[key]');
    expect(h.warnings.join('\n')).toContain('github-copilot: [key] Authorization: Bearer [key]');
    expect(h.runner.lastLines).toEqual(expect.arrayContaining(h.warnings));
    for (const secret of ['management-key-12345678', 'client-key-12345678', 'kiro-secret', 'abcdefghijklmnop']) {
      expect([...h.runner.lastLines, ...h.warnings].join('\n')).not.toContain(secret);
    }
    await h.runner.stop();
    h.close();
  });

  for (const level of ['error', 'fatal', 'panic']) {
    test(`plugin warnings do not replace the last ${level} exit reason`, async () => {
      const h = harness();
      let reason: string | undefined;
      h.runner.events.onExit = (_code, why) => { reason = why; };
      await h.runner.start();
      h.stderr(`level=${level} msg="process failed"`);
      h.stdout('kiro4cpa: retrying');
      h.stderr('copilot: retrying');
      h.stdout('ordinary output');
      await Bun.sleep(0);
      h.exit(1);
      await Bun.sleep(0);
      expect(reason).toBe('process failed');
      expect(h.warnings).toEqual(['kiro4cpa: retrying', 'copilot: retrying']);
      expect(isProblem(`level=${level} msg="process failed"`)).toBe(true);
      expect(isProblem('kiro4cpa: retrying')).toBe(false);
      h.close();
    });
  }

  test('plugin error lines remain fatal diagnostics while also reaching warning output', async () => {
    const h = harness();
    let reason: string | undefined;
    h.runner.events.onExit = (_code, why) => { reason = why; };
    await h.runner.start();
    h.stderr('level=error msg="copilot: rejected refresh_token=secret-value"');
    await Bun.sleep(0);
    h.exit(1);
    await Bun.sleep(0);
    expect(reason).toBe('copilot: rejected refresh_token=[key]');
    expect(h.warnings).toEqual([reason!]);
    h.close();
  });
});
