import { expect, test } from 'bun:test';
import { CliproxyManager } from '../src/cliproxy';
import { createFakeEngine } from './fake-engine';

test('installed plugin version reaches the account service after plugin discovery', async () => {
  const engine = createFakeEngine({ models: { cliproxy: { mode: 'external' } } });
  const manager = new CliproxyManager({ engine });
  const internal = manager as any;
  let version: string | undefined = '1.2.3';
  internal.root = 'http://unused.test';
  internal.mgmt = {
    apiVersion: 'v8',
    async credentials() {
      return [
        { name: 'kiro-test.json', provider: 'kiro4cpa', status: 'active' },
        { name: 'codex-test.json', provider: 'codex', status: 'active' },
      ];
    },
    async oauthPlugins() {
      return [{ id: 'kiro4cpa', name: 'Kiro', ...(version ? { version } : {}) }];
    },
  };
  try {
    await internal.syncAccounts();
    const account = manager.accountService.status().accounts.find((a) => a.credential === 'kiro-test.json')!;
    expect(account).toBeDefined();
    expect(manager.accountService.pluginVersionOf(account.id)).toBe('1.2.3');
    expect(manager.accountService.pluginVersionOf('codex-test')).toBeUndefined();
    expect(manager.accountService.pluginVersionOf('missing')).toBeUndefined();
    version = '1.2.4';
    await internal.syncAccounts();
    expect(manager.accountService.pluginVersionOf(account.id)).toBe('1.2.4');
    version = undefined;
    await internal.syncAccounts();
    expect(manager.accountService.pluginVersionOf(account.id)).toBeUndefined();
  } finally {
    manager.accountService.dispose();
    engine.cleanup();
  }
});

// Exercise discovery and the real account DTO without starting CPA or making network calls.
for (const recovery of [200, 304]) {
  test(`codex-models failure keeps its snapshot and clears on ${recovery}`, async () => {
    const engine = createFakeEngine({ models: { cliproxy: { mode: 'external' } } });
    const manager = new CliproxyManager({ engine });
    const internal = manager as any;
    const seen: unknown[] = [];
    let answer: { status: number; json?: unknown; etag?: string } | Error = {
      status: 200,
      json: { models: [{ slug: 'gpt-6-astra', display_name: 'Plan name' }, { slug: 'codex-auto-review', visibility: 'hide' }] },
      etag: 'good',
    };
    let credentialFailure = false;
    internal.root = 'http://unused.test';
    internal.raw = [{ name: 'codex-test.json', provider: 'codex', authIndex: 'test-index', status: 'active' }];
    internal.mgmt = {
      apiVersion: 'v8',
      async credentialModels() {
        if (credentialFailure) throw new Error('unavailable');
        return [{ id: 'gpt-6-astra' }, { id: 'codex-auto-review' }];
      },
      async usageCall(kind: string, _index: string, opts: unknown) {
        expect(kind).toBe('codex-models');
        seen.push(opts);
        if (answer instanceof Error) throw answer;
        return answer;
      },
    };
    internal.applyProvider = () => {};
    const refresh = () => internal.refreshModels(true, false);
    const dto = () => manager.accountService.status().accounts[0];
    try {
      await refresh();
      const good = dto();
      const snapshot = internal.creds.get('codex-test.json').own;
      expect(good.models).toEqual([{ id: 'gpt-6-astra', name: 'Plan name', vendor: 'openai' }]);
      expect(good.modelError).toBeUndefined();
      for (const failure of [{ status: 401 }, { status: 200, json: {}, etag: 'bad' }, new Error('sensitive upstream detail')]) {
        credentialFailure = true;
        answer = failure;
        await refresh();
        expect(dto().modelError).toContain('codex-models');
        expect(dto().modelError).not.toContain('sensitive upstream detail');
        expect(dto().state).toBe(good.state);
        expect(dto().models).toEqual(good.models);
        expect(manager.accountService.status().now[0].account).toBe(good.id);
        expect(internal.creds.get('codex-test.json').own).toBe(snapshot);
        expect(internal.creds.get('codex-test.json').ownEtag).toBe('good');
      }
      answer = recovery === 304 ? { status: 304 } : {
        status: 200,
        json: { models: [{ slug: 'gpt-6-astra', display_name: 'Plan name' }, { slug: 'codex-auto-review', visibility: 'hide' }] },
        etag: 'good',
      };
      await refresh();
      expect(dto().modelError).toBeUndefined();
      expect(dto().models).toEqual(good.models);
      expect(seen.slice(1)).toEqual(Array(4).fill({ etag: 'good' }));
    } finally {
      manager.accountService.dispose();
      engine.cleanup();
    }
  });
}
