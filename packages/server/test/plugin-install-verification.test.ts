import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { installVerifiedPlugin, type ReviewedPlugin } from '../src/cliproxy/plugin-install';
import { Management, OFFICIAL_PLUGIN_SOURCE, SUBSCRIPTION_PLUGINS } from '../src/cliproxy/management';

const bytes = Buffer.from('mock reviewed plugin archive bytes');
const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const goos = process.platform === 'win32' ? 'windows' : process.platform;
const arch = process.arch === 'x64' ? 'amd64' : process.arch;
const name = `kiro4cpa_1.0.11_${goos}_${arch}.zip`;
const pin: ReviewedPlugin = {
  id: 'kiro4cpa', version: '1.0.11', repository: 'https://github.com/AkkunYo/kiro4cpa-plugin',
  assets: { [name]: { sha256: sha256(bytes), size: bytes.length } },
};
const base = 'http://127.0.0.1:8317';
const sourcePath = '/v8/management/config/plugins/store-sources';
const storePath = '/v8/management/config/plugins/configs/kiro4cpa/store';
const otherSource = 'https://owner.example/registry.json';
const nativeFetch = fetch;

type Options = {
  download?: Uint8Array;
  absent?: boolean;
  installFailure?: boolean;
  addFailure?: boolean;
  concurrentAdd?: boolean;
  lostAddResponse?: boolean;
  cleanupFailure?: boolean;
  concurrentCleanup?: boolean;
  missingEtag?: boolean;
  responseIdentity?: Record<string, unknown>;
  storeIdentity?: Record<string, unknown>;
  alterInstall?: (plan: { type: string; artifacts: Array<Record<string, unknown>> }) => unknown;
  concurrentProvenance?: boolean;
  persistentProvenanceConflict?: boolean;
  provenanceFailure?: boolean;
  missingStoreEtag?: boolean;
  localPlugins?: Record<string, unknown>[];
};

function mockCPA(options: Options = {}) {
  let sources: string[] | undefined = options.absent ? undefined : [otherSource];
  let revision = 0;
  let installed = false;
  let installs = 0;
  let downloads = 0;
  let mutations = 0;
  let cleanupConflicts = 0;
  let temporaryUrl: string | undefined;
  let registry: any;
  let store: Record<string, unknown> | undefined;
  let originalStore: Record<string, unknown> | undefined;
  let provenanceWrites = 0;
  const received: Buffer[] = [];
  const requests: Array<{ url: URL; init?: RequestInit }> = [];
  const etag = () => `"${sha256(String(revision))}"`;
  const json = (data: unknown) => Response.json(data, { headers: options.missingEtag ? {} : { etag: etag() } });
  const f = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(input);
    requests.push({ url, init });
    if (url.origin === 'https://github.com') {
      downloads++;
      expect(url.href).toBe(`${pin.repository}/releases/download/v1.0.11/${name}`);
      expect(new Headers(init?.headers).has('authorization')).toBe(false);
      return new Response(Buffer.from(options.download ?? bytes));
    }
    expect(url.origin).toBe(base);
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer mock-management-key');
    if (url.pathname.endsWith('/credentials')) return Response.json({ files: [] });
    if (url.pathname === '/v8/management/plugins') return Response.json({ plugins: options.localPlugins ?? (installed ? [{ id: pin.id, supports_oauth: true, effective_enabled: true, oauth_provider: 'verified-test' }] : []) });
    if (url.pathname === '/v0/management/plugin-store') return Response.json({
      sources: [{ id: 'official', url: OFFICIAL_PLUGIN_SOURCE }],
      plugins: [{ id: pin.id, source_id: 'official', source_url: OFFICIAL_PLUGIN_SOURCE, repository: pin.repository }],
    });
    if (url.pathname === storePath) {
      if (init?.method === 'GET') return store ? options.missingStoreEtag ? Response.json(store) : json(store) : new Response(null, { status: 404 });
      if (init?.method !== 'PATCH') throw new Error('unexpected store mutation');
      expect(JSON.parse(String(init.body))).toEqual({ 'source-id': 'official', 'source-url': OFFICIAL_PLUGIN_SOURCE, 'source-name': 'Official' });
      provenanceWrites++;
      if (options.persistentProvenanceConflict || options.concurrentProvenance && provenanceWrites === 1) {
        store!['concurrent-metadata'] = { keep: ['new owner setting'] };
        sources!.push(`https://concurrent-${provenanceWrites}.example/registry.json`);
        revision++;
      }
      if (new Headers(init.headers).get('if-match') !== etag()) return new Response(null, { status: 412 });
      if (options.provenanceFailure) return new Response(null, { status: 503 });
      store = { ...store, ...JSON.parse(String(init.body)) };
      revision++;
      return json({ status: 'ok' });
    }
    if (url.pathname.endsWith('/plugins/enabled')) return json(true);
    if (url.pathname === sourcePath) {
      if (init?.method === 'GET') return sources === undefined ? new Response(null, { status: 404 }) : json(sources);
      mutations++;
      const next = init?.body ? JSON.parse(String(init.body)) as string[] : undefined;
      const adding = next?.some((s) => s.startsWith('http://127.0.0.1:'));
      if (options.concurrentCleanup && !adding && temporaryUrl && cleanupConflicts++ === 0) {
        sources!.push('https://added-concurrently.example/registry.json');
        revision++;
      }
      if (adding && options.concurrentAdd) { sources!.push('https://added-concurrently.example/registry.json'); revision++; }
      if (new Headers(init?.headers).get('if-match') !== etag()) return new Response(null, { status: 412 });
      if (adding && options.addFailure) return new Response(null, { status: 503 });
      if (!adding && options.cleanupFailure) return new Response(null, { status: 503 });
      sources = next;
      revision++;
      if (adding) {
        temporaryUrl = next!.find((s) => s.startsWith('http://127.0.0.1:'));
        if (options.lostAddResponse) throw new Error('mock lost source update response');
      }
      return json({ status: 'ok' });
    }
    if (url.pathname.endsWith('/install')) {
      if (url.searchParams.get('source') === 'official') {
        if (store?.['source-id'] !== 'official' || store?.['source-url'] !== OFFICIAL_PLUGIN_SOURCE) return Response.json({ error: 'plugin_store_source_conflict' }, { status: 409 });
        // The source gate passed; no fake official update or archive bypass follows.
        return Response.json({ error: 'unreviewed fixture version' }, { status: 400 });
      }
      installs++;
      expect(sources).toContain(temporaryUrl!);
      expect(url.searchParams.get('source')).toBe(`source-${sha256(temporaryUrl!).slice(0, 12)}`);
      expect(JSON.parse(String(init?.body))).toEqual({ version: '1.0.11' });
      const response = await nativeFetch(temporaryUrl!);
      expect(response.ok).toBe(true);
      registry = await response.json();
      const artifact = registry.plugins[0].install.artifacts[0];
      expect(registry.schema_version).toBe(2);
      expect(registry.plugins[0].install.type).toBe('direct');
      expect(artifact).toEqual({ goos, goarch: arch, url: artifact.url, sha256: sha256(bytes), size: bytes.length });
      expect(new URL(artifact.url).origin).toBe(new URL(temporaryUrl!).origin);
      for (let i = 0; i < 2; i++) {
        const asset = await nativeFetch(artifact.url);
        expect(asset.headers.get('content-length')).toBe(String(bytes.length));
        received.push(Buffer.from(await asset.arrayBuffer()));
      }
      expect((await nativeFetch(artifact.url, { method: 'POST' })).status).toBe(404);
      expect((await nativeFetch(new URL('/wrong-path', temporaryUrl!))).status).toBe(404);
      if (options.installFailure) return new Response(null, { status: 502 });
      installed = true;
      store = { 'schema-version': 2, id: pin.id, version: pin.version, 'source-id': url.searchParams.get('source'), 'source-url': temporaryUrl, 'source-name': 'temporary transport', install: options.alterInstall ? options.alterInstall(structuredClone(registry.plugins[0].install)) : registry.plugins[0].install, metadata: { preserve: ['all', 'fields'] }, ...options.storeIdentity };
      originalStore = structuredClone(store);
      revision++;
      return Response.json({ id: pin.id, version: pin.version, source_id: url.searchParams.get('source'), source_url: temporaryUrl, restart_required: false, ...options.responseIdentity });
    }
    throw new Error(`Unexpected mocked CPA request: ${init?.method} ${url.pathname}`);
  }) as typeof fetch;
  return { f, received, requests, get store() { return store; }, get originalStore() { return originalStore; }, get provenanceWrites() { return provenanceWrites; }, get sources() { return sources; }, get installs() { return installs; }, get downloads() { return downloads; }, get mutations() { return mutations; }, get temporaryUrl() { return temporaryUrl; }, get registry() { return registry; } };
}

async function expectStopped(url: string | undefined) {
  expect(url).toBeDefined();
  await expect(nativeFetch(url!)).rejects.toThrow();
}

async function withReviewedPlugin(fn: () => Promise<void>) {
  SUBSCRIPTION_PLUGINS['verified-test'] = pin;
  try { await fn(); } finally { delete SUBSCRIPTION_PLUGINS['verified-test']; }
}

describe('reviewed plugin artifact installation', () => {
  test('rejects wrong hash, truncated bytes and excess bytes before config changes or installation', async () => {
    for (const data of [Buffer.alloc(bytes.length, 0), bytes.subarray(1), Buffer.concat([bytes, Buffer.from('extra')])]) {
      const cpa = mockCPA({ download: data });
      await expect(installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true)).rejects.toThrow(/SHA-256 mismatch|size mismatch/);
      expect(cpa.downloads).toBe(1);
      expect(cpa.installs).toBe(0);
      expect(cpa.mutations).toBe(0);
      expect(cpa.sources).toEqual([otherSource]);
    }
  });

  test('installs exactly the immutable verified bytes through the direct registry and cleans up', async () => {
    const cpa = mockCPA();
    await withReviewedPlugin(async () => {
      await new Management(base, 'mock-management-key', cpa.f, undefined, true).ensureSubscriptionPlugin('verified-test');
    });
    expect(cpa.installs).toBe(1);
    expect(cpa.downloads).toBe(1);
    expect(cpa.received).toEqual([bytes, bytes]);
    expect(cpa.sources).toEqual([otherSource]);
    expect(cpa.store).toEqual({ ...cpa.originalStore, 'source-id': 'official', 'source-url': OFFICIAL_PLUGIN_SOURCE, 'source-name': 'Official' });
    const future = await cpa.f(`${base}/v0/management/plugin-store/kiro4cpa/install?source=official`, {
      method: 'POST', headers: { authorization: 'Bearer mock-management-key' }, body: JSON.stringify({ version: '1.0.12' }),
    });
    expect(future.status).toBe(400);
    expect(await future.json()).toEqual({ error: 'unreviewed fixture version' });
    expect(cpa.installs).toBe(1);
    await expectStopped(cpa.temporaryUrl);
  });

  test('restores an originally absent source key with DELETE', async () => {
    const cpa = mockCPA({ absent: true });
    await installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true);
    expect(cpa.sources).toBeUndefined();
    expect(cpa.requests.some(({ url, init }) => url.pathname === sourcePath && init?.method === 'DELETE')).toBe(true);
    await expectStopped(cpa.temporaryUrl);
  });

  test('cleanup preserves concurrent source additions and retries ETag conflicts', async () => {
    const cpa = mockCPA({ concurrentCleanup: true });
    await installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true);
    expect(cpa.sources).toEqual([otherSource, 'https://added-concurrently.example/registry.json']);
    await expectStopped(cpa.temporaryUrl);
  });

  test('install errors still remove the source and stop the server without fallback', async () => {
    const cpa = mockCPA({ installFailure: true });
    await expect(installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true)).rejects.toThrow(/refused the verified plugin install/);
    expect(cpa.installs).toBe(1);
    expect(cpa.sources).toEqual([otherSource]);
    await expectStopped(cpa.temporaryUrl);
  });

  test('a lost source-update response still cleans up the possibly committed update', async () => {
    const cpa = mockCPA({ lostAddResponse: true });
    await expect(installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true)).rejects.toThrow(/lost source update response/);
    expect(cpa.installs).toBe(0);
    expect(cpa.sources).toEqual([otherSource]);
    await expectStopped(cpa.temporaryUrl);
  });

  test('source update failure never triggers installation', async () => {
    const cpa = mockCPA({ addFailure: true });
    await expect(installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true)).rejects.toThrow(/Could not add/);
    expect(cpa.installs).toBe(0);
    expect(cpa.sources).toEqual([otherSource]);
  });

  test('source registration conflicts preserve concurrent edits and never install', async () => {
    const cpa = mockCPA({ concurrentAdd: true });
    await expect(installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true)).rejects.toThrow(/Could not add.*412/);
    expect(cpa.installs).toBe(0);
    expect(cpa.sources).toEqual([otherSource, 'https://added-concurrently.example/registry.json']);
    const attempted = cpa.requests.find(({ url, init }) => url.pathname === sourcePath && init?.method === 'PUT');
    await expectStopped(JSON.parse(String(attempted!.init!.body)).at(-1));
  });

  test('unsupported artifact platforms fail before downloading', async () => {
    const cpa = mockCPA();
    await expect(installVerifiedPlugin(base, 'mock-management-key', cpa.f, { ...pin, assets: {} }, true)).rejects.toThrow(/No reviewed plugin artifact/);
    expect(cpa.requests).toHaveLength(0);
  });

  test('cleanup failure reports the exact source to remove and still stops the server', async () => {
    const cpa = mockCPA({ cleanupFailure: true, installFailure: true });
    await expect(installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true)).rejects.toThrow(/Could not remove temporary plugin source.*plugins.store-sources.*install:.*refused/);
    await expectStopped(cpa.temporaryUrl);
  });

  test('missing conditional-write support fails closed before any config write or install', async () => {
    const cpa = mockCPA({ missingEtag: true });
    await expect(installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true)).rejects.toThrow(/safe configuration ETag/);
    expect(cpa.mutations).toBe(0);
    expect(cpa.installs).toBe(0);
  });

  test('external or non-loopback targets fail closed before downloading or changing configuration', async () => {
    for (const [root, builtin] of [[base, false], ['http://external.example:8317', true], ['http://localhost:8317', true]] as const) {
      const cpa = mockCPA();
      await expect(installVerifiedPlugin(root, 'mock-management-key', cpa.f, pin, builtin)).rejects.toThrow(/local built-in CLIProxyAPI/);
      expect(cpa.requests).toHaveLength(0);
    }
    const cpa = mockCPA();
    await withReviewedPlugin(async () => {
      await expect(new Management(base, 'mock-management-key', cpa.f).ensureSubscriptionPlugin('verified-test')).rejects.toThrow(/local built-in CLIProxyAPI/);
    });
    expect(cpa.installs).toBe(0);
    expect(cpa.downloads).toBe(0);
  });

  test('unexpected install identity never triggers a provenance read or rewrite', async () => {
    for (const responseIdentity of [{ id: 'other' }, { version: '9.9.9' }, { source_id: 'official' }, { source_url: OFFICIAL_PLUGIN_SOURCE }]) {
      const cpa = mockCPA({ responseIdentity });
      await withReviewedPlugin(async () => {
        await expect(new Management(base, 'mock-management-key', cpa.f, undefined, true).ensureSubscriptionPlugin('verified-test')).rejects.toThrow(/unexpected plugin identity/);
      });
      expect(cpa.sources).toEqual([otherSource]);
      expect(cpa.provenanceWrites).toBe(0);
      expect(cpa.requests.some(({ url }) => url.pathname === storePath)).toBe(false);
      expect(cpa.store).toEqual(cpa.originalStore);
      await expectStopped(cpa.temporaryUrl);
    }
  });

  test('provenance CAS retries preserve concurrent metadata and unrelated source additions', async () => {
    const cpa = mockCPA({ concurrentProvenance: true });
    await installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true);
    expect(cpa.provenanceWrites).toBe(2);
    expect(cpa.store).toEqual({ ...cpa.originalStore, 'concurrent-metadata': { keep: ['new owner setting'] }, 'source-id': 'official', 'source-url': OFFICIAL_PLUGIN_SOURCE, 'source-name': 'Official' });
    expect(cpa.sources).toEqual([otherSource, 'https://concurrent-1.example/registry.json']);
    await expectStopped(cpa.temporaryUrl);
  });

  test('changed installed manifest identity is never re-provenanced', async () => {
    for (const storeIdentity of [{ id: 'other' }, { version: '9.9.9' }, { 'source-id': 'owner-source' }, { 'source-url': 'https://owner.example/registry.json' }]) {
      const cpa = mockCPA({ storeIdentity });
      await expect(installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true)).rejects.toThrow(/store identity changed/);
      expect(cpa.provenanceWrites).toBe(0);
      expect(cpa.store).toEqual(cpa.originalStore);
      expect(cpa.sources).toEqual([otherSource]);
      await expectStopped(cpa.temporaryUrl);
    }
  });

  test('changed install type, artifact count or artifact fields never receive official provenance', async () => {
    const changes: Array<NonNullable<Options['alterInstall']>> = [
      (plan) => ({ ...plan, type: 'github-release' }),
      (plan) => ({ ...plan, artifacts: [] }),
      (plan) => ({ ...plan, artifacts: [plan.artifacts[0], plan.artifacts[0]] }),
      () => null,
    ];
    for (const changed of [{ goos: 'other' }, { goarch: 'other' }, { url: 'https://other.example/artifact.zip' }, { sha256: '0'.repeat(64) }, { size: bytes.length + 1 }])
      changes.push((plan) => ({ ...plan, artifacts: [{ ...plan.artifacts[0], ...changed }] }));
    for (const alterInstall of changes) {
      const cpa = mockCPA({ alterInstall });
      await expect(installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true)).rejects.toThrow(/store identity changed/);
      expect(cpa.provenanceWrites).toBe(0);
      expect(cpa.store).toEqual(cpa.originalStore);
      expect(cpa.sources).toEqual([otherSource]);
      await expectStopped(cpa.temporaryUrl);
    }
  });

  test('missing store ETag and failed provenance writes never report installation success', async () => {
    for (const options of [{ missingStoreEtag: true }, { provenanceFailure: true }]) {
      const cpa = mockCPA(options);
      await expect(installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true)).rejects.toThrow(/safe store ETag|restore official provenance/);
      expect(cpa.store).toEqual(cpa.originalStore);
      expect(cpa.sources).toEqual([otherSource]);
      await expectStopped(cpa.temporaryUrl);
    }
  });

  test('repeated provenance conflicts stop after three conditional writes without hiding the failure', async () => {
    const cpa = mockCPA({ persistentProvenanceConflict: true });
    await expect(installVerifiedPlugin(base, 'mock-management-key', cpa.f, pin, true)).rejects.toThrow(/provenance.*not restored.*configuration kept changing/);
    expect(cpa.provenanceWrites).toBe(3);
    expect(cpa.store?.['source-id']).not.toBe('official');
    expect(cpa.sources?.includes(cpa.temporaryUrl!)).toBe(false);
    await expectStopped(cpa.temporaryUrl);
  });

  test('existing plugins are never replaced and enabled metadata is not treated as hash evidence', async () => {
    for (const enabled of [false, true]) {
      const cpa = mockCPA({ localPlugins: [{ id: pin.id, supports_oauth: true, effective_enabled: enabled, oauth_provider: 'verified-test', metadata: { version: '0.0.1' } }] });
      await withReviewedPlugin(async () => {
        const run = new Management(base, 'mock-management-key', cpa.f, undefined, true).ensureSubscriptionPlugin('verified-test');
        if (enabled) await run;
        else await expect(run).rejects.toThrow(/will not overwrite/);
      });
      expect(cpa.installs).toBe(0);
      expect(cpa.downloads).toBe(0);
    }
  });
});
