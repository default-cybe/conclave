/**
 * A hunt's shell sandbox (docs/design/SECURITY-MODE.md 4.2) on the hub's own
 * device: one bwrap per hunt whose network namespace has only its own
 * loopback, so the hunt's egress gateway is the only way out.
 *
 * - The holder is the forwarder: the hub's own binary run as bun inside bwrap.
 *   It listens on the sandbox's 127.0.0.1 and passes requests to the gateway's
 *   unix socket, which is bound in. It ends when its stdin closes, so a
 *   crashed hub leaves nothing running.
 * - Every command of the hunt joins the holder's namespaces with nsenter, so a
 *   server one command starts answers the next one.
 * - Loopback through the proxy is the sandbox's own when something listens
 *   there, else the hub's (a lab stack published on the hub), through the
 *   gateway. Raw sockets reach only the sandbox's own loopback.
 * - Files: the hunt folder is writable, the rest of the disk read-only. The
 *   hub's homes are hidden. The home folder shows its plain entries and the
 *   tool folders below; every other dot entry (keys, logins, browser
 *   profiles) is left out, so one nobody listed here is hidden too.
 */
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { claudeHome, codexHome } from '../config/paths';
import { hubPrivateDirs } from '../machine/private';

/** Tools and their data among a home's dot entries. ~/.local shows all but share and state. */
const HOME_TOOLS = ['.local/share/uv/tools', '.local/share/uv/python', '.local/share/pipx', '.local/share/pnpm', '.local/share/mise', '.local/share/fnm', '.bun', '.cargo/bin', '.rustup', '.nvm', '.pyenv', '.rbenv', '.asdf', '.deno', '.venvs', '.pdtm', '.dotnet', '.cache/ms-playwright'];
const SECRET_NAME = /secret|credential|password|vault|backup|keystore|\.(pem|key|jks|p12|pfx|kdbx|env)$/i;
const INSIDE = '/run/conclave';
const START_TIMEOUT_MS = 15_000;

/** The proxy inside the sandbox. Plain JS: it runs with `bun -e`, also from the compiled hub binary (BUN_BE_BUN). */
const FORWARDER = String.raw`
const http = require('node:http'), net = require('node:net');
const GATEWAY = '${INSIDE}/gw/gw.sock';
const OWN = /^(localhost|.+\.localhost|127(\.\d+){3}|0\.0\.0\.0|\[?::1\]?)$/i;
process.on('uncaughtException', () => {});
// the loopback address where the sandbox itself listens on this port, if any
const here = (host, port, cb) => {
  const tries = OWN.test(host) && port > 0 && port < 65536 ? ['127.0.0.1', '::1'] : [];
  const next = () => {
    const h = tries.shift();
    if (!h) return cb();
    const s = net.connect({ host: h, port });
    s.once('connect', () => { s.destroy(); cb(h); });
    s.once('error', next);
  };
  next();
};
const server = http.createServer((req, res) => {
  let u;
  try { u = new URL(req.url); } catch {}
  const port = Number(u && u.port) || 80;
  here(u ? u.hostname : '', port, (h) => {
    const headers = { ...req.headers };
    if (h) { delete headers['proxy-authorization']; delete headers['proxy-connection']; }
    const up = http.request(h ? { host: h, port, method: req.method, path: u.pathname + u.search, headers } : { socketPath: GATEWAY, method: req.method, path: req.url, headers });
    up.on('response', (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', (e) => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Conclave sandbox: ' + e.message + '\n');
    });
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
});
server.on('connect', (req, sock, head) => {
  const m = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(req.url) || [];
  sock.on('error', () => sock.destroy());
  here(m[1] || '', Number(m[2]), (h) => {
    const up = net.connect(h ? { host: h, port: Number(m[2]) } : { path: GATEWAY });
    up.on('error', () => sock.destroy());
    up.on('close', () => sock.destroy());
    sock.on('close', () => up.destroy());
    up.once('connect', () => {
      if (h) sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      else {
        let lines = 'CONNECT ' + req.url + ' HTTP/1.1\r\n';
        for (let i = 0; i < req.rawHeaders.length; i += 2) lines += req.rawHeaders[i] + ': ' + req.rawHeaders[i + 1] + '\r\n';
        up.write(lines + '\r\n');
      }
      if (head && head.length) up.write(head);
      up.pipe(sock);
      sock.pipe(up);
    });
  });
});
server.listen(0, '127.0.0.1', () => process.stdout.write(server.address().port + '\n'));
process.stdin.on('end', () => process.exit(0)).on('close', () => process.exit(0)).resume();
`;

/** bwrap on this device, or undefined (macOS, Windows, a hub without it). */
export function bwrapPath(): string | undefined {
  return process.platform === 'linux' ? (Bun.which('bwrap') ?? undefined) : undefined;
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

const under = (dir: string, p: string) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);

const entries = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/** The bwrap arguments that show one entry of the home: a link stays a link, so one that points at a hidden folder dangles. */
function show(path: string): string[] {
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (st?.isSymbolicLink()) return ['--symlink', readlinkSync(path), path];
  return st?.isDirectory() || st?.isFile() ? ['--ro-bind-try', path, path] : [];
}

function homeArgs(home: string): string[] {
  const names = [
    ...entries(home).filter((n) => !n.startsWith('.') && !SECRET_NAME.test(n)),
    ...entries(join(home, '.local')).filter((n) => n !== 'share' && n !== 'state').map((n) => join('.local', n)),
  ];
  // private scratch, so a tool that writes its config at start still runs
  const scratch = ['.config', '.cache', '.npm', '.semgrep'].flatMap((n) => ['--tmpfs', join(home, n)]);
  return ['--tmpfs', home, ...scratch, ...[...names, ...HOME_TOOLS].flatMap((n) => show(join(home, n)))];
}

/** What a hunt must never see: the hub's homes and logins, and marked files outside them. */
function hidden(homes: string[]): { hide: string[]; marked: string[] } {
  const hide = [...new Set([...homes, claudeHome(), codexHome(), '/etc/conclave'].filter((p) => existsSync(p)).map(real))];
  return { hide, marked: hubPrivateDirs().filter((p) => existsSync(p)).map(real).filter((p) => !hide.some((d) => under(d, p))) };
}

/** Something a hunt must not reach that lies in this folder, so no sandbox starts there. */
export function heldIn(cwd: string, homes: string[], home = homedir()): string | undefined {
  const { hide, marked } = hidden(homes);
  return [real(home), ...hide, ...marked, '/tmp', '/var/tmp', '/run', '/dev', '/proc'].find((p) => under(real(cwd), p));
}

export interface SandboxOptions {
  bwrap: string;
  /** The sandbox's own folder on the hub: its /tmp, and gw/ with the gateway's socket. */
  dir: string;
  /** The hunt folder. */
  cwd: string;
  /** Other folders the hunt writes to (its worktrees). */
  writable?: string[];
  /** The hub's homes. */
  hide: string[];
  /** Tests: the home folder. */
  home?: string;
  /** Make the gateway listen on this socket. Returns what closes it. */
  listen(socket: string): Promise<() => void>;
}

export class HuntSandbox {
  private constructor(
    readonly cwd: string,
    private readonly dir: string,
    private readonly proc: { kill(signal: NodeJS.Signals): void; readonly exited: Promise<number>; readonly exitCode: number | null; readonly signalCode: unknown },
    /** The sandbox's first process, as the hub sees it. */
    private readonly pid: number,
    private readonly port: number,
    private readonly unlisten: () => void,
    private readonly tools: { nsenter: string; env: string },
  ) {}

  static async start(o: SandboxOptions): Promise<HuntSandbox> {
    const nsenter = Bun.which('nsenter');
    const env = Bun.which('env');
    if (!nsenter || !env) throw new Error('nsenter (util-linux) and env (coreutils) are needed next to bwrap');
    const cwd = real(o.cwd);
    const home = real(o.home ?? homedir());
    const { hide, marked } = hidden(o.hide);
    const held = heldIn(cwd, o.hide, home);
    if (held) throw new Error(`the hunt folder ${cwd} holds ${held}, which a hunt must not reach. Start the hunt in a folder of its own`);

    const gw = join(o.dir, 'gw');
    const tmp = join(o.dir, 'tmp');
    // what a crashed hub left
    await rm(gw, { recursive: true, force: true });
    await mkdir(o.dir, { recursive: true, mode: 0o700 });
    await mkdir(gw, { mode: 0o700 });
    await mkdir(tmp, { recursive: true, mode: 0o700 });
    const unlisten = await o.listen(join(gw, 'gw.sock'));
    const info = join(o.dir, 'info.json');
    const errors = join(o.dir, 'errors.log');
    const argv = [
      ...['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/run', '--tmpfs', '/var/tmp', '--bind', tmp, '/tmp'],
      ...homeArgs(home),
      ...hide.flatMap((p) => ['--tmpfs', p]),
      ...marked.flatMap((p) => (statSync(p).isDirectory() ? ['--tmpfs', p] : ['--ro-bind', '/dev/null', p])),
      ...[cwd, ...(o.writable ?? []).map(real)].flatMap((p) => ['--bind', p, p]),
      ...['--ro-bind', gw, `${INSIDE}/gw`, '--ro-bind', process.execPath, `${INSIDE}/bun`],
      ...[home, ...hide].flatMap((p) => ['--remount-ro', p]),
      ...['--unshare-user', '--unshare-net', '--unshare-pid', '--unshare-ipc', '--die-with-parent', '--new-session', '--chdir', '/'],
      // a hub that runs as root would give joined commands every capability in the sandbox, enough to unmount what hides the secrets
      ...(process.getuid?.() === 0 ? ['--uid', '1000', '--gid', '1000'] : []),
      ...['--info-fd', '3', '--', `${INSIDE}/bun`, '-e', FORWARDER],
    ];
    const proc = Bun.spawn(['/bin/sh', '-c', 'exec 3>"$0"; exec "$@"', info, o.bwrap, ...argv], {
      cwd: '/',
      env: { PATH: process.env.PATH ?? '', BUN_BE_BUN: '1' },
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: Bun.file(errors),
    });
    proc.unref();
    try {
      const first = await Promise.race([proc.stdout.getReader().read(), Bun.sleep(START_TIMEOUT_MS).then(() => undefined)]);
      const port = Number(new TextDecoder().decode(first?.value));
      if (!port) throw new Error((await Bun.file(errors).text().catch(() => '')).trim().slice(0, 500) || (first ? 'the sandbox ended at once' : 'the sandbox did not answer in time'));
      const pid = Number((JSON.parse(readFileSync(info, 'utf8')) as Record<string, unknown>)['child-pid']);
      if (!pid) throw new Error('bwrap did not say its process id');
      return new HuntSandbox(o.cwd, o.dir, proc, pid, port, unlisten, { nsenter, env });
    } catch (err) {
      proc.kill('SIGKILL');
      unlisten();
      throw err;
    }
  }

  get alive(): boolean {
    return this.proc.exitCode === null && this.proc.signalCode === null;
  }

  /** The gateway's URL as commands inside reach it. */
  proxyUrl(gatewayUrl: string): string {
    const u = new URL(gatewayUrl);
    u.port = String(this.port);
    return u.href.replace(/\/$/, '');
  }

  /**
   * The argv that runs one inside. nsenter waits for its child, so it ignores the stop signals the whole
   * process group gets: the command then has the same grace before SIGKILL as outside.
   */
  readonly wrap = (argv: string[], cwd: string): string[] => {
    if (!this.alive) throw new Error("the hunt's sandbox has ended; run the command again");
    const { nsenter, env } = this.tools;
    return [
      ...[env, '--ignore-signal=TERM,INT', nsenter, '-t', String(this.pid), '-U', '-m', '-n', '-p', '-i', '--preserve-credentials', '--'],
      // the folder is looked up inside: the sandbox's /tmp is not the hub's. The words are the ones LocalMachine.exec uses
      ...[env, '--default-signal=TERM,INT', '/bin/sh', '-c', 'cd -- "$0" 2>/dev/null || { echo "Working directory does not exist: $0" >&2; exit 1; }; exec "$@"', cwd, ...argv],
    ];
  };

  /** End everything that runs inside and remove the socket. Its /tmp stays for the next start. */
  async stop(): Promise<void> {
    this.proc.kill('SIGKILL');
    await this.proc.exited;
    this.unlisten();
    await rm(join(this.dir, 'gw'), { recursive: true, force: true });
  }
}
