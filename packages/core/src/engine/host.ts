import type {
  MemoryEntry,
  MemoryHit,
  MemoryKind,
  MemoryScope,
  Notice,
  QuestionRequest,
  Session,
  Todo,
} from '../types';
import type { BypassAsk } from '../config/schema';
import type { ToolHost } from '../tools/types';
import type { Engine } from './engine';
import type { SessionRunner } from '../session/runner';
import { completeText } from '../session/stream';
import { reminder } from '../session/transcript';
import { assistantFor } from '../assistant/registry';
import { BugStore } from '../review/bugs';
import { callbacksOf } from '../security/callback-desk';
import { huntProject, sessionProject } from '../security/project-desk';
import { workflowsOf } from '../workflows/attached';
import { mapsOf } from '../maps/registry';
import { pimFor } from '../pim/registry';
import { watchesOf } from '../watches';
import { readFileSync, realpathSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { runDelegate } from './delegate';
import { sendSkillFiles } from '../extensions/skill-files';
import { logger } from '../util/log';
import { SecurityProjects } from '../security/projects';
import { TargetLogins } from '../security/target-logins';
import { huntGate, huntShell } from '../session/egress';
import { guardAnchor } from '../session/scope-guard';
import { forTarget } from '../config/secret-names';
import { incognitoNotice } from '../session/incognito';
import type { DelegateRequest } from '../tools/delegate';
import { hubKeyStore, memberKeyStore, memberSearchKeys, storeKeys } from '../tools/search-settings';
import { accountKv } from '../people/scoped';
import { OWNER_ID, isMember } from '../people/context';
import { checkShareable, outputsDir } from '../files/share';
import type { BrowserManager } from '../browser/manager';
import { loadPlaywright } from '../browser/runtime';
import type { RenderBrowser } from '../tools/render-file';
import { hubCapture, type CaptureOptions, type CaptureResult } from '../browser/capture';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { findFfmpeg } from '../util/ffmpeg';
import { generateImageFor } from '../images/generate';
import type { ImageRequest } from '../providers/types';

const log = logger('host');

/** Usage rows a helper call already added to its session's stats (the bus hands every listener the same record). */
const helperRowsCounted = new WeakSet<object>();

/** ToolHost bound to one running session. Tools call this, never the engine directly. */
export class EngineToolHost implements ToolHost {
  constructor(
    private engine: Engine,
    private runner: SessionRunner,
  ) {}

  private get session(): Session {
    return this.runner.session;
  }

  config() {
    return this.engine.config.get();
  }

  /** The hub's web search keys for the owner; a member's own first, the hub's only when the owner allowed it, else none, so DuckDuckGo (docs/design/ACCOUNTS.md 6). */
  searchKeys() {
    const acct = this.engine.accountOf(this.session);
    const hub = hubKeyStore(this.engine.config, this.engine.repos.kv);
    if (!isMember(acct)) return storeKeys(hub);
    const own = memberKeyStore(this.engine.accountSecrets, acct, accountKv(this.engine.repos.kv, acct));
    return memberSearchKeys(own, hub, !!this.engine.people.get(acct)?.settings.webSearch);
  }

  async runSubagent(opts: Parameters<ToolHost['runSubagent']>[0]) {
    return this.engine.runSubagent(opts);
  }

  /** Task's preflight (engine/tool-check.ts): the agent's tool lists as this session's account sees it. */
  subagentTools(agent: string) {
    const def = this.engine.agentNamed(agent, this.session.cwd, this.engine.accountOf(this.session));
    return def ? { name: def.name, tools: def.tools, disallowedTools: def.disallowedTools } : undefined;
  }

  askUser(sessionId: string, questions: QuestionRequest['questions'], signal?: AbortSignal) {
    return this.engine.askUser(sessionId, questions, signal ?? new AbortController().signal);
  }

  async complete(opts: { model?: string; system?: string; prompt: string; maxTokens?: number; signal?: AbortSignal; purpose?: string }) {
    const id = this.runner.id;
    const purpose = opts.purpose ?? 'chore';
    // completeText returns only text: its usage rows reach this session's stats here, so session limits and workflow totals see helper calls.
    // The main turn's rows ('turn', 'subagent') are added by the runner and never match; a row seen by two helpers at once counts once.
    const off = this.engine.bus.on((e) => {
      if (e.type !== 'usage.recorded' || e.record.sessionId !== id || helperRowsCounted.has(e.record)) return;
      if (e.record.purpose !== purpose && !e.record.purpose?.startsWith(`${purpose} (`)) return;
      helperRowsCounted.add(e.record);
      const r = e.record;
      this.engine.addStats(id, { inputTokens: r.inputTokens, outputTokens: r.outputTokens, cacheReadTokens: r.cacheReadTokens, cacheWriteTokens: r.cacheWriteTokens, costUsd: r.costUsd, ...(r.apiValueUsd !== undefined ? { apiValueUsd: r.apiValueUsd } : {}) });
    });
    try {
      return await completeText(this.engine, { ...opts, sessionId: id });
    } finally {
      off();
    }
  }

  /** The session's account's memory: a tool never reads or writes another account's (docs/design/ACCOUNTS.md). */
  private get mem() {
    return this.engine.memoryFor(this.engine.accountOf(this.session));
  }

  memory = {
    search: (query: string, opts?: { scope?: MemoryScope; scopeKey?: string; limit?: number; kinds?: MemoryKind[] }): Promise<MemoryHit[]> => this.mem.search(query, opts),
    save: (entry: { content: string; kind?: MemoryKind; scope?: MemoryScope; scopeKey?: string; tags?: string[]; sourceSessionId?: string; importance?: number }): Promise<MemoryEntry> =>
      this.mem.save({ ...entry, scopeKey: entry.scopeKey ?? (entry.scope === 'project' ? this.session.cwd : entry.scope === 'agent' ? this.session.agent : undefined), sourceSessionId: entry.sourceSessionId ?? this.runner.id }),
    remove: (id: string): Promise<boolean> => this.mem.remove(id),
  };

  setTodos(sessionId: string, todos: Todo[]) {
    this.engine.setTodos(sessionId, todos);
  }
  getTodos(sessionId: string) {
    return this.engine.getTodos(sessionId);
  }

  async notify(notice: Omit<Notice, 'id' | 'createdAt'>) {
    // the session's own account gets it, whatever the tool said
    // an incognito session's push carries no text (session/incognito.ts)
    const safe = this.session.incognito ? incognitoNotice(notice) : notice;
    await this.engine.notifier.send({ ...safe, accountId: this.engine.accountOf(this.session) });
  }

  saveOutput(sessionId: string, tool: string, content: string) {
    return this.engine.repos.outputs.save(sessionId, tool, content);
  }
  readOutput(id: string) {
    const out = this.engine.repos.outputs.get(id);
    // an output of another account's session reads as one that is not there
    const stored = out && (!out.sessionId || this.engine.sessionAccount(out.sessionId) === this.engine.accountOf(this.session)) ? out.content : undefined;
    if (stored !== undefined) return stored;
    // a cleared result that was never offloaded is read back from its message by tool call id (session/context-edit.ts)
    for (const m of this.engine.repos.messages.list(this.runner.id)) {
      for (const b of m.content) {
        if (b.type !== 'tool_result' || b.toolUseId !== id) continue;
        return typeof b.content === 'string' ? b.content : b.content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
      }
    }
    return undefined;
  }

  async listSkills() {
    // the same skills loadSkill would load: a member's session gets the ones that ship, plugin skills and their own
    return this.engine
      .skillsFor(this.engine.accountOf(this.session), this.session.cwd)
      .map((s) => ({ name: s.name, description: s.description, plugin: s.plugin, learned: s.learned }));
  }

  async loadSkill(name: string) {
    // a member's session loads the skills that ship, plugin skills and their own, never the owner's or another member's
    const acct = this.engine.accountOf(this.session);
    const skill = this.engine.skillNamed(name, this.session.cwd, acct);
    if (!skill) return undefined;
    const away = this.session.device !== 'local';
    // a learned skill lives on the hub, whatever device the session runs on; its use feeds the skill review
    if (skill.learned) {
      const store = this.engine.learnedSkillsFor(acct);
      const s = store.get(skill.name);
      if (!s) return undefined;
      store.recordUse(s.name);
      // Markdown only, so there is nothing else to open in its folder
      return { name: s.name, body: s.body, dir: away ? '' : s.dir };
    }
    // a built-in skill ships as text in the binary, whatever device the session runs on
    if (skill.body !== undefined) return { name: skill.name, body: skill.body, dir: skill.dir };
    // the list was read from the hub's disk (extensions/loader.ts), so the text is too, whatever device the session runs on.
    // Not a project's: on another device the folder is that device's, and the hub may hold an unrelated one at the same path
    // (a skill the hub also lists with no folder at all is the hub's own)
    const theirs = away && this.engine.skillNamed(skill.name, undefined, acct)?.path !== skill.path;
    let text: string;
    try {
      if (theirs) text = await this.engine.machineFor(this.session).readText(skill.path);
      else {
        // a plugin comes from someone else: a link in it must not bring in another file of the hub
        const root = skill.plugin && this.engine.extensions.plugins().find((p) => p.name === skill.plugin)?.dir;
        const outside = (p: string) => relative(realpathSync(root!), realpathSync(p)).split(sep)[0] === '..';
        if (root && (outside(skill.path) || outside(skill.dir))) throw new Error('it is a link to a file outside its plugin');
        text = readFileSync(skill.path, 'utf8');
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      throw new Error(`its file on ${theirs ? 'the device' : 'the hub'} could not be read (${code ?? (err as Error).message})`);
    }
    const loaded = { name: skill.name, body: text.replace(/^---\n[\s\S]*?\n---\n?/, '').trim(), dir: skill.dir };
    if (!away || theirs) return loaded;
    // its scripts run on the device, so they go there; without extra files there is no folder to name
    try {
      return { ...loaded, dir: (await sendSkillFiles(this.engine.machineFor(this.session), skill)) ?? '' };
    } catch (err) {
      log.warn(`could not copy the files of skill ${skill.name} to ${this.session.device}: ${(err as Error).message}`);
      return { ...loaded, away: true };
    }
  }

  async createRoutine(input: { name: string; schedule: string; prompt: string; agent?: string; cwd?: string; device?: string }) {
    return this.engine.createRoutineFromChat({ ...input, cwd: input.cwd ?? this.session.cwd, device: input.device ?? this.session.device, agent: input.agent ?? this.session.agent }, this.engine.accountOf(this.session));
  }

  setPermissionMode(sessionId: string, mode: Session['permissionMode']) {
    this.engine.setPermissionMode(sessionId, mode);
  }

  bypasses(sessionId: string, asks: BypassAsk[]) {
    return this.engine.bypasses(sessionId, asks);
  }

  shellEnded(sessionId: string, text: string) {
    if (sessionId !== this.runner.id) return;
    // a finished subagent child must not start an orphan turn nobody reads (subagent.ts does the same)
    this.runner.deliver({ block: reminder(text), wake: !this.session.meta?.subagent });
  }

  audit(sessionId: string, action: string, detail: string) {
    this.engine.audit(sessionId, action, detail);
  }

  get assistant() {
    return assistantFor(this.engine, this.engine.accountOf(this.session));
  }

  get bugs() {
    return new BugStore(this.engine.repos.db, this.engine.accountOf(this.session));
  }

  get securityProject() {
    const untrusted = this.engine.isUntrusted(this.session);
    return sessionProject(this.engine, this.session, untrusted) ?? huntProject(this.engine, this.session, guardAnchor(this.engine, this.session), untrusted);
  }

  get workflows() {
    return workflowsOf(this.engine);
  }

  /** Maps on the account the work runs for: a member's own key, home and cap, never the owner's (maps/service.ts). */
  get maps() {
    return mapsOf(this.engine);
  }

  /** The session's account's calendars and mail. */
  get pim() {
    return pimFor(this.engine, this.engine.accountOf(this.session));
  }

  untrusted(): boolean {
    return this.engine.isUntrusted(this.session);
  }

  /** Watches browse in the browser of the session's account: a member's own (docs/design/ACCOUNTS.md 5). */
  get watches() {
    return watchesOf(this.engine);
  }

  get learnedSkills(): NonNullable<ToolHost['learnedSkills']> {
    // each account writes its own: the owner's <home>/learned-skills, a member's <home>/accounts/<id>/learned-skills
    const acct = this.engine.accountOf(this.session);
    const store = this.engine.learnedSkillsFor(acct);
    const changed = <T>(v: T): T => {
      void this.engine.extensions.reload().catch(() => {});
      this.assistant?.startSkillReview();
      return v;
    };
    // a member's files on the hub stay under the owner's disk cap (people/disk.ts); the owner has none
    const room = (bytes: number) => {
      const no = this.engine.diskRefusal(acct, bytes);
      if (no) throw new Error(no);
    };
    return {
      list: () => store.list(),
      get: (name) => store.get(name),
      create: (input) => {
        room(Buffer.byteLength(input.body) + Buffer.byteLength(input.description) + 512);
        return changed(store.create({ ...input, sessionId: this.runner.id }));
      },
      patch: (name, input) => {
        room(Buffer.byteLength(`${input.content ?? ''}${input.pitfall ?? ''}${input.description ?? ''}`));
        return changed(store.patch(name, input));
      },
      disable: (name, reason) => changed(store.setEnabled(name, false, reason)),
      taken: (name) => {
        const s = this.engine.skillNamed(name, this.session.cwd, acct);
        if (!s || s.learned || s.name !== name) return undefined;
        return s.plugin ? `plugin ${s.plugin}` : s.source;
      },
    };
  }

  /** Past chats, without this session and the sessions it runs under (a subagent's parents). */
  get pastSessions(): NonNullable<ToolHost['pastSessions']> {
    const exclude: string[] = [];
    for (let s: Session | undefined = this.session, depth = 0; s && depth < 8; depth++) {
      exclude.push(s.id);
      s = s.parentId ? this.engine.getSession(s.parentId) : undefined;
    }
    return {
      // the session's own account's past only
      search: (q) => this.engine.searchPast({ ...q, exclude, accountId: this.engine.accountOf(this.session) }),
      read: (id, opts) => this.engine.readPast(id, { ...opts, exclude, accountId: this.engine.accountOf(this.session) }),
    };
  }

  deferredTools() {
    return this.engine.deferredToolsFor(this.runner.id);
  }

  get tasks() {
    return this.engine.backgroundTasks;
  }

  /** A Code or Assistant session on a device does the job and answers this one (engine/delegate.ts). */
  delegate(req: DelegateRequest) {
    return runDelegate(this.engine, this.runner.id, req);
  }

  /** ShareFile: the path checked against this session's folders now (files/share.ts). */
  shareCheck(path: string) {
    return checkShareable(path, this.engine.shareRoots(this.session), this.engine.config.paths.home);
  }

  /** Bash in a Security mode hunt: the hunt's egress gateway and sandbox (session/egress.ts). */
  huntShell() {
    return huntShell(this.engine, this.session);
  }

  /** LlmProbe and the Http tools: the same gateway, asked before each request the hub sends itself (session/egress.ts). */
  huntGate() {
    return huntGate(this.engine, this.session);
  }

  /** Callback: this hunt's tokens and their hits (security/callback-desk.ts). */
  callbacks() {
    return callbacksOf(this.engine)?.forSession(this.session);
  }

  /** One ${env:NAME} or ${secret:name} of a target's header. Any name that does not say it is for a target reads as not set. */
  targetSecret(kind: 'env' | 'secret', name: string): string | undefined {
    if (this.engine.isMemberSession(this.session) || !forTarget(kind, name)) return undefined;
    return kind === 'env' ? process.env[name] || undefined : this.engine.config.secretValue(name);
  }

  /** The Http tools: the headers of one of the project's role logins for a host (security/target-logins.ts). A subagent acts for the hunt it is in. */
  async targetRole(label: string | undefined, host: string) {
    const anchor = label === undefined ? undefined : guardAnchor(this.engine, this.session);
    if (!label || !anchor || this.engine.isMemberSession(this.session) || this.engine.isMemberSession(anchor)) return undefined;
    const project = new SecurityProjects(this.engine.repos.db, OWNER_ID).ofSession(anchor.id);
    if (!project) return undefined;
    const role = new TargetLogins(this.engine.repos.db, OWNER_ID, project.id, this.engine.config.paths.home).role(label, host);
    if ('error' in role) return role;
    if (!Object.keys(role.headers).length) return { error: `the login ${role.label} has only a password. These tools need a header such as Authorization or Cookie: ask the owner to add it on the project's Setup tab` };
    return { label: role.label, headers: role.headers };
  }

  outputsDir() {
    const dir = outputsDir(this.engine.config.paths.home, this.session.id);
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** RenderFile: a fresh headless Chromium per call from the hub's browser install (browser/manager.ts finds it). */
  async renderBrowser(): Promise<RenderBrowser | { error: string }> {
    const b = (this.engine as unknown as { browser?: BrowserManager }).browser;
    const executable = b?.executable();
    if (!b || !executable) return { error: 'No browser is installed on this hub yet, so files cannot be rendered. The owner can install one in Settings, Browser, Engines.' };
    try {
      return { chromium: (await loadPlaywright(b.runtimeDir())).chromium as unknown as RenderBrowser['chromium'], executable };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Capture: a fresh stock browser per call, files in this session's outputs folder (browser/capture.ts). A member's capture fits their disk cap and reaches only public addresses. */
  async capture(url: string, opts: CaptureOptions, signal?: AbortSignal): Promise<CaptureResult> {
    const full = this.diskRefusal();
    if (full) throw new Error(full);
    const b = (this.engine as unknown as { browser?: BrowserManager }).browser;
    return hubCapture(b, this.engine.config.paths.home, this.outputsDir(), url, opts, signal, this.engine.accountOf(this.session));
  }

  /** Why `more` bytes would not fit under the session's account's disk cap (people/disk.ts), or undefined. */
  diskRefusal(more = 0): string | undefined {
    return this.engine.diskRefusal(this.engine.accountOf(this.session), more);
  }

  ffmpeg() {
    return findFfmpeg(this.engine.config.paths.home);
  }

  /** GenerateImage: the session account's own providers (a member's own plans or keys only), one usage row. */
  generateImage(req: Omit<ImageRequest, 'model'> & { model?: string }) {
    return generateImageFor(this.engine, { ...req, accountId: this.engine.accountOf(this.session), sessionId: this.runner.id });
  }

  /** Pictures the user attached in this session, newest first; a seat turn reads the shared chat as its starter may see it. */
  chatImages() {
    const out: Array<{ bytes: Uint8Array; mime: string }> = [];
    for (const m of this.engine.turnMessages(this.runner.id)) {
      if (m.role !== 'user') continue;
      for (const b of m.content) if (b.type === 'image' && b.data) out.push({ bytes: Buffer.from(b.data, 'base64'), mime: b.mediaType });
    }
    return out.reverse();
  }

  /** The owner's board files in <home>/inspiration; a member's in their own folder. */
  inspirationDir() {
    const acct = this.engine.accountOf(this.session);
    return this.engine.isMemberSession(this.session) ? join(this.engine.config.paths.home, 'accounts', acct, 'inspiration') : join(this.engine.config.paths.home, 'inspiration');
  }
}
