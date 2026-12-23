/**
 * Callbacks with an engine: which session may plant and read tokens, the address a token's URL is
 * on, DNS names from the owner's Interactsh server, and the notice a first hit posts.
 * The rows are in security/callbacks.ts, the public endpoint in server routes-callback.ts.
 */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { LOGINS_KEY_FILE, open, seal, sealKey } from '../browser/logins';
import { OWNER_ID } from '../people/context';
import { isLocalName, isPrivateAddress, publicOnlyFetch } from '../people/net';
import { accountKey } from '../people/store';
import { CALLBACK_SERVER_TOOL, type SecurityCallback, type SecurityCallbackHit, type SecurityCallbackList } from '../client/security-callbacks';
import type { Engine } from '../engine/engine';
import type { HubAddress, Session } from '../types';
import { folderKey } from '../review/notes';
import { guardAnchor, loadScope } from '../session/scope-guard';
import { logger } from '../util/log';
import { oneLine, sleep } from '../util/text';
import { CallbackStore, dnsHit, dnsName, httpHit, type CallbackView, type NewHit } from './callbacks';
import { NotRegistered, dnsServers, newDnsId, newRegistration, poll, register, type Access, type DnsRegistration, type Interaction } from './interactsh';
import { SecurityProjectError, SecurityProjects } from './projects';

const log = logger('callbacks');

/** kv: Record<server origin, a sealed DnsRegistration>, so names keep working after a restart. Its private key reads every hit. */
const DNS_KV = 'security.callback.dns';
/** kv, per account: Record<server origin, ApprovedServer>. The hunt's shell can write scope.yaml, so naming a server there is not enough. */
const SERVERS_KV = 'security.callback.servers';
const POLL_MS = 15_000;
const BACKOFF_MAX_MS = 10 * 60_000;
/** A hunt plants many tokens: after a no, its next ones do not ask again for this long. */
const DENIED_MS = 10 * 60_000;

interface ApprovedServer {
  at: number;
  /** Addresses on the hub's own network the owner approved it at. */
  private: string[];
  /** Bypass mode said yes, not the owner (session/bypass.ts): the next token asks again. */
  bypassed?: true;
}

export interface PlantedCallback {
  id: string;
  url: string;
  /** Why a live host cannot reach `url`, or what to know about it. */
  note?: string;
  /** The same token on the hub itself, for a lab. */
  labUrl: string;
  dns: { name: string } | { missing: string };
}

/** What a Security session may do with callbacks, for the Callback tool. */
export interface SessionCallbacks {
  /** Asks the owner first when scope.yaml names a DNS server they have not approved. */
  plant(label: string, plantedFor: string, signal: AbortSignal): Promise<PlantedCallback>;
  tokens(): SecurityCallback[];
  hits(id?: string): SecurityCallbackHit[];
  /** The token's hits as soon as it has one, or none when the time is up. */
  wait(id: string, seconds: number, signal: AbortSignal): Promise<SecurityCallbackHit[]>;
  /** The hub is at its cap of stored hits, so new ones are dropped. */
  full(): boolean;
}

const attached = new WeakMap<object, CallbackDesk>();

export function attachCallbacks(engine: Engine, opts: { timer: boolean }): void {
  attached.set(engine, new CallbackDesk(engine, opts.timer));
}

export function callbacksOf(engine: object): CallbackDesk | undefined {
  return attached.get(engine);
}

export class CallbackDesk {
  private store: CallbackStore;
  private timer?: ReturnType<typeof setInterval>;
  private base: string;
  private addresses: () => HubAddress[] = () => [];
  private registering = new Map<string, Promise<DnsRegistration>>();
  private polling = new Map<string, Promise<void>>();
  private failing = new Map<string, { n: number; until: number }>();
  private denied = new Map<string, number>();

  constructor(
    private engine: Engine,
    timer: boolean,
  ) {
    this.store = new CallbackStore(engine.repos.db);
    this.base = `http://127.0.0.1:${engine.config.get().server.port}`;
    if (timer) {
      this.timer = setInterval(() => void this.pollAll(), POLL_MS);
      this.timer.unref?.();
    }
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** The server says where it listens, and its addresses from outside. */
  listening(url: string, addresses: () => HubAddress[]): void {
    this.base = url;
    this.addresses = addresses;
  }

  /** A request to the public endpoint. Unknown and expired tokens store nothing. */
  http(token: string, r: Parameters<typeof httpHit>[0]): void {
    this.record({ id: token }, httpHit(r));
  }

  /** One project's tokens and hits, for the page. Throws 404 like an unknown id for someone else's. */
  project(accountId: string, projectId: string): SecurityCallbackList {
    const project = new SecurityProjects(this.engine.repos.db, accountId).get(projectId);
    if (!project) throw new SecurityProjectError(404, 'No such project');
    const view = { accountId, project };
    return { tokens: this.store.tokens(view), hits: this.store.hits(view) };
  }

  forSession(session: Session): SessionCallbacks | { refused: string } {
    const anchor = guardAnchor(this.engine, session);
    if (!anchor) return { refused: 'it runs only in a Security session' };
    if (this.engine.isMemberSession(anchor) || this.engine.isMemberSession(session)) return { refused: "it is for the owner's sessions only" };
    if (this.engine.isUntrusted(session)) return { refused: 'this session reads untrusted content' };
    // a subagent's tokens are the hunt's: the owner reads the notice there, and it outlives the child
    const project = new SecurityProjects(this.engine.repos.db, OWNER_ID).ofSession(anchor.id);
    const view: CallbackView = { accountId: OWNER_ID, sessionId: anchor.id, ...(project ? { project } : {}) };
    const hits = (id?: string) => this.store.hits(view, id ? { callbackId: id } : { limit: 50 });
    return {
      plant: async (label, plantedFor, signal) => {
        const dns = await this.dnsFor(anchor, session, signal);
        const where = project ?? { device: anchor.device || 'local', cwd: folderKey(anchor.cwd) };
        const id = this.store.create({ accountId: OWNER_ID, sessionId: anchor.id, device: where.device, cwd: where.cwd, label, plantedFor, ...('id' in dns ? { dns } : {}) });
        const at = this.reach();
        return { id, url: `${at.base}/cb/${id}`, ...(at.note ? { note: at.note } : {}), labUrl: `${this.base}/cb/${id}`, dns: 'id' in dns ? { name: dnsName(dns.id, dns.server) } : dns };
      },
      tokens: () => this.store.tokens(view),
      hits,
      wait: async (id, seconds, signal) => {
        const until = Date.now() + seconds * 1000;
        const server = this.store.dnsServerOf(id);
        for (let n = 0; ; n++) {
          // a DNS server is asked every 3 seconds, not every second
          if (server && n % 3 === 0) await this.pollServer(server).catch(() => {});
          const found = hits(id);
          const left = until - Date.now();
          if (found.length || left <= 0) return found;
          await sleep(Math.min(1000, left), signal);
        }
      },
      full: () => this.store.full(OWNER_ID),
    };
  }

  /** The best address for a live host, or the hub's own with why. */
  private reach(): { base: string; note?: string } {
    const open = this.addresses().flatMap((a) => {
      const url = a.kind !== 'lan' && URL.canParse(a.url) ? new URL(a.url) : undefined;
      if (!url || isPrivateAddress(url.hostname) || isLocalName(url.hostname)) return [];
      return [{ base: a.url.replace(/\/+$/, ''), quick: a.kind === 'quick', tailnet: /\.ts\.net$/i.test(url.hostname) }];
    });
    const best = open.find((a) => !a.quick && !a.tailnet) ?? open.find((a) => a.quick);
    if (best) return { base: best.base, ...(best.quick ? { note: 'This is a quick tunnel: its address changes when the hub restarts, and later hits are then lost.' } : {}) };
    // the hub cannot see whether Funnel is on
    if (open[0]) return { base: open[0].base, note: 'This is a Tailscale name: a live host cannot reach it unless Tailscale Funnel is on for the hub.' };
    return { base: this.base, note: 'The hub has no public address, so a live host cannot reach this URL: use it for lab targets only. The owner can add a tunnel or a domain in Settings, Remote access.' };
  }

  private record(by: { id: string } | { dnsId: string }, h: NewHit, at?: number): void {
    const r = this.store.hit(by, h, at);
    if (r?.first) this.engine.notice(r.sessionId, `Callback hit: ${oneLine(r.label, 120)}`, 'info', 'Security', { type: 'callback', callbackId: r.callbackId });
  }

  // ----- DNS: the Interactsh server the hunt's scope.yaml names -----

  private async dnsFor(anchor: Session, session: Session, signal: AbortSignal): Promise<{ id: string; server: string } | { missing: string }> {
    const scope = await loadScope(this.engine.machineFor(anchor), anchor.cwd).catch(() => undefined);
    if (scope?.kind === 'bad') return { missing: `scope.yaml is not usable: ${scope.why}` };
    const servers = scope?.kind === 'ok' ? dnsServers(scope.scopes.flatMap((s) => s.callback)) : [];
    if (!servers.length) return { missing: 'not set up. The owner runs an Interactsh server and names it in scope.yaml, like callback: ["oast.example.com"]. Never use a public one: its operator would see target data' };
    const why: string[] = [];
    for (const server of servers) {
      try {
        if (!(await this.approve(server, anchor, session, signal))) {
          why.push(`${server}: the owner did not approve it`);
          continue;
        }
        const known = !!this.saved(server);
        const r = await this.registration(server);
        // a server that restarted has forgotten the client: the poll registers it again
        if (known) await this.pollServer(server);
        return { id: newDnsId(r), server };
      } catch (err) {
        why.push(`${server}: ${(err as Error).message}`);
      }
    }
    return { missing: `no server in scope.yaml registered the hub (${oneLine(why.join('; '), 300)}). A server with an auth token needs it as the secret ${secretName(servers[0])} in Settings, Secrets` };
  }

  private approved(): Record<string, ApprovedServer> {
    return this.engine.repos.kv.get<Record<string, ApprovedServer>>(accountKey(OWNER_ID, SERVERS_KV), {});
  }

  /**
   * The owner's yes to this exact origin, asked in every permission mode and never "always"; an unattended run gets a no.
   * Nothing goes out before it, not even a lookup: the name itself can carry data.
   */
  private async approve(server: string, anchor: Session, session: Session, signal: AbortSignal): Promise<boolean> {
    const host = new URL(server).hostname.replace(/^\[|\]$/g, '');
    const ownNetwork = isPrivateAddress(host) || isLocalName(host);
    const key = `${anchor.id} ${server}`;
    const ask = async (more: string): Promise<boolean> => {
      if ((this.denied.get(key) ?? 0) > Date.now()) return false;
      const res = await this.engine.requestApproval(
        session.id,
        { toolUseId: `callback_${Date.now().toString(36)}`, tool: CALLBACK_SERVER_TOOL, input: { server }, summary: `Let the hub register with ${server} for DNS callbacks and keep reading hits from it. This hunt's scope.yaml names it.${more}`, noAlways: true },
        signal,
        ['security-other'],
      );
      if (res.decision !== 'allow' && !signal.aborted) this.denied.set(key, Date.now() + DENIED_MS);
      if (res.decision === 'allow' && res.bypassed) bypassed = true;
      return res.decision === 'allow';
    };
    let bypassed = false;
    const save = (at: string[]) => this.engine.repos.kv.set(accountKey(OWNER_ID, SERVERS_KV), { ...this.approved(), [server]: { at: Date.now(), private: at, ...(bypassed ? { bypassed } : {}) } satisfies ApprovedServer });

    const kept = this.approved()[server];
    const had = kept?.bypassed ? undefined : kept;
    if (!had) {
      if (!(await ask(ownNetwork ? " It is on the hub's own network." : ''))) return false;
      save(isIP(host) && ownNetwork ? [host] : []);
      this.engine.audit(anchor.id, 'security.callback-server', server);
    }
    if (isIP(host)) return true;
    const found = (await lookup(host, { all: true, verbatim: true })).map((a) => a.address).filter(isPrivateAddress);
    const fresh = found.filter((a) => !had?.private.includes(a));
    if (!fresh.length) return true;
    // a name that looks public but leads inside is a new question; a local one was asked about above
    if ((had || !ownNetwork) && !(await ask(` Its name leads to ${fresh.join(', ')}, on the hub's own network.`))) return false;
    save(found);
    return true;
  }

  /** The only way to a server: approved, connected to at the address that was checked, no redirects. */
  private access(server: string): Access {
    const ok = this.approved()[server];
    if (!ok) throw new Error('the owner has not approved it');
    return { fetch: publicOnlyFetch(fetch, undefined, ok.private), token: this.engine.config.secretValue(secretName(server)) };
  }

  /** Undefined too when another key sealed it (a restored backup): the hub then registers again. */
  private saved(server: string): DnsRegistration | undefined {
    const sealed = this.engine.repos.kv.get<Record<string, string>>(DNS_KV, {})[server];
    const key = sealed ? sealKey(this.keyFile(), false) : undefined;
    const plain = key && open(key, `${DNS_KV}.${server}`, sealed);
    return plain ? (JSON.parse(plain) as DnsRegistration) : undefined;
  }

  private keyFile(): string {
    return `${this.engine.config.paths.home}/${LOGINS_KEY_FILE}`;
  }

  private registration(server: string): Promise<DnsRegistration> {
    const old = this.saved(server);
    if (old) return Promise.resolve(old);
    // two tokens at once share one registration, or the first one's names would be lost
    let made = this.registering.get(server);
    if (!made) {
      made = (async () => {
        const r = await newRegistration(server);
        await register(r, this.access(server));
        const sealed = seal(sealKey(this.keyFile(), true)!, `${DNS_KV}.${server}`, JSON.stringify(r));
        this.engine.repos.kv.set(DNS_KV, { ...this.engine.repos.kv.get<Record<string, string>>(DNS_KV, {}), [server]: sealed });
        return r;
      })().finally(() => this.registering.delete(server));
      this.registering.set(server, made);
    }
    return made;
  }

  /** Ask every approved server with a live token. Never throws: a server that is down is asked less and less often. */
  async pollAll(now = Date.now()): Promise<void> {
    try {
      const approved = this.approved();
      const due = this.store.dnsServers(now).filter((s) => approved[s] && (this.failing.get(s)?.until ?? 0) <= now);
      await Promise.all(
        due.map((server) =>
          this.pollServer(server).then(
            () => void this.failing.delete(server),
            (err) => {
              const n = (this.failing.get(server)?.n ?? 0) + 1;
              this.failing.set(server, { n, until: now + Math.min(POLL_MS * 2 ** n, BACKOFF_MAX_MS) });
              if (n === 1) log.warn(`callback server ${server} could not be read: ${(err as Error).message}`);
            },
          ),
        ),
      );
    } catch (err) {
      log.warn('callback poll failed', err);
    }
  }

  private pollServer(server: string): Promise<void> {
    let run = this.polling.get(server);
    if (!run) {
      run = this.readServer(server).finally(() => this.polling.delete(server));
      this.polling.set(server, run);
    }
    return run;
  }

  private async readServer(server: string): Promise<void> {
    const r = this.saved(server);
    if (!r) return;
    let found: Interaction[];
    try {
      found = await poll(r, this.access(server));
    } catch (err) {
      if (!(err instanceof NotRegistered)) throw err;
      return register(r, this.access(server));
    }
    for (const i of found) {
      const hit = toHit(i);
      if (hit) this.record({ dnsId: i.uniqueId }, hit, Math.min(i.at, Date.now()));
    }
  }
}

/** Per server, so a token never goes to another host a scope file names. */
const secretName = (server: string) => `interactsh.${new URL(server).hostname}`;

function toHit(i: Interaction): NewHit | undefined {
  if (i.protocol === 'dns') return dnsHit({ type: i.qType, labels: i.fullId.slice(0, -i.uniqueId.length).replace(/\.$/, ''), source: i.source });
  // the server answers http on the same names. Its other protocols (smtp, ldap) come with a DNS hit anyway
  if (i.protocol !== 'http') return undefined;
  const [head = '', ...body] = i.rawRequest.split('\r\n\r\n');
  const [first = '', ...lines] = head.split('\r\n');
  const [method = '', path = ''] = first.split(' ');
  const headers = lines.map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()] as [string, string]).filter(([k]) => k);
  return httpHit({ method, path, headers, body: body.join('\r\n\r\n'), source: i.source });
}
