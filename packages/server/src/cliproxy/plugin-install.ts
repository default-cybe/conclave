import { createHash, randomUUID } from 'node:crypto';

export interface ReviewedPlugin {
  id: string;
  version: string;
  repository: string;
  assets?: Record<string, { sha256: string; size: number }>;
}

export const OFFICIAL_PLUGIN_SOURCE = 'https://raw.githubusercontent.com/router-for-me/CLIProxyAPI-Plugins-Store/main/registry.json';
const SOURCES = '/v8/management/config/plugins/store-sources';

/** CPA's direct installer must fetch the same bytes we checked, not GitHub again. */
export async function installVerifiedPlugin(base: string, key: string, f: typeof fetch, plugin: ReviewedPlugin, builtin: boolean) {
  const root = new URL(base);
  if (!builtin || root.protocol !== 'http:' || root.hostname !== '127.0.0.1' || root.username || root.password || root.pathname !== '/' || root.search || root.hash)
    throw new Error('Verified plugin installation requires the local built-in CLIProxyAPI. Use built-in subscriptions, or install and verify the plugin yourself on the external server.');
  const goos = process.platform === 'win32' ? 'windows' : process.platform;
  const arch = process.arch === 'x64' ? 'amd64' : process.arch;
  const name = `${plugin.id}_${plugin.version}_${goos}_${arch}.zip`;
  const pin = plugin.assets?.[name];
  if (!pin || !/^[a-f0-9]{64}$/.test(pin.sha256) || !Number.isSafeInteger(pin.size) || pin.size <= 0)
    throw new Error('No reviewed plugin artifact is pinned for this platform. Nothing was installed.');
  const download = await f(`${plugin.repository}/releases/download/v${plugin.version}/${name}`, { signal: AbortSignal.timeout(120_000), redirect: 'follow' });
  if (!download.ok || !download.body) throw new Error('The reviewed plugin artifact could not be downloaded. Nothing was installed.');
  const reader = download.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > pin.size) throw new Error('Plugin artifact size mismatch. Nothing was installed.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  if (size !== pin.size) throw new Error('Plugin artifact size mismatch. Nothing was installed.');
  const bytes = Buffer.concat(chunks, size);
  if (createHash('sha256').update(bytes).digest('hex') !== pin.sha256)
    throw new Error('Plugin artifact SHA-256 mismatch. Nothing was installed.');

  const request = async (method: string, path: string, body?: unknown, etag?: string) => {
    return f(`${root.origin}${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(etag ? { 'if-match': etag } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(method === 'POST' ? 120_000 : 10_000),
      redirect: 'error',
    });
  };
  const readSources = async () => {
    // A missing key has no ETag; a harmless sibling read supplies a CAS token.
    const enabled = await request('GET', '/v8/management/config/plugins/enabled');
    if (!enabled.ok) throw new Error('CLIProxyAPI cannot safely inspect plugin store source configuration.');
    const response = await request('GET', SOURCES);
    const missing = response.status === 404;
    const etag = (missing ? enabled : response).headers.get('etag');
    const sources: unknown = missing ? [] : response.ok ? await response.json() : undefined;
    if (!Array.isArray(sources) || !sources.every((s) => typeof s === 'string') || !etag || !/^"[a-f0-9]{64}"$/.test(etag))
      throw new Error('CLIProxyAPI did not return a source list with a safe configuration ETag.');
    return { sources: sources as string[], etag, missing };
  };
  const before = await readSources();
  const path = `/${randomUUID()}`;
  let registry = '';
  let origin = '';
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0, development: false,
    fetch(req) {
      const url = new URL(req.url);
      if (req.method !== 'GET' || url.origin !== origin) return new Response(null, { status: 404 });
      if (url.pathname === `${path}/registry.json`) return new Response(registry, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
      if (url.pathname === `${path}/${name}`) return new Response(bytes, { headers: { 'content-type': 'application/zip', 'content-length': String(size), 'cache-control': 'no-store' } });
      return new Response(null, { status: 404 });
    },
  });
  origin = `http://127.0.0.1:${server.port}`;
  const sourceUrl = `${origin}${path}/registry.json`;
  const sourceId = `source-${createHash('sha256').update(sourceUrl).digest('hex').slice(0, 12)}`;
  registry = JSON.stringify({ schema_version: 2, plugins: [{
    id: plugin.id, name: plugin.id, version: plugin.version, repository: plugin.repository,
    description: 'Conclave reviewed subscription plugin', author: new URL(plugin.repository).pathname.split('/')[1],
    install: { type: 'direct', artifacts: [{ goos, goarch: arch, url: `${origin}${path}/${name}`, sha256: pin.sha256, size }] },
  }] });
  let installError: unknown;
  try {
    const added = await request('PUT', SOURCES, [...before.sources, sourceUrl], before.etag);
    if (!added.ok) throw new Error(`Could not add the temporary verified plugin source (HTTP ${added.status}). Nothing was installed.`);
    const response = await request('POST', `/v0/management/plugin-store/${plugin.id}/install?source=${sourceId}`, { version: plugin.version });
    if (!response.ok) throw new Error(`CLIProxyAPI refused the verified plugin install (HTTP ${response.status}). No unverified fallback was attempted.`);
    const data = await response.json() as Record<string, unknown>;
    if (response.status !== 200 || data.id !== plugin.id || data.version !== plugin.version || data.source_id !== sourceId || data.source_url !== sourceUrl)
      throw new Error(`CLIProxyAPI returned an unexpected plugin identity, version or source for ${plugin.id}. Sign-in was not started; inspect the installed plugin before retrying.`);
    const storePath = `/v8/management/config/plugins/configs/${encodeURIComponent(plugin.id)}/store`;
    let restored = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const snapshot = await request('GET', storePath);
      const etag = snapshot.headers.get('etag');
      const manifest = snapshot.ok ? await snapshot.json() as Record<string, unknown> | null : null;
      const plan = manifest?.install as { type?: unknown; artifacts?: Array<Record<string, unknown>> } | undefined;
      const artifact = Array.isArray(plan?.artifacts) && plan.artifacts.length === 1 ? plan.artifacts[0] : undefined;
      if (!manifest || manifest.id !== plugin.id || manifest.version !== plugin.version || manifest['source-id'] !== sourceId || manifest['source-url'] !== sourceUrl
        || plan?.type !== 'direct' || !artifact || artifact.goos !== goos || artifact.goarch !== arch || artifact.url !== `${origin}${path}/${name}` || artifact.sha256 !== pin.sha256 || artifact.size !== pin.size)
        throw new Error(`Installed ${plugin.id} store identity changed or is unavailable; refusing to rewrite provenance. Inspect ${storePath} before updating the plugin.`);
      if (!etag || !/^"[a-f0-9]{64}"$/.test(etag))
        throw new Error(`Installed ${plugin.id} lacks a safe store ETag; official provenance was not restored. Inspect ${storePath} before updating the plugin.`);
      // The verified GitHub archive came from the official repository; loopback was only its transport.
      const updated = await request('PATCH', storePath, { 'source-id': 'official', 'source-url': OFFICIAL_PLUGIN_SOURCE, 'source-name': 'Official' }, etag);
      if (updated.ok) { restored = true; break; }
      if (updated.status !== 412) throw new Error(`Could not restore official provenance for installed ${plugin.id} (HTTP ${updated.status}). Inspect ${storePath} before updating the plugin.`);
    }
    if (!restored) throw new Error(`Official provenance for installed ${plugin.id} was not restored because configuration kept changing. Inspect ${storePath} before updating the plugin.`);
    return { status: response.status, data, sourceId, sourceUrl };
  } catch (err) {
    installError = err;
    throw err;
  } finally {
    try {
      let removed = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const current = await readSources();
        if (!current.sources.includes(sourceUrl)) { removed = true; break; }
        const remaining = current.sources.filter((s) => s !== sourceUrl);
        const response = before.missing && remaining.length === 0
          ? await request('DELETE', SOURCES, undefined, current.etag)
          : await request('PUT', SOURCES, remaining, current.etag);
        if (response.ok) { removed = true; break; }
        if (response.status !== 412) throw new Error(`HTTP ${response.status}`);
      }
      if (!removed) throw new Error('configuration kept changing');
    } catch (err) {
      throw new Error(`Could not remove temporary plugin source ${sourceUrl}; remove only that URL from plugins.store-sources. ${(err as Error).message}${installError ? `; install: ${(installError as Error).message}` : ''}`);
    } finally {
      await server.stop(true);
    }
  }
}
