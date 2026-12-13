/**
 * What the hub's own CLIProxyAPI runs with: a config file the hub writes on
 * every start (so a stray ~/.cli-proxy-api config never applies), and an
 * environment with nothing of the hub's in it.
 *
 * It listens on 127.0.0.1 only, its management API refuses anything that is
 * not local (allow-remote false), the management key is stored as its
 * bcrypt hash, the control panel download and LAN discovery are off, and
 * request logs and usage statistics stay off. Plugins are enabled, but are
 * installed only when the owner chooses a plugin provider's sign-in.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface CliproxyFiles {
  /** <home>/cliproxy, mode 0700. */
  dir: string;
  config: string;
  /** Signed in accounts (OAuth tokens), mode 0700. */
  auth: string;
  pids: string;
}

export function cliproxyFiles(home: string): CliproxyFiles {
  const dir = join(home, 'cliproxy');
  return { dir, config: join(dir, 'config.yaml'), auth: join(dir, 'auth'), pids: join(dir, 'pids') };
}

/** Make the folders and set them to 0700, also when they were there before with looser modes. */
export function ensurePrivateDirs(files: CliproxyFiles): void {
  for (const d of [files.dir, files.auth]) {
    mkdirSync(d, { recursive: true, mode: 0o700 });
    try {
      chmodSync(d, 0o700);
    } catch {
      /* windows */
    }
  }
}

/** A YAML double-quoted scalar. JSON string escapes are valid YAML escapes. */
const q = (s: string) => JSON.stringify(s);

export interface ConfigInput {
  port: number;
  /** bcrypt hash of the management key ($2b$...). */
  managementHash: string;
  clientKey: string;
  authDir: string;
  /** Keep CLIProxyAPI's store-managed plugin entries across hub restarts. */
  plugins?: Record<string, unknown>;
  /** Static fallback hosts must not try to load saved native plugins: a
   * ceiling only. When it is true it never re-enables a saved global off. */
  pluginsEnabled?: boolean;
}

export function renderConfig(c: ConfigInput): string {
  return [
    '# Written by the Conclave hub each time it starts CLIProxyAPI. Edits here are replaced.',
    '# Settings > AI connections > Subscriptions on the hub changes what matters.',
    'config-version: 8',
    'server:',
    '  host: "127.0.0.1"',
    `  port: ${Math.trunc(c.port)}`,
    '  discovery:',
    '    enabled: false',
    'management:',
    '  allow-remote: false',
    `  secret-key: ${q(c.managementHash)}`,
    '  disable-control-panel: true',
    'access:',
    '  api-keys:',
    `    - ${q(c.clientKey)}`,
    'oauth:',
    `  auth-dir: ${q(c.authDir)}`,
    // Settings > Models > Accounts: the hub writes each credential's priority from the owner's order.
    // fill-first uses the highest ready tier, so Account 1 serves until it is blocked, then Account 2.
    // A session stays on its account (X-Session-ID) so the prompt cache holds; it moves on quota or auth errors only.
    'routing:',
    '  strategy: "fill-first"',
    '  session-affinity: true',
    '  session-affinity-rebind-on: "quota"',
    // Short limits are CLIProxyAPI's alone (the hub does not retry them again): 3 more rounds over the
    // accounts, waiting up to 30 s for a cooldown, and the 60 s rest after a provider error kept.
    // Blocks over 15 minutes the hub mirrors as disabled (index.ts syncParked).
    '  retry:',
    '    request-retry: 3',
    '    max-retry-interval: 30',
    '  cooldown:',
    '    transient-error-cooldown-seconds: 0',
    'requests:',
    '  tls-handshake-timeout-seconds: 15',
    'observability:',
    '  logs:',
    '    debug: false',
    '    logging-to-file: false',
    '    request-log: false',
    '  usage:',
    '    usage-statistics-enabled: false',
    `plugins: ${JSON.stringify({ ...c.plugins, enabled: c.pluginsEnabled === false ? false : (c.plugins?.enabled ?? true) })}`,
    '',
  ].join('\n');
}

export function writeConfig(files: CliproxyFiles, c: ConfigInput): void {
  ensurePrivateDirs(files);
  let plugins: Record<string, unknown> | undefined;
  if (existsSync(files.config)) {
    // Preserve only the plugin block: all listener, key and logging settings
    // are still regenerated. A damaged config must not silently lose entries.
    const previous = Bun.YAML.parse(readFileSync(files.config, 'utf8')) as { plugins?: unknown } | null;
    if (previous?.plugins && typeof previous.plugins === 'object' && !Array.isArray(previous.plugins)) {
      plugins = previous.plugins as Record<string, unknown>;
      // Older hubs always wrote exactly `plugins: {enabled: false}`; that is the old default, not an owner choice.
      const keys = Object.keys(plugins);
      if (keys.length === 1 && plugins.enabled === false) plugins = undefined;
    }
  }
  writeFileSync(files.config, renderConfig({ ...c, plugins: c.plugins ?? plugins }), { mode: 0o600 });
  try {
    chmodSync(files.config, 0o600);
  } catch {
    /* windows */
  }
}

/** Variables CLIProxyAPI may see: where programs and certificates are, the locale, and the owner's proxy for reaching providers. */
const KEEP = new Set([
  'PATH',
  'LANG',
  'LANGUAGE',
  'TZ',
  'TMPDIR',
  'TEMP',
  'TMP',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'all_proxy',
  // windows needs these to start a program at all
  'SYSTEMROOT',
  'SystemRoot',
  'WINDIR',
  'COMSPEC',
  'PATHEXT',
  'PROGRAMDATA',
]);

/**
 * The environment for CLIProxyAPI: only the names above (and LC_*), with
 * HOME pointed at its own folder. Nothing else of the hub's gets through:
 * not the hub token, not provider keys, not MANAGEMENT_PASSWORD (which
 * would turn on remote management) or DEPLOY.
 */
export function cliproxyEnv(base: Record<string, string | undefined>, dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if (KEEP.has(k) || k.startsWith('LC_')) out[k] = v;
  }
  return { ...out, HOME: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir };
}
