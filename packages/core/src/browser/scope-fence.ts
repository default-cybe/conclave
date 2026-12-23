/**
 * The scope check on the requests of a guarded Security session's tabs
 * (docs/design/SECURITY-MODE.md 4). The scope guard reads the hosts a tool
 * call names; a click, a redirect or the page's own fetch names none, so each
 * request is checked here, by the egress gateway's rules, before it is sent.
 *
 * - Playwright's routes do not see redirect hops, and a context route would
 *   slow every tab of the profile. So a guarded tab gets a CDP session of its
 *   own with Fetch on, which pauses every request and every hop, and which
 *   attaches to the tab's cross-site frames and workers before they run.
 * - A popup's first request leaves before Playwright reports the popup. While
 *   a guarded tab is open the browser's documents (documents only) pause at the
 *   browser too: a popup of a guarded tab is held until its own session is on,
 *   and any other tab's document goes on unread.
 * - WebSockets do not pass through Fetch: manager.ts routes the pages' own, and
 *   a worker (or a popup's first document) has none.
 * - A guarded page has no SharedWorker, no WebTransport and no new service
 *   worker: their requests leave from outside the tab.
 *
 * shortcut: WebRTC, a WebSocket in a worker made from a blob: address (Playwright may start it first), in a blank popup's first moments or in a plain http lab app's worker or popup, and sockets opened before the guard came on are not checked; a browser of its own per hunt, behind the egress gateway, closes that.
 */
import type { BrowserContext, CDPSession, Page } from 'playwright-core';
import { servedPath, withHeaders, type GatewayVerdict } from '../security/gateway';
import { logger } from '../util/log';
import { bounded } from './manager';

const log = logger('browser');
const CDP_MS = 10_000;

/** A guarded session's scope and grants, as the scope guard last read them (session/scope-guard.ts makes it). */
export interface BrowserScope {
  /** Read the scope files when no guard check has yet. */
  load(): Promise<void>;
  /** The gateway's answer; a request let through on a grant counts on it. */
  check(host: string, path: string): GatewayVerdict;
  /** True for an in-scope or lab address: the recorder keeps no other. */
  listed(host: string, path: string): boolean;
  /** Why there is no usable scope, or undefined. */
  unusable(): string | undefined;
  /** Write a file of the recording in targets/<target>/ of the hunt folder, on its device. Returns the path. */
  saveCapture(target: string, name: 'endpoints.json' | 'openapi.json' | 'api_client.ts' | 'api_client.py', text: string): Promise<string>;
}

/** What an app loads from a CDN. The only types an unlisted host may answer. */
const STATIC = new Set(['Script', 'Stylesheet', 'Font', 'Image']);

/** Why a request may not go out; no `why` when it may (and is counted). `type` is CDP's resource type. */
export function checkRequest(scope: BrowserScope, type: string, url: string): { why?: string; lab?: boolean; headers?: Record<string, string> } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { why: 'the address does not parse' };
  }
  if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'about:') return {};
  if (!/^(https?|wss?):$/.test(u.protocol)) return { why: `${u.protocol} addresses are not checked` };
  const path = servedPath(u.pathname);
  if (path === undefined) return { why: `the path on ${u.hostname} has a broken %-escape` };
  const v = scope.check(u.hostname, path);
  return v.allow || (v.unlisted && STATIC.has(type)) ? { lab: v.lab, ...(v.headers ? { headers: v.headers } : {}) } : { why: v.reason };
}

/** Removed before a guarded page's scripts run: their requests come from outside the tab, so no session of the tab sees them. */
const NO_ESCAPE = `delete self.SharedWorker; delete self.WebTransport; if (self.ServiceWorkerContainer) ServiceWorkerContainer.prototype.register = () => Promise.reject(new DOMException('Blocked by the scope guard', 'SecurityError'));`;
const NO_SOCKETS = 'delete self.WebSocket; delete self.WebTransport;';
/** A popup's first document, and sometimes a worker, runs before it takes a script: its answer forbids sockets too (http: does not cover ws:). */
const SOCKET_CSP = 'connect-src http: https: data: blob:';
const POPUP_CSP = `${SOCKET_CSP}; worker-src 'none'`;

export interface FenceOptions {
  scope: BrowserScope;
  /** A request was refused. */
  blocked(text: string): void;
}

interface Tab extends FenceOptions {
  targetId: string;
  /** Resolves when the tab's requests pause at its own session. */
  armed: Promise<void>;
  ready: boolean;
  sessionId?: string;
  /** The tab's frames, to know the opener of a popup. */
  frames: Set<string>;
  /** Navigations checked at the browser: a popup's first, with its redirects. */
  held: Set<string>;
  /** Resolves when the page took its scripts: a held popup answers only after its first request goes on. */
  scripts?: Promise<void>;
  /** The script that keeps WebSocket from the frames of a popup's first document. */
  noSockets?: string;
}

interface Paused {
  requestId: string;
  networkId?: string;
  frameId: string;
  resourceType: string;
  request: { url: string; method: string; headers: Record<string, string> };
  /** One of these is set when the answer is paused, not the request. */
  responseStatusCode?: number;
  responseErrorReason?: string;
  responseHeaders?: Array<{ name: string; value: string }>;
}
type Raw = { send(method: string, params?: object): Promise<any>; on(event: string, fn: (p: any) => void): void };
const ALL = { patterns: [{ urlPattern: '*' }] };

/** One browser's guarded tabs. */
export class ScopeFence {
  private tabs = new Map<string, Tab>();
  private waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
  private lastId = 0;

  private constructor(private root: Raw) {
    root.on('Fetch.requestPaused', (p: Paused) => void this.onDocument(p));
    root.on('Target.receivedMessageFromTarget', (p: { sessionId: string; message: string }) => {
      const tab = [...this.tabs.values()].find((t) => t.sessionId === p.sessionId);
      if (tab) this.onMessage(tab, [p.sessionId], p.message);
    });
    root.on('Target.detachedFromTarget', (p: { sessionId: string }) => {
      for (const t of this.tabs.values()) if (t.sessionId === p.sessionId) this.drop(t);
    });
  }

  static async open(context: BrowserContext): Promise<ScopeFence> {
    const browser = context.browser();
    if (!browser) throw new Error('this browser cannot check the requests of a page');
    return new ScopeFence((await bounded('attaching to the browser', CDP_MS, browser.newBrowserCDPSession())) as unknown as Raw);
  }

  /** Check every request of this page from now on. Again on a guarded page: only the scope is replaced. */
  async guard(context: BrowserContext, page: Page, opts: FenceOptions): Promise<string> {
    const cdp: CDPSession = await bounded('attaching to the tab', CDP_MS, context.newCDPSession(page));
    const { targetInfo } = await bounded('reading the tab', CDP_MS, cdp.send('Target.getTargetInfo')).finally(() => void cdp.detach().catch(() => {}));
    const id = targetInfo.targetId;
    const tab = this.tabs.get(id) ?? this.add(id, opts, false);
    Object.assign(tab, opts);
    await tab.armed;
    await tab.scripts;
    // the page's own WebSockets are routed by now
    if (tab.noSockets) this.tell([tab.sessionId!], 'Page.removeScriptToEvaluateOnNewDocument', { identifier: tab.noSockets });
    tab.noSockets = undefined;
    return id;
  }

  /** Stop checking a tab: its session is guarded no more. */
  async release(targetId: string): Promise<void> {
    const tab = this.tabs.get(targetId);
    if (!tab?.sessionId) return;
    await this.root.send('Target.detachFromTarget', { sessionId: tab.sessionId }).catch(() => {});
    this.drop(tab);
  }

  private drop(tab: Tab): void {
    this.tabs.delete(tab.targetId);
    // other sessions' documents stop passing through here
    if (!this.tabs.size) void this.root.send('Fetch.disable').catch(() => {});
  }

  private add(targetId: string, opts: FenceOptions, popup: boolean): Tab {
    const tab: Tab = { ...opts, targetId, ready: false, frames: new Set([targetId]), held: new Set(), armed: Promise.resolve() };
    this.tabs.set(targetId, tab);
    tab.armed = this.arm(tab, popup).catch((err) => {
      this.drop(tab);
      throw err;
    });
    tab.armed.catch(() => {});
    return tab;
  }

  private async arm(tab: Tab, popup: boolean): Promise<void> {
    await bounded('watching for popups', CDP_MS, this.root.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document' }] }));
    tab.sessionId = (await bounded('attaching to the tab', CDP_MS, this.root.send('Target.attachToTarget', { targetId: tab.targetId, flatten: false }))).sessionId as string;
    const path = [tab.sessionId];
    const { paused, scripts } = this.setUp(path);
    const noSockets = popup ? this.ask(path, 'Page.addScriptToEvaluateOnNewDocument', { source: NO_SOCKETS }) : undefined;
    tab.scripts = Promise.all([scripts, noSockets]).then(([, script]) => void (tab.noSockets = script?.identifier));
    tab.scripts.catch(() => {});
    await paused;
    if (!popup) await tab.scripts;
    tab.ready = true;
  }

  /** Pause a page's or a cross-site frame's requests, and catch its own frames and workers. */
  private setUp(path: string[]): { paused: Promise<unknown>; scripts: Promise<unknown> } {
    const scripts = Promise.all([
      this.ask(path, 'Page.enable'),
      this.ask(path, 'Page.addScriptToEvaluateOnNewDocument', { source: NO_ESCAPE }),
      // a service worker the site already has would answer the page's requests from outside the tab
      this.ask(path, 'Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }),
      this.ask(path, 'Network.setBypassServiceWorker', { bypass: true }),
    ]);
    scripts.catch(() => {});
    const paused = Promise.all([this.ask(path, 'Fetch.enable', ALL), this.ask(path, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false })]);
    return { paused, scripts };
  }

  // Playwright drops the events of sessions it did not make, so these are not flat: each level wraps the message of the next
  private tell(path: string[], method: string, params: object = {}, id = ++this.lastId): Promise<void> {
    let message = JSON.stringify({ id, method, params });
    for (let i = path.length - 1; i > 0; i--) message = JSON.stringify({ id: ++this.lastId, method: 'Target.sendMessageToTarget', params: { sessionId: path[i], message } });
    return this.root.send('Target.sendMessageToTarget', { sessionId: path[0], message }).then(
      () => {},
      (err) => this.waiting.get(id)?.reject(err as Error),
    );
  }

  private ask(path: string[], method: string, params: object = {}): Promise<any> {
    const id = ++this.lastId;
    const answer = new Promise<any>((resolve, reject) => this.waiting.set(id, { resolve, reject }));
    void this.tell(path, method, params, id);
    return bounded(method, CDP_MS, answer).finally(() => this.waiting.delete(id));
  }

  private onMessage(tab: Tab, path: string[], message: string): void {
    const m = JSON.parse(message) as { id?: number; method?: string; params?: any; result?: unknown; error?: { message: string } };
    if (m.id !== undefined) {
      const w = this.waiting.get(m.id);
      if (m.error) w?.reject(new Error(m.error.message));
      else w?.resolve(m.result);
    } else if (m.method === 'Fetch.requestPaused') {
      const p = m.params as Paused;
      tab.frames.add(p.frameId);
      if (p.responseStatusCode || p.responseErrorReason) return void this.respond((method, params) => this.ask(path, method, params), p, SOCKET_CSP);
      // a worker's script is of type Other
      const [method, params] = this.answer(tab, p, p.resourceType === 'Other');
      void this.tell(path, method, params);
    } else if (m.method === 'Page.frameAttached') tab.frames.add(m.params.frameId);
    else if (m.method === 'Target.receivedMessageFromTarget') this.onMessage(tab, [...path, m.params.sessionId], m.params.message);
    else if (m.method === 'Target.attachedToTarget') void this.onChild(tab, [...path, m.params.sessionId], m.params.targetInfo);
  }

  /** A cross-site frame or a worker of the tab, waiting to start. One that cannot be set up is never let run. */
  private async onChild(tab: Tab, path: string[], info: { targetId: string; type: string }): Promise<void> {
    try {
      if (info.type === 'iframe') {
        tab.frames.add(info.targetId);
        const { paused, scripts } = this.setUp(path);
        await Promise.all([paused, scripts]);
      } else {
        // a worker's fetches pause at its page
        await this.ask(path, 'Runtime.evaluate', { expression: NO_SOCKETS });
        await this.ask(path, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false }).catch(() => {});
      }
      void this.tell(path, 'Runtime.runIfWaitingForDebugger');
    } catch (err) {
      log.warn(`scope check: a ${info.type} stays stopped: ${(err as Error).message}`);
    }
  }

  /** Pass a paused answer on; one that can run scripts gets the policy. Fetch.continueResponse would ignore it. */
  private async respond(send: Raw['send'], p: Paused, policy: string): Promise<void> {
    const requestId = p.requestId;
    const type = p.responseHeaders?.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? '';
    const status = p.responseStatusCode ?? 0;
    try {
      if (!status || (status > 299 && status < 400) || (type && !/html|xml|svg|script/i.test(type))) return void (await send('Fetch.continueRequest', { requestId }));
      const { body, base64Encoded } = await send('Fetch.getResponseBody', { requestId });
      // the body is decoded by now
      const headers = (p.responseHeaders ?? []).filter((h) => !/^content-(encoding|length)$/i.test(h.name));
      await send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [...headers, { name: 'Content-Security-Policy', value: policy }], body: base64Encoded ? body : Buffer.from(body).toString('base64') });
    } catch {
      await send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => {});
    }
  }

  /** The CDP command that answers a paused request. */
  private answer(tab: Tab, p: Paused, interceptResponse = false): [string, object] {
    let v: ReturnType<typeof checkRequest>;
    try {
      v = checkRequest(tab.scope, p.resourceType, p.request.url);
    } catch (err) {
      v = { why: `the scope could not be checked: ${(err as Error).message}` };
    }
    const why = v.why;
    // Chromium lets no http: page that was answered here call a private address, so a lab app on a docker name keeps its own answer
    const own = v.lab && /^http:\/\/(?!localhost[:/]|127\.|\[::1\])/.test(p.request.url);
    // the program's own headers; Chromium still adds the cookies itself
    const headers = v.headers && Object.entries(withHeaders(p.request.headers, v.headers)).map(([name, value]) => ({ name, value }));
    if (!why) return ['Fetch.continueRequest', { requestId: p.requestId, interceptResponse: interceptResponse && !own, ...(headers ? { headers } : {}) }];
    tab.blocked(`Scope guard blocked a ${p.request.method} request (${p.resourceType.toLowerCase()}): ${why}.`);
    // aborted, not blocked: the tab stays on the page it was on
    return ['Fetch.failRequest', { requestId: p.requestId, errorReason: 'Aborted' }];
  }

  /** A document of any tab in the browser: only a guarded tab's popup is checked here. */
  private async onDocument(p: Paused): Promise<void> {
    let reply: [string, object] = ['Fetch.continueRequest', { requestId: p.requestId }];
    // only a popup's first answers are paused, below
    if (p.responseStatusCode || p.responseErrorReason) return this.respond((method, params) => this.root.send(method, params), p, POPUP_CSP);
    const popup = await this.popup(p).catch((err) => {
      log.warn(`scope check: a popup was stopped: ${(err as Error).message}`);
      reply = ['Fetch.failRequest', { requestId: p.requestId, errorReason: 'Aborted' }];
      return undefined;
    });
    if (popup) reply = this.answer(popup, p, true);
    await this.root.send(...reply).catch(() => {});
  }

  /** The guarded popup whose first navigation this is, its session on, or undefined. */
  private async popup(p: Paused): Promise<Tab | undefined> {
    const tabs = [...this.tabs.values()];
    const held = tabs.find((t) => p.networkId && t.held.has(p.networkId));
    if (held) return held;
    let tab = this.tabs.get(p.frameId);
    if (tab?.ready || (!tab && tabs.some((t) => t.frames.has(p.frameId)))) return undefined;
    if (!tab) {
      const { targetInfos } = (await this.root.send('Target.getTargets').catch(() => ({ targetInfos: [] }))) as { targetInfos: Array<{ targetId: string; openerId?: string }> };
      const opener = targetInfos.find((t) => t.targetId === p.frameId)?.openerId;
      const from = opener && tabs.find((t) => t.frames.has(opener));
      if (!from) return undefined;
      tab = this.tabs.get(p.frameId) ?? this.add(p.frameId, { scope: from.scope, blocked: from.blocked }, true);
    }
    if (p.networkId) tab.held.add(p.networkId);
    await tab.armed;
    return tab;
  }
}
