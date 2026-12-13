import { expect, spyOn, test } from 'bun:test';
import { Management, OFFICIAL_PLUGIN_SOURCE, SUBSCRIPTION_PLUGINS } from '../src/cliproxy/management';

const plugin = SUBSCRIPTION_PLUGINS.kiro4cpa;
const goos = process.platform === 'win32' ? 'windows' : process.platform;
const arch = process.arch === 'x64' ? 'amd64' : process.arch;
const asset = `kiro4cpa_${plugin.version}_${goos}_${arch}.zip`;
const checksum = plugin.assets![asset].sha256;
const checksumUrl = `${plugin.repository}/releases/download/v${plugin.version}/checksums.txt`;

for (const mode of ['match', 'mismatch', 'missing', 'duplicate', 'http-error', 'offline'] as const) {
  test(`plugin checksum preflight: ${mode}`, async () => {
    let installed = false;
    let checks = 0;
    let checksumSignal: AbortSignal | null | undefined;
    const installs: RequestInit[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === checksumUrl) {
        checks++;
        expect(init?.headers).toBeUndefined();
        expect(init?.body).toBeUndefined();
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        checksumSignal = init?.signal;
        if (mode === 'offline') throw new Error('offline');
        if (mode === 'http-error') return new Response(null, { status: 503 });
        const line = `${checksum.toUpperCase()} *${asset}\r\n`;
        return new Response(mode === 'match' ? line : mode === 'duplicate' ? line + line : mode === 'missing' ? `${checksum} other.zip\n` : `${'0'.repeat(64)}  ${asset}\n`);
      }
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-management-key');
      if (url.endsWith('/credentials')) return Response.json({ files: [] });
      if (url.endsWith('/plugins')) return Response.json({ plugins: installed ? [{ id: plugin.id, supports_oauth: true, effective_enabled: true, oauth_provider: 'kiro4cpa' }] : [] });
      if (url.endsWith('/plugin-store')) return Response.json({
        sources: [{ id: 'official', url: OFFICIAL_PLUGIN_SOURCE }],
        plugins: [{ id: plugin.id, source_id: 'official', source_url: OFFICIAL_PLUGIN_SOURCE, repository: plugin.repository }],
      });
      if (url.endsWith('/plugin-store/kiro4cpa/install?source=official')) {
        installs.push(init!);
        expect(checks).toBe(1);
        expect(init?.method).toBe('POST');
        expect(JSON.parse(String(init?.body))).toEqual({ version: plugin.version });
        installed = true;
        return Response.json({ id: plugin.id, version: plugin.version, source_id: 'official', source_url: OFFICIAL_PLUGIN_SOURCE });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as unknown as typeof fetch;
    const management = new Management('http://127.0.0.1:8317', 'test-management-key', f);
    const timeout = spyOn(AbortSignal, 'timeout');
    try {
      const run = management.ensureSubscriptionPlugin('kiro4cpa');
      if (mode === 'match') {
        await run;
        expect(installs).toHaveLength(1);
      } else {
        await expect(run).rejects.toThrow(mode === 'mismatch' ? /SHA-256.*differs/ : mode === 'missing' || mode === 'duplicate' ? /missing or ambiguous/ : /Could not read.*checksums.txt/);
        expect(installs).toHaveLength(0);
      }
      const index = timeout.mock.results.findIndex((result) => result.value === checksumSignal);
      expect(timeout.mock.calls[index]).toEqual([10_000]);
      expect(checks).toBe(1);
    } finally {
      timeout.mockRestore();
    }
  });
}
