import { describe, expect, test } from 'bun:test';
import { CODEX_CLIENT_VERSION, Management, SUBSCRIPTION_PLUGINS, assertAllowedCall, codexClientVersion, listModels } from '../src/cliproxy/management';

const DAY = 24 * 3600_000;

describe('Codex client release', () => {
  test('coalesces reads, caches 24 hours, then refreshes', async () => {
    let calls = 0;
    const f = (async (_input: string | URL | Request, init?: RequestInit) => {
      calls++;
      expect(init?.headers).toEqual({ Accept: 'application/vnd.github+json' });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return Response.json({ tag_name: calls === 1 ? 'rust-v0.200.0' : 'rust-v0.201.0' });
    }) as unknown as typeof fetch;
    expect(await Promise.all([codexClientVersion(f, 0), codexClientVersion(f, 0)])).toEqual(['0.200.0', '0.200.0']);
    expect(await codexClientVersion(f, DAY - 1)).toBe('0.200.0');
    expect(calls).toBe(1);
    expect(await codexClientVersion(f, DAY)).toBe('0.201.0');
    expect(calls).toBe(2);
  });

  test('falls back offline and retains the last good version after a failure', async () => {
    let calls = 0;
    const f = (() => {
      calls++;
      if (calls !== 2) throw new Error('offline');
      return Promise.resolve(Response.json({ tag_name: 'rust-v0.201.0' }));
    }) as unknown as typeof fetch;
    expect(await codexClientVersion(f, 0)).toBe(CODEX_CLIENT_VERSION);
    expect(await codexClientVersion(f, 3600_000 - 1)).toBe(CODEX_CLIENT_VERSION);
    expect(calls).toBe(1);
    expect(await codexClientVersion(f, 3600_000)).toBe('0.201.0');
    expect(await codexClientVersion(f, DAY + 3600_000)).toBe('0.201.0');
    expect(calls).toBe(3);
    expect(await codexClientVersion(f, DAY + 2 * 3600_000 - 1)).toBe('0.201.0');
    expect(calls).toBe(3);
    expect(await codexClientVersion(f, DAY + 2 * 3600_000)).toBe('0.201.0');
    expect(calls).toBe(4);
  });

  test('rejects HTTP failures, malformed tags, prereleases and drafts', async () => {
    for (const answer of [
      () => new Response('limited', { status: 403 }),
      () => new Response('bad JSON'),
      () => Response.json({ tag_name: 'rust-v0.201.0?steal=1' }),
      () => Response.json({ tag_name: 'rust-v0.201.0-beta.1' }),
      () => Response.json({ tag_name: 'rust-v0.201.0', prerelease: true }),
      () => Response.json({ tag_name: 'rust-v0.201.0', draft: true }),
      () => Response.json({ tag_name: 201 }),
    ]) {
      const f = (async () => answer()) as unknown as typeof fetch;
      expect(await codexClientVersion(f, 0)).toBe(CODEX_CLIENT_VERSION);
    }
  });

  test('uses the cached release only for the exact allowlisted Codex models URL', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, init });
      if (url === 'https://api.github.com/repos/openai/codex/releases/latest') return Response.json({ tag_name: 'rust-v0.201.0' });
      if (url.endsWith('/credentials')) return Response.json({ files: [] });
      return Response.json({ status_code: 200, body: '{"models":[]}' });
    }) as unknown as typeof fetch;
    const m = new Management('http://127.0.0.1:1', 'private-management-key', f);
    await m.usageCall('codex-models', 'a1', { chatgptAccountId: 'acct-test' });
    const body = JSON.parse(String(requests.at(-1)?.init?.body));
    expect(body.url).toBe('https://chatgpt.com/backend-api/codex/models?client_version=0.201.0');
    expect(body.header['Chatgpt-Account-Id']).toBe('acct-test');
    expect(JSON.stringify(requests[0])).not.toContain('private-management-key');
    await m.usageCall('codex-models', 'a1');
    expect(requests.filter((r) => r.url.startsWith('https://api.github.com/'))).toHaveLength(1);
    expect(() => assertAllowedCall({ method: 'GET', url: body.url }, '0.201.0')).not.toThrow();
    for (const url of [body.url + '&other=1', body.url.replace('chatgpt.com', 'evil.example'), body.url.replace('/models?', '/responses?')]) {
      expect(() => assertAllowedCall({ method: 'GET', url }, '0.201.0')).toThrow();
    }
  });
});

test('plugin discovery keeps only a safe installed version for lifecycle logs', async () => {
  const f = (async (input: string | URL | Request) => String(input).endsWith('/credentials')
    ? Response.json({ files: [] })
    : Response.json({ plugins: [
      { oauth_provider: 'kiro4cpa', supports_oauth: true, effective_enabled: true, metadata: { name: 'Kiro', version: '1.0.11' } },
      { oauth_provider: 'copilot', supports_oauth: true, effective_enabled: true, version: '0.1.1' },
      { oauth_provider: 'unsafe', supports_oauth: true, effective_enabled: true, metadata: { version: '1.0.11 secret' } },
    ] })) as unknown as typeof fetch;
  const m = new Management('http://127.0.0.1:1', 'private-management-key', f);
  expect(await m.oauthPlugins()).toEqual([
    { id: 'kiro4cpa', name: 'Kiro', version: '1.0.11' },
    { id: 'copilot', name: 'copilot', version: '0.1.1' },
    { id: 'unsafe', name: 'unsafe' },
  ]);
});

test('the model list reads the same whatever order CLIProxyAPI sends it in', async () => {
  const read = (ids: string[]) => listModels('http://127.0.0.1:1', 'k', (async () => Response.json({ data: ids.map((id) => ({ id, owned_by: 'x' })) })) as unknown as typeof fetch);
  expect(await read(['gpt-6', 'claude-opus-5-6', 'glm-5.4'])).toEqual(await read(['glm-5.4', 'gpt-6', 'claude-opus-5-6']));
});

test('Kiro pin records the published 1.0.11 release checksums and sizes', () => {
  const pin = SUBSCRIPTION_PLUGINS.kiro4cpa;
  expect(pin.version).toBe('1.0.11');
  expect(Object.keys(pin.assets!)).toHaveLength(5);
  expect(pin.assets!['kiro4cpa_1.0.11_linux_amd64.zip']).toEqual({ sha256: 'bb71ef4fac7d0fa73ebec028471ec5fc2391574fe2ae77922987db4cdc62904e', size: 3130982 });
  for (const asset of Object.values(pin.assets!)) {
    expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(asset.size).toBeGreaterThan(0);
  }
});
