/**
 * One store for live hub data. Fed by REST on boot and by engine events from
 * ConclaveClient.connect afterwards.
 */
import { useEffect, useMemo, useState, type RefObject } from 'react';
import { create } from 'zustand';
import type {
  ApprovalRequest,
  ApprovalResponse,
  Checkpoint,
  ContentBlock,
  Device,
  EngineEventEnvelope,
  LimitState,
  MemoryEntry,
  Message,
  Notice,
  QuestionRequest,
  QueuedMessage,
  RemoteStatus,
  Routine,
  RoutineRun,
  Session,
  ShellInfo,
  Task,
  Todo,
  ToolResultBlock,
  ToolUseBlock,
  TransferSnapshot,
} from '@conclave/core/types';
import { ApiError } from '@conclave/core/client';
import type { AccountsStatus, AlertItem, AppDto, Attachment, ChatInviteCard, FriendDto, HubInfo, ImportOffer, InboxItemDto, MeDto, ModelGroup, McpStatus, ProjectDto, ReceivedShareDto, SendInput, SendResult, SentShareDto, SharedProjectDto, SubscriptionsStatus, ToolInfo } from '@conclave/core/client';
import { limitKey } from '@conclave/core/accounts/windows';
import type { AgentDef, CommandDef, SkillDef } from '@conclave/core/extensions/types';
import { api, connectClient, loadConnection, webSocketImpl, type Connection } from '@/lib/api';
import { dropDraft } from '@/features/chat/draft';
import { clearComments } from '@/features/chat/lineComments';
import { reportHubError } from '@/lib/identity';
import { clientLog } from '@/lib/clientLog';
import { followMove, recoverAddress, rememberAddresses } from '@/lib/remote';
import { appInUse, deviceNotice, isDesktopApp, syncDeviceNotify, watchPresence } from '@/lib/notify';
import { watchAttention } from '@/lib/attention';
import { registerModelNames } from '@/lib/models';
import { dispatchNextEvent } from '@/lib/next/events';
import { afterHubList, newPendingId, pendingIdsOf, shownQueue, withoutIds, type Sending } from './queue';

export type ConnState = 'connecting' | 'open' | 'closed';

export interface ToolRun {
  status: 'running' | 'ok' | 'error';
  name: string;
  startedAt: number;
  finishedAt?: number;
  progress: string;
  result?: ToolResultBlock;
  /** A download, copy or install's parsed state from the hub (Next look, #571): the newest revision; kept after the end for the settled row. */
  transfer?: TransferSnapshot;
}

export interface Toast extends Notice {
  action?: { label: string; run: () => void };
  /** Stays until dismissed (it needs the owner). */
  sticky?: boolean;
  /** Auto dismiss after this many ms. Default 5000. */
  ttl?: number;
}

/** Hub config as returned by GET /api/config (config.ui.onboarded, ui.limitWarn ...). */
export type HubConfig = Record<string, unknown> & {
  ui?: { theme?: string; onboarded?: boolean; onboardingSteps?: string[]; limitWarn?: number; limitFault?: number };
  /** laterHidden: the owner hid Home's "Set up later" list. */
  setup?: { completedAt?: number; progress?: Record<string, unknown>; laterHidden?: boolean };
};

export interface HubState {
  conn: ConnState;
  booted: boolean;
  /** When this data was last known good: the last full load, or the moment the live connection dropped. */
  syncedAt?: number;
  hub?: HubInfo;
  sessions: Record<string, Session>;
  messages: Record<string, Message[]>;
  messagesLoaded: Record<string, boolean>;
  /** The hub holds messages older than the first one loaded (a full page came back): loadOlder reads them. */
  messagesOlder: Record<string, boolean>;
  /** The last full read of the transcript failed: what was held stays, and the view offers Try again. */
  messagesFailed: Record<string, true>;
  streaming: Record<string, true>;
  tools: Record<string, ToolRun>;
  approvals: Record<string, ApprovalRequest>;
  questions: Record<string, QuestionRequest>;
  /** File conflicts and stuck turns, for the Inbox (GET /api/alerts, alert.raised, alert.cleared). */
  alerts: Record<string, AlertItem>;
  /** Offers to import a newly paired computer's chats, by device (GET /api/import/offers, import.offer). */
  importOffers: Record<string, ImportOffer>;
  todos: Record<string, Todo[]>;
  /** Messages waiting while a session works, by session, as the hub lists them (GET /queue, session.queue). store/queue.ts. */
  queues: Record<string, QueuedMessage[]>;
  /** Messages this app sent while a session worked that the hub's list does not show yet. */
  sending: Record<string, Sending[]>;
  limits: Record<string, LimitState>;
  tasks: Record<string, Task>;
  routines: Record<string, Routine>;
  runs: Record<string, RoutineRun[]>;
  memories: Record<string, MemoryEntry>;
  devices: Record<string, Device>;
  /** Paired apps (GET /api/clients, app.updated). Phones and browsers are here, not in devices: they pair as apps and run no work (lib/apps.ts). */
  apps: Record<string, AppDto>;
  checkpoints: Record<string, Checkpoint[]>;
  /** The background shells the hub holds per session (GET /api/sessions/:id/shells, shells.updated); unset until asked or on a hub without the route. */
  shells: Record<string, ShellInfo[]>;
  agents: AgentDef[];
  models: ModelGroup[];
  commands: CommandDef[];
  skills: SkillDef[];
  toolList: ToolInfo[];
  mcp: McpStatus[];
  toasts: Toast[];
  /** /btw side questions per session, newest last: shown as cards, never part of the transcript. */
  btws: Record<string, BtwCard[]>;
  usageVersion: number;
  configVersion: number;
  /** Hub config, loaded at boot and after config.updated. Undefined until loaded. */
  config?: HubConfig;
  /** Which provider secrets are set (names only, never values). keyed: providers with a key from any source. */
  secrets?: { providers: string[]; values: string[]; keyed?: string[] };
  /** Remote access, from the last remote.updated event (Settings, Remote access loads it too). */
  remote?: RemoteStatus;
  /** Subscription sign-in (CLIProxyAPI), from GET /api/subscriptions and subscriptions.updated. */
  subscriptions?: SubscriptionsStatus;
  /** Accounts and their order (Settings > Models > Accounts), from GET /api/accounts and accounts.updated. */
  accounts?: AccountsStatus;
  /** Friends' hubs, not removed ones (docs/design/FRIENDS.md), from GET /api/friends and friend.updated. */
  friends: Record<string, FriendDto>;
  /** Notes from friends, newest first, from GET /api/friends/inbox and friend.message. */
  friendNotes: InboxItemDto[];
  /** Shares friends sent (the Inbox cards), from GET /api/shares/received and friend.share. */
  receivedShares: Record<string, ReceivedShareDto>;
  /** Shares this hub sent, from GET /api/shares/sent and friend.share.sent. */
  sentShares: Record<string, SentShareDto>;
  /** Projects shared with friends, from GET /api/shared-projects and friend.project. */
  sharedProjects: Record<string, SharedProjectDto>;
  /** Projects across devices, for Group by Project (GET /api/projects and project.updated). */
  projects: Record<string, ProjectDto>;
  /** Who is signed in (GET /api/me, docs/design/ACCOUNTS.md). Undefined on a hub from before accounts: the owner. */
  me?: MeDto;
  /** Chats you were invited to (GET /api/chats/invites, SHARED-WITH-MEMBERS.md 6): Accept or Decline in the sidebar. */
  chatInvites: ChatInviteCard[];
  /** Chats you are in that someone else owns (GET /api/chats/shared), by chat id. */
  sharedChats: Record<string, ChatInviteCard>;
  /** Your seat in a chat someone else owns, by that chat's id: never a chat in the list, only its status drives your Stop. */
  seats: Record<string, Session>;
}

const initial: HubState = {
  conn: 'connecting',
  booted: false,
  sessions: {},
  messages: {},
  messagesLoaded: {},
  messagesOlder: {},
  messagesFailed: {},
  streaming: {},
  tools: {},
  approvals: {},
  questions: {},
  alerts: {},
  importOffers: {},
  todos: {},
  queues: {},
  sending: {},
  limits: {},
  tasks: {},
  routines: {},
  runs: {},
  memories: {},
  devices: {},
  apps: {},
  checkpoints: {},
  shells: {},
  agents: [],
  models: [],
  commands: [],
  skills: [],
  toolList: [],
  mcp: [],
  toasts: [],
  btws: {},
  usageVersion: 0,
  configVersion: 0,
  friends: {},
  friendNotes: [],
  receivedShares: {},
  sentShares: {},
  sharedProjects: {},
  projects: {},
  chatInvites: [],
  sharedChats: {},
  seats: {},
};

export const useHub = create<HubState>(() => initial);
const set = useHub.setState;
const get = useHub.getState;

function byId<T>(list: T[], key: (t: T) => string): Record<string, T> {
  const out: Record<string, T> = {};
  for (const it of list) out[key(it)] = it;
  return out;
}

function settle<T>(p: Promise<T>, fallback: T): Promise<T> {
  return p.catch(() => fallback);
}

/**
 * A member of the hub (docs/design/ACCOUNTS.md): the owner's pages (friends,
 * shares, MCP servers, tools, remote access, provider accounts) answer 403,
 * so their calls are not made. Known from GET /api/me, or from the sign in
 * before it loads.
 */
export function memberNow(): boolean {
  return (get().me?.role ?? loadConnection()?.account?.role) === 'member';
}

/** The owner's data once `me` is known: an empty answer for a member, without asking the hub. */
function ownerOnlyAfter(me: Promise<MeDto | undefined>) {
  return <T>(call: () => Promise<T>, fallback: T): Promise<T> =>
    me.then((m) => ((m?.role ?? loadConnection()?.account?.role) === 'member' ? fallback : settle(call(), fallback)));
}

// ---------------------------------------------------------------------------
// Boot and refetch
// ---------------------------------------------------------------------------

/** Bumped by stopLive: an answer read for the connection before (another account, another hub) lands nowhere. */
let gen = 0;

/**
 * This connection's config saves and reads. A config answer older than a save or
 * than a later read would undo it on screen, and the next save would send that.
 * open: the saves on their way in start order; a done one stays until those before it are.
 * base: the config without the open ones, for when one fails.
 */
const noSaves = () => ({ open: [] as Array<{ patch: Record<string, unknown>; done: boolean }>, started: 0, base: {} as Record<string, unknown>, reload: false, reads: 0, shown: 0 });
let saves = noSaves();

/**
 * Load the hub's config. Call what it gives back right before the write: undefined
 * means the held config is newer. After a save it is loaded again.
 */
async function loadConfig(c: ReturnType<typeof api>) {
  const mine = saves;
  const { started } = mine;
  const quiet = !mine.open.length;
  const read = ++mine.reads;
  const cfg = await settle(c.config(), undefined);
  return () => {
    if (mine !== saves || read < mine.shown) return undefined;
    if (quiet && started === mine.started) {
      if (cfg) mine.shown = read;
      return cfg;
    }
    if (mine.open.length) mine.reload = true;
    else void reloadConfig();
    return undefined;
  };
}

/**
 * Refetch the hub's state. transcripts also refetches every chat opened in this tab (a resync, a reconnect, a restore).
 * ready: called once who is signed in, the config, the chats and what waits on you are in; the rest loads after it.
 */
export async function loadAll(opts: { transcripts?: boolean; ready?: () => void } = {}) {
  const c = api();
  const g = gen;
  // sessions held before this load: one the socket brought or changed meanwhile stays as the socket left it
  const start = get().sessions;
  // who is signed in first: a member's app skips the owner's calls (a hub from before accounts answers 404: the owner)
  const meP = settle(c.me(), undefined);
  const ownerOnly = ownerOnlyAfter(meP);
  // what the first screen needs; approvals and questions merge with the live events and keep the last list on an error
  const [hub, sessions, configNow, me, agents, models] = await Promise.all([
    settle(c.info(), undefined),
    // top-level sessions only, every page: a day of subagents and workflow agents must not push older chats out of the list
    settle(
      allPages((offset) => c.listSessions({ parentId: 'none', archived: false, limit: SESSION_PAGE, offset })),
      [],
    ),
    loadConfig(c),
    meP,
    settle(c.agents(), []),
    settle(c.models(), []),
    syncApprovals(),
    syncQuestions(),
  ]);
  if (g !== gen) return;
  registerModelNames(models.flatMap((g) => g.models.map((m) => ({ ref: m.ref, name: m.name }))));
  const cfg = configNow();
  set((st) => ({
    hub,
    // the archive and the other lists join below: until then what was held stays
    sessions: { ...st.sessions, ...byId(sessions.filter((s) => st.sessions[s.id] === start[s.id]), (s) => s.id) },
    agents,
    models,
    config: (cfg?.config as HubConfig | undefined) ?? st.config,
    secrets: cfg?.secrets ?? st.secrets,
    configVersion: st.configVersion + 1,
    me,
  }));
  if (opts.transcripts) for (const id of Object.keys(get().messagesLoaded)) void loadMessages(id, true, resyncBase(get().messages[id], get().streaming));
  opts.ready?.();
  const after = get().sessions;
  // the rest, after the first screen: each list as it was (empty at boot) until it lands
  const [limits, tasks, routines, devices, commands, memories, skills, toolList, mcp, archived, delegated, imported, friends, friendNotes, alerts, receivedShares, sentShares, projects, sharedProjects, apps, importOffers, invites, shared] = await Promise.all([
    settle(c.limits(), []),
    settle(c.tasks(), []),
    settle(c.routines(), []),
    settle(c.devices(), []),
    settle(c.commands(), []),
    settle(c.memories({ limit: 500 }), []),
    settle(c.skills(), []),
    ownerOnly(() => c.tools(), []),
    ownerOnly(() => c.mcp(), []),
    settle(
      allPages((offset) => c.listSessions({ parentId: 'none', archived: true, limit: SESSION_PAGE, offset })),
      [],
    ),
    // delegated work has a group of its own (lib/sidebar.ts); other children load with their parent (loadMessages)
    settle(c.listSessions({ tag: 'delegated', archived: false, limit: 200 }), []),
    // imported chats have a place of their own (core session/imported.ts); an export of hundreds would crowd the archive's 200
    settle(c.listSessions({ archived: true, tag: 'imported', limit: 1000 }), []),
    // a hub from before friends answers 404: no friends
    ownerOnly(() => c.friends(), []),
    ownerOnly(() => c.friendInbox(), []),
    settle(c.alerts(), []),
    // a hub from before shares answers 404: none
    ownerOnly(() => c.receivedShares(), []),
    ownerOnly(() => c.sentShares(), []),
    // a hub without folders across devices answers 501: no projects
    settle(c.projects(), []),
    // a hub from before shared projects answers 404: none; they are the owner's (docs/design/ACCOUNTS.md)
    ownerOnly(() => c.sharedProjects(), []),
    // phones pair as apps; revoked ones are gone
    settle(c.apps(), []),
    // a hub from before the pairing offer answers 404: none
    settle(c.importOffers(), []),
    // a hub from before shared chats answers 404: no invites, no chats of someone else's
    settle(c.chatInvites(), []),
    settle(c.sharedChats(), []),
  ]);
  if (g !== gen) return;
  const now = get().sessions;
  // written or deleted by an event since the chats landed: the socket is newer than these lists
  const moved = (id: string) => now[id] !== after[id];
  const active = new Set(sessions.map((s) => s.id));
  set({
    // the pages that tell an empty or missing list from one still loading wait for these lists
    booted: true,
    syncedAt: Date.now(),
    // the chats as the first batch and the socket left them; the children of open transcripts stay (loadChildren), and sessions the socket brought or changed during this load; the hub's answer wins for the rest
    sessions: byId(
      [
        ...Object.values(now).filter((s) => active.has(s.id)),
        ...[...archived, ...delegated, ...imported].filter((s) => !moved(s.id)),
        ...Object.values(now).filter((s) => (s.parentId && get().messagesLoaded[s.parentId]) || !(s.id in start) || moved(s.id)),
      ],
      (s) => s.id,
    ),
    alerts: byId(alerts, (a) => a.id),
    importOffers: byId(importOffers, (o) => o.device),
    // one state per provider, or per account (provider:account)
    limits: byId(limits, limitKey),
    tasks: byId(tasks, (t) => t.id),
    routines: byId(routines, (r) => r.id),
    devices: byId(devices, (d) => d.id),
    apps: byId(
      apps.filter((a) => !a.revoked),
      (a) => a.id,
    ),
    memories: byId(memories, (m) => m.id),
    commands,
    skills,
    toolList,
    mcp,
    friends: byId(friends, (f) => f.id),
    friendNotes,
    receivedShares: byId(receivedShares, (r) => r.id),
    sentShares: byId(sentShares, (r) => r.id),
    projects: byId(projects, (p) => p.id),
    sharedProjects: byId(sharedProjects, (p) => p.id),
    chatInvites: invites,
    sharedChats: byId(shared, (x) => x.chatId),
  });
  // each chat of someone else's shows in the sidebar like a chat of one's own: pull its shaped session view
  for (const x of shared) void settle(c.getSession(x.chatId), undefined).then((s) => s && g === gen && upsertSession(s));
}

/**
 * Where a resync of a loaded transcript starts: the oldest reply that was
 * still streaming (it may have changed since), else the newest message. What
 * is older is final and stays; undefined fetches it all.
 */
export function resyncBase(list: Message[] | undefined, streaming: Record<string, true>): Message | undefined {
  if (!list?.length) return undefined;
  return list.find((m) => streaming[m.id]) ?? list[list.length - 1];
}

/** Sessions per page of the boot load. */
export const SESSION_PAGE = 500;

/** Every page of a session list, up to 40 pages (a hub that ignores offset would repeat the first). */
export async function allPages(page: (offset: number) => Promise<Session[]>, size = SESSION_PAGE): Promise<Session[]> {
  const out: Session[] = [];
  for (let offset = 0; offset < 40 * size; offset += size) {
    const got = await page(offset);
    out.push(...got);
    if (got.length < size) break;
  }
  return out;
}

/** The sessions under one (its subagents, workflow agents, delegated work): the boot load has only top-level ones. */
export async function loadChildren(parentId: string): Promise<void> {
  const g = gen;
  const kids = await settle(
    allPages((offset) => api().listSessions({ parentId, limit: SESSION_PAGE, offset })),
    [],
  );
  if (kids.length && g === gen) set((st) => ({ sessions: { ...st.sessions, ...byId(kids, (s) => s.id) } }));
}

/**
 * A session the boot load did not bring (a subagent's, opened by a link) is
 * fetched once by id. True only once the hub says it has none.
 */
export function useMissingSession(id: string | undefined): boolean {
  const have = useHub((s) => !!id && !!s.sessions[id]);
  const booted = useHub((s) => s.booted);
  const [gone, setGone] = useState<string>();
  useEffect(() => {
    if (!id || have || !booted) return;
    let live = true;
    void settle(api().getSession(id), undefined).then((s) => {
      if (s) upsertSession(s);
      else if (live) setGone(id);
    });
    return () => {
      live = false;
    };
  }, [id, have, booted]);
  return !!id && !have && booted && gone === id;
}

/** The newest load of each transcript. Views that open one at once share it; an older, slower answer never lands over a newer one. */
const loads = new Map<string, { done: Promise<void> }>();
/**
 * Messages the socket started while a transcript load was out. The answer
 * was read before they existed, so it keeps them: a new chat's first reply
 * often starts before its transcript arrives.
 */
const startedDuringLoad = new Map<string, Set<string>>();
/** session.queue events seen per session, so a transcript load never lays an older list over a newer one. */
const queueEvents = new Map<string, number>();

/**
 * Load a transcript. With `from` (a resync, resyncBase) only the messages
 * from it on are fetched and laid over what is held; when `from` is gone at
 * the hub (a rewind or an edit meanwhile) it fetches the whole transcript.
 */
export function loadMessages(sessionId: string, force = false, from?: Message): Promise<void> {
  touchTranscript(sessionId);
  if (!force && get().messagesLoaded[sessionId]) return Promise.resolve();
  // the last full read failed: what is held may be a few kept rows, so read the newest page again, not forward from them
  if (get().messagesFailed[sessionId]) from = undefined;
  const pending = loads.get(sessionId);
  if (pending && !force) return pending.done;
  const load = {} as { done: Promise<void> };
  const started = new Set<string>();
  loads.set(sessionId, load);
  startedDuringLoad.set(sessionId, started);
  // a first load also brings the sessions under it, for its subagent and delegated rows
  if (!from) void loadChildren(sessionId);
  load.done = (async () => {
    const c = api();
    const askedAt = Date.now();
    const queueMark = queueEvents.get(sessionId) ?? 0;
    // a hub from before the queue answers 404: nothing waits
    // a first load reads the newest page; a resync reads forward from what is held; both light (cut blocks load on screen)
    const [fetched, todos, queue] = await Promise.all([settle(c.messages(sessionId, from ? { afterSeq: from.seq - 1, trim: true } : { limit: PAGE, trim: true }), undefined as Message[] | undefined), settle(c.todos(sessionId), [] as Todo[]), settle(c.queue(sessionId), undefined as QueuedMessage[] | undefined)]);
    if (loads.get(sessionId) !== load) return;
    // the message the resync starts at is not where it was: the transcript changed under it
    if (from && fetched && fetched[0]?.id !== from.id) {
      loads.delete(sessionId);
      return loadMessages(sessionId, true);
    }
    // a failed resync keeps what is held
    if (from && !fetched) return;
    // a failed full read keeps what is held too, marked so the view says so and offers Try again
    if (!fetched) return set((s) => ({ messagesLoaded: { ...s.messagesLoaded, [sessionId]: true }, messagesFailed: { ...s.messagesFailed, [sessionId]: true } }));
    const msgs = fetched;
    set((s) => {
      const { [sessionId]: _failed, ...messagesFailed } = s.messagesFailed;
      const got = new Set(msgs.map((m) => m.id));
      const held = from ? (s.messages[sessionId] ?? []).filter((m) => m.seq < from.seq) : [];
      const live = (s.messages[sessionId] ?? []).filter((m) => started.has(m.id) && !got.has(m.id) && !(from && m.seq < from.seq));
      const list = [...held, ...msgs, ...live].sort((a, b) => a.seq - b.seq);
      // what waits: unless a session.queue event came while this load was out (it is newer), and never one already in the transcript
      let queued: Pick<HubState, 'queues' | 'sending'> | undefined;
      if (queue && (queueEvents.get(sessionId) ?? 0) === queueMark) {
        const taken = new Set(list.flatMap(pendingIdsOf));
        const hub = queue.filter((q) => !taken.has(q.id));
        queued = { queues: { ...s.queues, [sessionId]: hub }, sending: { ...s.sending, [sessionId]: afterHubList(s.sending[sessionId], hub, askedAt) ?? [] } };
      }
      return {
        messages: { ...s.messages, [sessionId]: list },
        messagesLoaded: { ...s.messagesLoaded, [sessionId]: true },
        messagesFailed,
        ...(from ? {} : { messagesOlder: { ...s.messagesOlder, [sessionId]: msgs.length >= PAGE } }),
        todos: { ...s.todos, [sessionId]: todos },
        ...queued,
      };
    });
  })().finally(() => {
    if (loads.get(sessionId) === load) loads.delete(sessionId);
    if (startedDuringLoad.get(sessionId) === started) startedDuringLoad.delete(sessionId);
  });
  return load.done;
}

/** Messages a transcript load or an older page reads at once. */
export const PAGE = 200;

/** The page before the first message held, laid in front of it. */
export async function loadOlder(sessionId: string): Promise<void> {
  const first = get().messages[sessionId]?.[0];
  if (!first || !get().messagesOlder[sessionId]) return;
  const older = await api().messages(sessionId, { beforeSeq: first.seq, limit: PAGE, trim: true });
  set((s) => {
    const held = s.messages[sessionId] ?? [];
    if (held[0]?.id !== first.id) return {};
    const ids = new Set(held.map((m) => m.id));
    return { messages: { ...s.messages, [sessionId]: [...older.filter((m) => !ids.has(m.id)), ...held] }, messagesOlder: { ...s.messagesOlder, [sessionId]: older.length >= PAGE } };
  });
}

/** Blocks on their way, by `session message index`: two views showing one message fetch it once and both wait for it. */
const filling = new Map<string, Promise<void>>();
const trimmedOf = (m: Message | undefined) => m?.meta?.trimmed as Array<{ index: number; bytes: number }> | undefined;

/** A trimmed block read back whole: the same type as the cut one, with its text or its file's data. */
export function wholeBlock(cut: ContentBlock | undefined, b: ContentBlock | undefined): b is ContentBlock {
  if (!b || b.type !== cut?.type) return false;
  if (b.type === 'text') return typeof b.text === 'string';
  if (b.type === 'image' || b.type === 'document') return typeof b.data === 'string' && b.data.length > 0;
  return true;
}

/**
 * Blocks over 100 KB come light in a transcript page (core session/trim.ts, meta.trimmed): fetch those of the
 * messages `ids` in full, one at a time, and lay them in, so screenshots and files show as before while no single
 * answer carries them all. The views ask for the messages on screen (useTrimmedInView), not the whole transcript.
 */
export async function fillTrimmed(sessionId: string, ids: string[]): Promise<void> {
  const want = new Set(ids);
  const jobs = (get().messages[sessionId] ?? []).filter((m) => want.has(m.id)).flatMap((m) => (trimmedOf(m) ?? []).map((t) => ({ id: m.id, index: t.index })));
  for (const { id, index } of jobs) {
    const key = `${sessionId} ${id} ${index}`;
    let run = filling.get(key);
    if (!run) {
      // laid in by another fill since the jobs were listed: not fetched again
      if (!trimmedOf(get().messages[sessionId]?.find((x) => x.id === id))?.some((t) => t.index === index)) continue;
      run = fillBlock(sessionId, id, index).finally(() => filling.delete(key));
      filling.set(key, run);
    }
    await run;
  }
}

async function fillBlock(sessionId: string, id: string, index: number): Promise<void> {
  const block = await api()
    .messageBlock(sessionId, id, index)
    .catch(() => undefined);
  // the hub did not answer, or answered without the text or file: keep the mark, so the next time it shows fetches it again and a cut block never passes as whole
  if (!wholeBlock(get().messages[sessionId]?.find((x) => x.id === id)?.content[index], block)) return;
  set((s) => {
    const list = s.messages[sessionId];
    const i = list?.findIndex((x) => x.id === id) ?? -1;
    if (!list || i < 0) return {};
    const cur = list[i];
    const trimmed = (trimmedOf(cur) ?? []).filter((t) => t.index !== index);
    const content = cur.content.map((b, j) => (j === index ? block : b));
    const next = [...list];
    next[i] = { ...cur, content, meta: { ...cur.meta, trimmed: trimmed.length ? trimmed : undefined } };
    return { messages: { ...s.messages, [sessionId]: next } };
  });
}

/**
 * Fill the trimmed blocks of the pieces on screen or near it: each element under `root` with data-ids (the
 * message ids it shows). `mounted` changes as pieces mount, so new ones are watched.
 */
export function useTrimmedInView(sessionId: string, root: RefObject<HTMLElement | null>, mounted: unknown) {
  const cut = useHub((s) => (s.messages[sessionId] ?? []).filter((m) => trimmedOf(m)?.length).map((m) => m.id).join(' '));
  useEffect(() => {
    const el = root.current;
    if (!cut || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        const ids = entries.filter((e) => e.isIntersecting).flatMap((e) => (e.target as HTMLElement).dataset.ids?.split(' ') ?? []);
        if (ids.length) void fillTrimmed(sessionId, ids);
      },
      { root: el, rootMargin: '100% 0px' },
    );
    const want = new Set(cut.split(' '));
    for (const n of el.querySelectorAll<HTMLElement>('[data-ids]')) if (n.dataset.ids!.split(' ').some((id) => want.has(id))) io.observe(n);
    return () => io.disconnect();
  }, [sessionId, root, cut, mounted]);
}

/** Transcripts no view shows that stay loaded, the most recently left ones: going back to them is instant. */
export const KEEP_RECENT = 2;
/** Messages kept of a session whose transcript is not loaded: enough for its live rate and its row's state. */
export const LIVE_TAIL = 8;
/** Views showing each transcript (retainTranscript). */
const retained = new Map<string, number>();
/** Loaded transcripts, least recently used first. */
const recency: string[] = [];
let evictTimer: ReturnType<typeof setTimeout> | undefined;

function touchTranscript(id: string) {
  const i = recency.indexOf(id);
  if (i >= 0) recency.splice(i, 1);
  recency.push(id);
}

/**
 * A view shows this transcript: it loads, and stays while the view is
 * mounted. Returns the release. Transcripts no view shows go, all but the
 * KEEP_RECENT last used, so a tab holds the chats on screen and not every
 * chat it ever opened.
 */
export function retainTranscript(id: string): () => void {
  retained.set(id, (retained.get(id) ?? 0) + 1);
  void loadMessages(id);
  return () => {
    const n = (retained.get(id) ?? 1) - 1;
    if (n > 0) retained.set(id, n);
    else retained.delete(id);
    touchTranscript(id);
    // later, so a view that releases and retains in one commit (a new id, a re-run effect) keeps it
    clearTimeout(evictTimer);
    evictTimer = setTimeout(evictTranscripts, 0);
  };
}

export function evictTranscripts() {
  const s = get();
  const idle = recency.filter((id) => !retained.has(id) && s.messagesLoaded[id]);
  const drop = idle.slice(0, Math.max(0, idle.length - KEEP_RECENT));
  if (!drop.length) return;
  const messages = { ...s.messages };
  const messagesLoaded = { ...s.messagesLoaded };
  let tools = s.tools;
  for (const id of drop) {
    // tool results come back with the transcript; the run's state is enough meanwhile
    for (const m of messages[id] ?? [])
      for (const b of m.content)
        if (b.type === 'tool_use' && tools[b.id]?.result) {
          if (tools === s.tools) tools = { ...s.tools };
          const { result: _r, ...run } = tools[b.id];
          tools[b.id] = run;
        }
    messages[id] = (messages[id] ?? []).slice(-LIVE_TAIL);
    delete messagesLoaded[id];
    loads.delete(id);
    recency.splice(recency.indexOf(id), 1);
  }
  set({ messages, messagesLoaded, tools });
}

/** A session's list as kept: all of a loaded transcript, the live tail of one that is not. */
function kept(s: HubState, sessionId: string, list: Message[]): Message[] {
  return s.messagesLoaded[sessionId] || loads.has(sessionId) || list.length <= LIVE_TAIL ? list : list.slice(-LIVE_TAIL);
}

// ---------------------------------------------------------------------------
// Messages that wait while a session works (store/queue.ts)
// ---------------------------------------------------------------------------

/** What this app attached to a message that waits, so its bubble shows the pictures before the hub has stored them. */
const previews = new Map<string, Attachment[]>();

/** The files this app sent with a waiting message (none for one sent from another device). */
export function pendingPreview(id: string): Attachment[] | undefined {
  return previews.get(id);
}

/** What waits in a session, in the order it will run: the hub's list, then what this app sent that it does not list yet. */
export function useQueue(sessionId: string): QueuedMessage[] {
  const hub = useHub((s) => s.queues[sessionId]);
  const sending = useHub((s) => s.sending[sessionId]);
  return useMemo(() => shownQueue(hub, sending), [hub, sending]);
}

function setSending(sessionId: string, fn: (list: Sending[]) => Sending[]) {
  set((s) => ({ sending: { ...s.sending, [sessionId]: fn(s.sending[sessionId] ?? []) } }));
}

/**
 * Send while the session works (a turn runs, or waits on you): the message
 * shows at once as yours, Queued (or Sending to the running turn), until the
 * hub's turn takes it. On a failure it leaves and the toast says why;
 * returns undefined then.
 */
export async function sendQueued(sessionId: string, input: SendInput & { whenBusy: 'queue' | 'steer' }): Promise<SendResult | undefined> {
  const id = newPendingId();
  const attachments = input.attachments?.map((a) => ({ mediaType: a.mediaType, ...(a.name ? { name: a.name } : {}) }));
  if (input.attachments?.length) previews.set(id, input.attachments);
  setSending(sessionId, (list) => [...list, { id, text: input.text, at: Date.now(), whenBusy: input.whenBusy, ...(attachments?.length ? { attachments } : {}) }]);
  const r = await attempt(() => api().send(sessionId, { ...input, pendingId: id }));
  setSending(sessionId, (list) => {
    if (!list.some((x) => x.id === id)) return list;
    // it waits on the hub: the hub's list takes it over when its event comes
    if (r?.queued && r.pendingId === id) return list.map((x) => (x.id === id ? { ...x, confirmedAt: Date.now() } : x));
    // refused, or the session was free after all and it ran at once
    previews.delete(id);
    return list.filter((x) => x.id !== id);
  });
  return r;
}

export interface BtwCard {
  id: string;
  question: string;
  /** Undefined while the hub answers. */
  answer?: string;
}

let btwSeq = 0;

/** /btw: ask a side question; its card shows at once and gets the answer, or goes with a toast when the hub refuses. */
export async function askBtw(sessionId: string, question: string): Promise<void> {
  const id = `btw${++btwSeq}`;
  const patch = (f: (list: BtwCard[]) => BtwCard[]) => set((s) => ({ btws: { ...s.btws, [sessionId]: f(s.btws[sessionId] ?? []) } }));
  patch((l) => [...l, { id, question }]);
  const r = await attempt(() => api().btw(sessionId, question));
  patch((l) => (r ? l.map((c) => (c.id === id ? { ...c, answer: r.answer || '(no answer)' } : c)) : l.filter((c) => c.id !== id)));
}

export function dismissBtw(sessionId: string, id: string): void {
  set((s) => ({ btws: { ...s.btws, [sessionId]: (s.btws[sessionId] ?? []).filter((c) => c.id !== id) } }));
}

/** Send a message Stop held: it shows Queued at once, and the hub's next list confirms it. */
export async function sendHeld(sessionId: string, id: string): Promise<void> {
  const held = (list: QueuedMessage[] | undefined, value: boolean) => list?.map((q) => (q.id === id ? { ...q, held: value || undefined } : q)) ?? [];
  set((s) => ({ queues: { ...s.queues, [sessionId]: held(s.queues[sessionId], false) } }));
  if (!(await attempt(() => api().sendQueued(sessionId, id)))) set((s) => ({ queues: { ...s.queues, [sessionId]: held(s.queues[sessionId], true) } }));
}

/**
 * Take a waiting message off before it runs. It leaves at once; if the hub refuses, it comes back and the toast says why.
 * Says what happened: removed, started (its turn took it, or it is gone), or failed.
 */
export async function removeQueued(sessionId: string, id: string): Promise<'removed' | 'started' | 'failed'> {
  const before = get();
  const mark = queueEvents.get(sessionId) ?? 0;
  const hub = before.queues[sessionId];
  const mine = before.sending[sessionId]?.find((x) => x.id === id);
  set((s) => ({ queues: { ...s.queues, [sessionId]: withoutIds(s.queues[sessionId], [id]) ?? [] }, sending: { ...s.sending, [sessionId]: withoutIds(s.sending[sessionId], [id]) ?? [] } }));
  try {
    await api().unqueue(sessionId, id);
    previews.delete(id);
    return 'removed';
  } catch (e) {
    const status = e instanceof ApiError ? e.status : 0;
    // its turn started (it is in the transcript now), or it is gone already
    if (status === 409 || status === 404) return 'started';
    set((s) => ({
      // the list as it was, unless the hub sent a newer one meanwhile
      queues: (queueEvents.get(sessionId) ?? 0) === mark && hub ? { ...s.queues, [sessionId]: hub } : s.queues,
      sending: mine ? { ...s.sending, [sessionId]: [...(s.sending[sessionId] ?? []), mine] } : s.sending,
    }));
    toast({ title: e instanceof Error ? e.message : String(e), level: 'error' });
    return 'failed';
  }
}

export async function loadCheckpoints(sessionId: string) {
  const list = await settle(api().checkpoints(sessionId), []);
  set((s) => ({ checkpoints: { ...s.checkpoints, [sessionId]: list } }));
}

/** The hub's shells of the session; a hub without the route leaves them unset, so the transcript decides. */
export async function loadShells(sessionId: string) {
  const list = await settle<ShellInfo[] | undefined>(api().shells(sessionId), undefined);
  if (list) set((s) => ({ shells: { ...s.shells, [sessionId]: list } }));
}

export async function loadRuns(routineId: string) {
  const list = await settle(api().routineRuns(routineId), []);
  set((s) => ({ runs: { ...s.runs, [routineId]: list } }));
}

let disconnect: (() => void) | null = null;
/** Pages that show the Map, and the socket's switch for its deltas. */
let mapViews = 0;
let setMapLive: ((on: boolean) => void) | null = null;

/** The Map is open: ask the hub for map.delta events until the returned function is called. */
export function watchMap(): () => void {
  if (mapViews++ === 0) setMapLive?.(true);
  return () => {
    if (--mapViews === 0) setMapLive?.(false);
  };
}

/** Statuses in which a session's calls and approvals may still be open. */
const LIVE_STATUSES = new Set<string>(['running', 'waiting_approval', 'waiting_input']);

/** A session that is not running any more: a call shown as running missed its result (the hub restarted, an event was lost). */
function settleTools(sessionId: string) {
  const s = get();
  let tools: HubState['tools'] | undefined;
  for (const m of s.messages[sessionId] ?? [])
    for (const b of m.content)
      if (b.type === 'tool_use' && s.tools[b.id]?.status === 'running') {
        tools ??= { ...s.tools };
        delete tools[b.id];
      }
  if (tools) set({ tools });
}

/** The live connection moved to another address of the hub: the next open refetches what it missed. */
let lostLive = false;

/**
 * Start the live connection. Resolves once it opened, failed the first time or `wait` ms passed: events from then on
 * arrive. A socket that opens only after that refetches the approvals and questions asked before it listened.
 */
export function startLive(wait = 3000): Promise<void> {
  disconnect?.();
  let opened = false;
  let missed = false;
  let first: () => void = () => {};
  const settled = new Promise<void>((resolve) => (first = () => {
    if (!opened) missed = true;
    resolve();
  }));
  const timer = setTimeout(() => first(), wait);
  const live = api().connect(applyEvent, {
    onStatus: (conn) => {
      if (conn === 'open' && !opened) {
        opened = true;
        if (missed) {
          void syncApprovals();
          void syncQuestions();
        }
      }
      if (conn !== 'connecting') first();
      const was = get().conn;
      // the hub's log files hear when the live connection comes and goes (lib/clientLog.ts)
      // info: a phone's app drops its socket each time it goes to the background, which is no fault
      if (conn !== was) clientLog('info', conn === 'open' ? (was === 'closed' ? 'reconnect' : 'connect') : conn === 'closed' ? 'disconnect' : 'reconnecting', { was });
      // the data was live up to now; from here it is the last known state
      set(was === 'open' && conn !== 'open' ? { conn, syncedAt: Date.now() } : { conn });
      // a socket at another address of the hub replays nothing (the same address replays or resyncs): refetch what was missed
      if (conn === 'open' && lostLive) {
        lostLive = false;
        void loadAll({ transcripts: true }).then(() => {
          for (const s of Object.values(get().sessions)) if (!LIVE_STATUSES.has(s.status)) settleTools(s.id);
        });
      }
      if (conn === 'open') void loadRemote();
      // a hub restart ends every shell and sends no event for it: ask again
      if (conn === 'open') for (const id of Object.keys(get().shells)) void loadShells(id);
      // the hub's address stopped answering: try its other addresses, or say to pair again
      if (conn === 'closed') void recoverAddress({ reconnect: moveTo, lost: addressLost });
    },
    onResync: () => void loadAll({ transcripts: true }),
    // the socket met another key at the hub's address and sent nothing: the app shows why
    onIdentityError: reportHubError,
    WebSocketImpl: webSocketImpl(),
    active: appInUse(),
    map: mapViews > 0,
  });
  setMapLive = (on) => live.setMap(on);
  // the hub holds notifications while Conclave is in use somewhere
  const stopPresence = watchPresence((active) => live.setActive(active));
  syncDeviceNotify();
  // desktop app: the Dock bounces / the taskbar flashes while an approval or a question waits
  const stopAttention = watchAttention(useHub);
  disconnect = () => {
    clearTimeout(timer);
    first();
    stopPresence();
    stopAttention();
    live();
  };
  return settled;
}

/** Remote access status and the hub's addresses, so this app can fall back when one stops answering. */
async function loadRemote() {
  // remote access is the owner's; a member's app keeps the addresses it signed in with
  if (memberNow()) return;
  try {
    const remote = await api().remote();
    set({ remote });
    rememberAddresses(remote);
  } catch {
    /* an older hub without remote access */
  }
}

function moveTo(conn: Connection) {
  lostLive = true;
  void connectClient(conn).then(() => startLive());
}

function addressLost(host: string) {
  // the desktop app checks the hub's other addresses each time it starts
  const desktop = isDesktopApp();
  toast({
    id: 'remote-lost',
    title: `The hub stopped answering at ${host}.`,
    body: desktop
      ? 'Quit Conclave from the tray and open it again. On start it tries the hub\'s other addresses.'
      : 'A quick tunnel gets a new address when the hub restarts. Pair again with a new code from the hub, or connect on the same network.',
    level: 'error',
    sticky: true,
    action: desktop ? undefined : { label: 'Connect again', run: () => location.assign('/?connect=1') },
  });
}

export function stopLive() {
  gen++;
  saves = noSaves();
  disconnect?.();
  disconnect = null;
  loads.clear();
  queueEvents.clear();
  previews.clear();
  useHub.setState(initial, true);
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

let toastSeq = 0;

/**
 * Show a toast. One line: title (and body) plus at most one action. The
 * Toaster dismisses it after 5s (hover pauses); pass sticky for things that
 * need the owner. level "error" renders with a leading "Failed." in fault.
 */
export function toast(t: Partial<Toast> & { title: string }) {
  const item: Toast = { body: '', level: 'info', createdAt: Date.now(), ...t, id: t.id ?? `t${++toastSeq}` };
  if (get().toasts.some((x) => x.id === item.id)) return item.id;
  // the page shows it already (useOnPage)
  const about = askOf(item);
  if (about && onPage.has(about)) return item.id;
  set((s) => ({ toasts: [...s.toasts.slice(-2), item] }));
  return item.id;
}

export function dismissToast(id: string) {
  set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

/** Drop the toasts `quiet` picks now and as they arrive, before they are drawn. */
function useDropToasts(quiet: ((t: Toast) => boolean) | undefined) {
  useEffect(() => {
    if (!quiet) return;
    const drop = (list: Toast[]) => {
      for (const t of list) if (quiet(t)) dismissToast(t.id);
    };
    drop(get().toasts);
    return useHub.subscribe((s, prev) => {
      if (s.toasts !== prev.toasts) drop(s.toasts);
    });
  }, [quiet]);
}

/**
 * The hub also sends each notice of a session as a toast ("Stopped", an error,
 * "Second opinion added", "Approval needed"). A chat or session on screen
 * already says it in its transcript, and shows its approval card and its
 * question in place, so its own toasts go before they are drawn.
 */
export function useQuietToasts(sessionId: string | undefined) {
  useDropToasts(useMemo(() => (sessionId ? (t: Toast) => t.sessionId === sessionId : undefined), [sessionId]));
}

const isAsk = (t: Toast) => !!t.approvalId || !!t.questionId;

/**
 * Screens that list what waits on you (the Inbox, Home) show a new approval
 * or question themselves: a toast about it would only cover the card it
 * announces.
 */
export function useQuietAskToasts() {
  useDropToasts(isAsk);
}

const isAlert = (t: Toast) => !!t.alertId;

/** The Inbox lists file conflicts and stuck turns too: their toasts would cover the rows. */
export function useQuietAlertToasts() {
  useDropToasts(isAlert);
}

/** The approval, question or alert a toast is about. */
const askOf = (t: Pick<Toast, 'approvalId' | 'questionId' | 'alertId'>) => t.approvalId ?? t.questionId ?? t.alertId;
/** Approvals, questions and alerts the open page shows as a row or a card, with how many show each. */
const onPage = new Map<string, number>();

/**
 * A row or card that shows an approval, a question or an alert, with its
 * answers. The hub's toast about it would say it again and could cover it,
 * so that toast goes while the row is on the page: one already up leaves,
 * and one that arrives is not drawn.
 */
export function useOnPage(id: string | undefined) {
  useEffect(() => (id ? showOnPage(id) : undefined), [id]);
}

/** The page shows this item now (useOnPage). Returns the call for when it no longer does. */
export function showOnPage(id: string): () => void {
  onPage.set(id, (onPage.get(id) ?? 0) + 1);
  for (const t of get().toasts) if (askOf(t) === id) dismissToast(t.id);
  return () => {
    const n = (onPage.get(id) ?? 1) - 1;
    if (n > 0) onPage.set(id, n);
    else onPage.delete(id);
  };
}

/** Run an API call, toast on failure ("Failed. <reason>"). */
export async function attempt<T>(fn: () => Promise<T>, okTitle?: string): Promise<T | undefined> {
  try {
    const r = await fn();
    if (okTitle) toast({ title: okTitle, level: 'success' });
    return r;
  } catch (e) {
    toast({ title: e instanceof Error ? e.message : String(e), level: 'error' });
    return undefined;
  }
}

/** True when this app holds the owner token: only the owner's GET /api/config carries server.token. */
export function useIsOwner(): boolean {
  return useHub((s) => typeof (s.config?.server as { token?: unknown } | undefined)?.token === 'string');
}

/** Merge a patch into the hub config: saves it and updates the store at once. */
export async function updateConfig(patch: Record<string, unknown>) {
  const mine = saves;
  const held = (get().config ?? {}) as Record<string, unknown>;
  if (!mine.open.length) mine.base = held;
  const save = { patch, done: false };
  mine.open.push(save);
  mine.started++;
  set({ config: mergeDeep(structuredClone(held), patch) as HubConfig });
  try {
    await api().updateConfig(patch);
    save.done = true;
  } catch (e) {
    // only this change goes: the others are saved, or still on their way
    mine.open.splice(mine.open.indexOf(save), 1);
    if (mine === saves) set({ config: mine.open.reduce((c, s) => mergeDeep(c, structuredClone(s.patch)), structuredClone(mine.base)) as HubConfig });
    mine.reload = true;
    throw e;
  } finally {
    while (mine.open[0]?.done) mine.base = mergeDeep(structuredClone(mine.base), mine.open.shift()!.patch);
    if (!mine.open.length && mine.reload && mine === saves) {
      mine.reload = false;
      void reloadConfig();
    }
  }
}

function mergeDeep(target: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  for (const [k, v] of Object.entries(patch)) {
    const cur = target[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur)) mergeDeep(cur as Record<string, unknown>, v as Record<string, unknown>);
    else target[k] = v;
  }
  return target;
}

/** Refetch model groups (after a key is saved or a provider changes). */
export async function reloadModels() {
  const models = await settle(api().models(), get().models);
  registerModelNames(models.flatMap((g) => g.models.map((m) => ({ ref: m.ref, name: m.name }))));
  set({ models });
}

/** Refetch devices (after pairing or renaming). */
export async function reloadDevices() {
  const list = await settle(api().devices(), []);
  set({ devices: byId(list, (d) => d.id) });
}

/** Reload the hub config (after setSecret or a settings change elsewhere). */
export async function reloadConfig() {
  const cfg = (await loadConfig(api()))();
  if (cfg) set({ config: cfg.config as HubConfig, secrets: cfg.secrets, configVersion: get().configVersion + 1 });
}

// ---------------------------------------------------------------------------
// Local upserts (after REST calls) so the UI does not wait for the event
// ---------------------------------------------------------------------------

export function upsertSession(s: Session) {
  set((st) => ({ sessions: { ...st.sessions, [s.id]: s } }));
}

/** The hub rewound `s` to `seq` (Edit, Retry, Rewind, Restore): it dropped every message after it, so the held transcript drops them too. */
export function rewoundTo(s: Session, seq: number) {
  // the rewind stopped the turn: no call of it runs on, the dropped ones included
  settleTools(s.id);
  set((st) => {
    const list = st.messages[s.id] ?? [];
    const gone = list.filter((m) => m.seq > seq).map((m) => m.id);
    return { sessions: { ...st.sessions, [s.id]: s }, messages: { ...st.messages, [s.id]: list.filter((m) => m.seq <= seq) }, streaming: stopStreaming(st.streaming, gone) };
  });
}

/** Your seat in a shared chat (SHARED-WITH-MEMBERS.md 6): kept by the chat's id, out of the session list. */
export function upsertSeat(chatId: string, s: Session) {
  set((st) => ({ seats: { ...st.seats, [chatId]: s } }));
}

/** Refetch the shared-chat lists (after an invite, accept, leave or removal elsewhere). */
export async function reloadSharedChats() {
  const [invites, shared] = await Promise.all([settle(api().chatInvites(), []), settle(api().sharedChats(), [])]);
  set({ chatInvites: invites, sharedChats: byId(shared, (x) => x.chatId) });
  for (const x of shared) void settle(api().getSession(x.chatId), undefined).then((s) => s && upsertSession(s));
}

/** Accept an invite: join, then the chat shows in the sidebar (SHARED-WITH-MEMBERS.md 6). */
export async function acceptChatInvite(chatId: string) {
  await api().acceptChatInvite(chatId);
  await reloadSharedChats();
}

/** Decline an invite: the card goes, nothing joins. */
export async function declineChatInvite(chatId: string) {
  await api().declineChatInvite(chatId);
  set((st) => ({ chatInvites: st.chatInvites.filter((x) => x.chatId !== chatId) }));
}

export function upsertTask(t: Task) {
  set((st) => ({ tasks: { ...st.tasks, [t.id]: t } }));
}
export function upsertRoutine(r: Routine) {
  set((st) => ({ routines: { ...st.routines, [r.id]: r } }));
}
export function upsertMemory(m: MemoryEntry) {
  set((st) => ({ memories: { ...st.memories, [m.id]: m } }));
}
/** A friend as the hub returned it: a removed one leaves the list. */
export function upsertFriend(f: FriendDto) {
  set((st) => {
    const friends = { ...st.friends };
    if (f.status === 'removed') delete friends[f.id];
    else friends[f.id] = f;
    return { friends };
  });
}
/** A note from a friend, new or changed (a large one that finished arriving). */
export function upsertFriendNote(n: InboxItemDto) {
  set((st) => {
    const at = st.friendNotes.findIndex((x) => x.id === n.id && x.friendId === n.friendId);
    if (at < 0) return { friendNotes: [n, ...st.friendNotes].sort((a, b) => b.receivedAt - a.receivedAt) };
    const friendNotes = [...st.friendNotes];
    friendNotes[at] = n;
    return { friendNotes };
  });
}
/** A share from a friend, new or changed (accepted, unsent, a new revision). */
export function upsertReceivedShare(r: ReceivedShareDto) {
  set((st) => ({ receivedShares: { ...st.receivedShares, [r.id]: r } }));
}
/** A share this hub sent, new or changed. */
export function upsertSentShare(r: SentShareDto) {
  set((st) => ({ sentShares: { ...st.sentShares, [r.id]: r } }));
}
/** A shared project, new or changed; with gone, its copy left this hub. */
export function upsertSharedProject(p: SharedProjectDto, gone = false) {
  set((st) => {
    const sharedProjects = { ...st.sharedProjects };
    if (gone) delete sharedProjects[p.id];
    else sharedProjects[p.id] = p;
    return { sharedProjects };
  });
}
/** Approvals decided from a card on screen: the card removes them after showing the result. */
export const heldApprovals = new Set<string>();
/** Ids resolved while a syncApprovals fetch is on its way, one set per fetch. */
const syncing = new Set<Set<string>>();

/** Refetch the open approvals: the hub's list wins, a card it no longer holds goes. */
export async function syncApprovals(): Promise<void> {
  const g = gen;
  const before = new Set(Object.keys(get().approvals));
  const gone = new Set<string>();
  syncing.add(gone);
  const list = await settle(api().approvals(), undefined).finally(() => syncing.delete(gone));
  if (!list || g !== gen) return;
  const now = get().approvals;
  // one asked while the list was on its way stays, one answered meanwhile stays gone, and a card showing its decision stays
  const keep = Object.values(now).filter((a) => !before.has(a.id) || heldApprovals.has(a.id));
  set({ approvals: byId([...list.filter((a) => !gone.has(a.id) && !heldApprovals.has(a.id)), ...keep], (a) => a.id) });
}

/**
 * Answer an approval. True when the hub took the answer. One the hub no longer
 * holds (it expired, or its turn ended or was stopped) leaves the screen with a
 * quiet note, and the open ones are refetched.
 */
export async function answerApproval(id: string, r: ApprovalResponse): Promise<boolean> {
  try {
    await api().resolveApproval(id, r);
    return true;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 409 || /not pending/i.test(e.message))) {
      heldApprovals.delete(id);
      removeKey('approvals', id);
      toast({ title: 'This request expired', level: 'info' });
      void syncApprovals();
      return false;
    }
    toast({ title: e instanceof Error ? e.message : String(e), level: 'error' });
    return false;
  }
}

/** Ids answered while a syncQuestions fetch is on its way, one set per fetch. */
const syncingQuestions = new Set<Set<string>>();

/** Refetch the open questions: the hub's list wins, a card it no longer holds goes. */
export async function syncQuestions(): Promise<void> {
  const g = gen;
  const before = new Set(Object.keys(get().questions));
  const gone = new Set<string>();
  syncingQuestions.add(gone);
  const list = await settle(api().questions(), undefined).finally(() => syncingQuestions.delete(gone));
  if (!list || g !== gen) return;
  // one asked while the list was on its way stays, one answered meanwhile stays gone
  const keep = Object.values(get().questions).filter((q) => !before.has(q.id));
  set({ questions: byId([...list.filter((q) => !gone.has(q.id)), ...keep], (q) => q.id) });
}

/**
 * Answer a question. True when the hub took the answer. One the hub no longer
 * holds (its turn was stopped or interrupted, or the hub restarted) leaves the
 * screen with a quiet note, and the open ones are refetched.
 */
export async function answerQuestion(id: string, answers: Record<string, string>): Promise<boolean> {
  try {
    await api().answerQuestion(id, answers);
    removeKey('questions', id);
    return true;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 409 || /not pending/i.test(e.message))) {
      removeKey('questions', id);
      toast({ title: 'This request expired', level: 'info' });
      void syncQuestions();
      return false;
    }
    toast({ title: e instanceof Error ? e.message : String(e), level: 'error' });
    return false;
  }
}

export function removeKey<K extends 'sessions' | 'tasks' | 'routines' | 'memories' | 'devices' | 'apps' | 'approvals' | 'questions' | 'alerts'>(k: K, id: string) {
  if (k === 'sessions') {
    void dropDraft(id);
    clearComments(id);
  }
  set((st) => {
    const next = { ...(st[k] as Record<string, unknown>) };
    delete next[id];
    return { [k]: next } as Partial<HubState>;
  });
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/** Where a message is in the list, -1 if not: a streamed chunk is nearly always for the last one, so look there first. */
function indexOfMessage(list: Message[], id: string): number {
  return list[list.length - 1]?.id === id ? list.length - 1 : list.findIndex((x) => x.id === id);
}

function upsertMessage(list: Message[] | undefined, m: Message, at?: number): Message[] {
  const arr = list ? [...list] : [];
  const i = at ?? indexOfMessage(arr, m.id);
  if (i >= 0) arr[i] = m;
  else {
    arr.push(m);
    arr.sort((a, b) => a.seq - b.seq);
  }
  return arr;
}

function applyDelta(m: Message, index: number, kind: 'text' | 'thinking', text: string): Message {
  const content: ContentBlock[] = [...m.content];
  const b = content[index];
  if (kind === 'text') {
    content[index] = b && b.type === 'text' ? { ...b, text: b.text + text } : { type: 'text', text };
  } else {
    content[index] = b && b.type === 'thinking' ? { ...b, thinking: b.thinking + text } : { type: 'thinking', thinking: text };
  }
  for (let i = 0; i < content.length; i++) if (!content[i]) content[i] = { type: 'text', text: '' };
  return { ...m, content };
}

/** `streaming` without these ids: the same object when none of them streams, so its readers skip the update. */
function stopStreaming(streaming: Record<string, true>, ids: Iterable<string>): Record<string, true> {
  let out = streaming;
  for (const id of ids) {
    if (!out[id]) continue;
    if (out === streaming) out = { ...streaming };
    delete out[id];
  }
  return out;
}

/** Feature modules that follow events the store does not keep (import.batch, workflow.*). */
const eventListeners = new Set<(e: EngineEventEnvelope) => void>();

/** When each session last streamed text or ran a tool (hub time). `session.updatedAt` moves on neither, so a busy task would look quiet. */
const lastActive = new Map<string, number>();
export const lastActiveAt = (sessionId: string): number | undefined => lastActive.get(sessionId);

/** Listen to every hub event. Returns the unsubscribe function. */
export function onHubEvent(fn: (e: EngineEventEnvelope) => void): () => void {
  eventListeners.add(fn);
  return () => void eventListeners.delete(fn);
}

export function applyEvent(e: EngineEventEnvelope) {
  for (const fn of eventListeners) {
    try {
      fn(e);
    } catch {
      /* a listener's failure never stops the store */
    }
  }
  const s = get();
  if (e.type === 'message.delta' || e.type === 'tool.started' || e.type === 'tool.progress' || e.type === 'tool.completed') lastActive.set(e.sessionId, e.ts);
  switch (e.type) {
    case 'session.created':
    case 'session.updated': {
      // a seat is not a chat of its own (GET /api/sessions hides it too): keep it apart, for its running status
      const seatOf = (e.session.meta?.seat as { chatId?: string } | undefined)?.chatId;
      if (seatOf) {
        set({ seats: { ...s.seats, [seatOf]: e.session } });
        break;
      }
      const streaming = e.session.status === 'running' ? s.streaming : stopStreaming(s.streaming, (s.messages[e.session.id] ?? []).map((m) => m.id));
      set({ sessions: { ...s.sessions, [e.session.id]: e.session }, streaming });
      // the turn ended: no call of it still runs, and an approval the hub dropped meanwhile must not stay as "waiting"
      if (!LIVE_STATUSES.has(e.session.status)) {
        settleTools(e.session.id);
        if (Object.values(s.approvals).some((a) => a.sessionId === e.session.id && !heldApprovals.has(a.id))) void syncApprovals();
        if (Object.values(s.questions).some((q) => q.sessionId === e.session.id)) void syncQuestions();
      }
      break;
    }
    case 'session.deleted': {
      lastActive.delete(e.sessionId);
      removeKey('sessions', e.sessionId);
      // its transcript goes too, or every resync would fetch it again from a hub that no longer has it
      const { [e.sessionId]: _m, ...messages } = get().messages;
      const { [e.sessionId]: _l, ...messagesLoaded } = get().messagesLoaded;
      const { [e.sessionId]: _t, ...todos } = get().todos;
      const { [e.sessionId]: _q, ...queues } = get().queues;
      const { [e.sessionId]: _w, ...sending } = get().sending;
      set({ messages, messagesLoaded, todos, queues, sending });
      break;
    }
    case 'message.created':
    case 'message.updated': {
      const m = e.message;
      if (e.type === 'message.created') startedDuringLoad.get(m.sessionId)?.add(m.id);
      const streaming = e.type === 'message.updated' && m.stopReason ? stopStreaming(s.streaming, [m.id]) : s.streaming;
      // your message took a waiting one's place: the pending bubble goes in the same update, so both never show
      const took = pendingIdsOf(m);
      const queued: Partial<HubState> = {};
      if (took.length) {
        const hub = withoutIds(s.queues[m.sessionId], took);
        const mine = withoutIds(s.sending[m.sessionId], took);
        if (hub !== s.queues[m.sessionId]) queued.queues = { ...s.queues, [m.sessionId]: hub ?? [] };
        if (mine !== s.sending[m.sessionId]) queued.sending = { ...s.sending, [m.sessionId]: mine ?? [] };
        for (const id of took) previews.delete(id);
      }
      set({ messages: { ...s.messages, [m.sessionId]: kept(s, m.sessionId, upsertMessage(s.messages[m.sessionId], m)) }, streaming, ...queued });
      break;
    }
    case 'message.deleted': {
      // an empty reply, or a refused one the refusal fallback dropped before the next model answered
      const list = s.messages[e.sessionId];
      if (!list?.some((x) => x.id === e.messageId)) break;
      set({ messages: { ...s.messages, [e.sessionId]: list.filter((x) => x.id !== e.messageId) }, streaming: stopStreaming(s.streaming, [e.messageId]) });
      break;
    }
    case 'session.queue': {
      queueEvents.set(e.sessionId, (queueEvents.get(e.sessionId) ?? 0) + 1);
      const sending = afterHubList(s.sending[e.sessionId], e.queue);
      set({ queues: { ...s.queues, [e.sessionId]: e.queue }, ...(sending !== s.sending[e.sessionId] ? { sending: { ...s.sending, [e.sessionId]: sending ?? [] } } : {}) });
      break;
    }
    case 'message.delta': {
      const list = s.messages[e.sessionId] ?? [];
      const at = indexOfMessage(list, e.messageId);
      const found = at >= 0 ? list[at] : undefined;
      // the same object while it already streams, so a chunk does not redraw every reply that reads it
      const streaming = s.streaming[e.messageId] ? s.streaming : { ...s.streaming, [e.messageId]: true as const };
      // a tool call's input streams as partial JSON: its block shows once tool.started brings the whole input
      if (e.kind === 'tool_input' && found) {
        if (streaming !== s.streaming) set({ streaming });
        break;
      }
      const m: Message = found ?? {
        id: e.messageId,
        sessionId: e.sessionId,
        seq: (list[list.length - 1]?.seq ?? 0) + 1,
        role: 'assistant',
        kind: 'normal',
        content: [],
        createdAt: e.ts,
        model: s.sessions[e.sessionId]?.model,
        agent: s.sessions[e.sessionId]?.agent,
      };
      if (!found) startedDuringLoad.get(e.sessionId)?.add(e.messageId);
      const next = e.kind === 'tool_input' ? m : applyDelta(m, e.index, e.kind, e.text);
      set({ messages: { ...s.messages, [e.sessionId]: kept(s, e.sessionId, upsertMessage(list, next, at)) }, streaming });
      break;
    }
    case 'tool.started': {
      const list = s.messages[e.sessionId] ?? [];
      const m = list.find((x) => x.id === e.messageId);
      let messages = s.messages;
      if (m && !m.content.some((b) => b.type === 'tool_use' && b.id === e.toolUseId)) {
        const block: ToolUseBlock = { type: 'tool_use', id: e.toolUseId, name: e.name, input: e.input };
        messages = { ...s.messages, [e.sessionId]: upsertMessage(list, { ...m, content: [...m.content, block] }) };
      }
      set({ messages, tools: { ...s.tools, [e.toolUseId]: { status: 'running', name: e.name, startedAt: e.ts, progress: '' } } });
      break;
    }
    case 'tool.progress': {
      const t = s.tools[e.toolUseId];
      if (!t) break;
      const progress = (t.progress + e.text).slice(-20_000);
      // a whole snapshot each time: a newer revision replaces, an older one (out of order) is dropped
      const transfer = e.transfer && !(t.transfer && t.transfer.revision > e.transfer.revision) ? e.transfer : t.transfer;
      set({ tools: { ...s.tools, [e.toolUseId]: { ...t, progress, ...(transfer ? { transfer } : {}) } } });
      break;
    }
    case 'tool.completed': {
      const t = s.tools[e.toolUseId] ?? { name: '', startedAt: e.ts, progress: '' };
      // the result shows from here on; the live output (up to 20,000 characters a run) would only pile up
      // a session no view shows keeps the state only: its transcript brings the result (a screenshot is 300 KB)
      const shown = s.messagesLoaded[e.sessionId] || loads.has(e.sessionId);
      set({ tools: { ...s.tools, [e.toolUseId]: { ...t, status: e.result.isError ? 'error' : 'ok', ...(shown ? { result: e.result } : {}), finishedAt: e.ts, progress: '' } } });
      break;
    }
    case 'approval.requested':
      set({ approvals: { ...s.approvals, [e.approval.id]: e.approval } });
      break;
    case 'approval.resolved':
      for (const gone of syncing) gone.add(e.id);
      // A card that made this decision shows "Allowed once, 14:09" for a moment and removes it itself.
      if (!heldApprovals.has(e.id)) removeKey('approvals', e.id);
      break;
    case 'question.asked':
      set({ questions: { ...s.questions, [e.question.id]: e.question } });
      break;
    case 'question.answered':
      for (const gone of syncingQuestions) gone.add(e.id);
      removeKey('questions', e.id);
      break;
    case 'alert.raised':
      set({ alerts: { ...s.alerts, [e.alert.id]: e.alert } });
      break;
    case 'alert.cleared':
      removeKey('alerts', e.id);
      break;
    case 'todo.updated':
      set({ todos: { ...s.todos, [e.sessionId]: e.todos } });
      break;
    case 'usage.recorded':
      set({ usageVersion: s.usageVersion + 1 });
      break;
    case 'limit.updated':
      set({ limits: { ...s.limits, [limitKey(e.limit)]: e.limit } });
      break;
    case 'notice': {
      // a failed turn sends two notices, the transcript line ("Error: ...") and the alert ("Session error"): one toast, the later
      const errorId = e.notice.level === 'error' && e.notice.sessionId ? `error:${e.notice.sessionId}` : undefined;
      if (errorId) dismissToast(errorId);
      // a watch's notice has photos to look at: it stays longer (features/watches)
      toast({ ...e.notice, id: errorId ?? e.notice.id, ...(e.notice.watch ? { ttl: 15_000 } : {}) });
      deviceNotice(e.notice);
      break;
    }
    case 'task.updated':
      upsertTask(e.task);
      break;
    case 'task.deleted':
      removeKey('tasks', e.taskId);
      break;
    case 'routine.updated':
      upsertRoutine(e.routine);
      break;
    case 'routine.deleted':
      removeKey('routines', e.routineId);
      break;
    case 'routine.run': {
      const runs = [...(s.runs[e.run.routineId] ?? [])];
      const i = runs.findIndex((r) => r.id === e.run.id);
      if (i >= 0) runs[i] = e.run;
      else runs.unshift(e.run);
      set({ runs: { ...s.runs, [e.run.routineId]: runs } });
      break;
    }
    case 'memory.updated':
      upsertMemory(e.entry);
      break;
    case 'memory.deleted':
      removeKey('memories', e.id);
      break;
    case 'device.updated':
      // the hub device's name is the hub's name in every header ("Hub madx online")
      set({ devices: { ...s.devices, [e.device.id]: e.device }, ...(e.device.id === 'local' && s.hub ? { hub: { ...s.hub, name: e.device.name } } : {}) });
      break;
    case 'device.deleted':
      removeKey('devices', e.deviceId);
      break;
    case 'app.updated':
      // a phone paired, connected, went away or was revoked
      if (e.app.revoked) removeKey('apps', e.app.id);
      else set({ apps: { ...s.apps, [e.app.id]: e.app } });
      break;
    case 'checkpoint.created':
      set({ checkpoints: { ...s.checkpoints, [e.sessionId]: [...(s.checkpoints[e.sessionId] ?? []), e.checkpoint] } });
      break;
    case 'shells.updated':
      set({ shells: { ...s.shells, [e.sessionId]: e.shells } });
      break;
    case 'remote.updated':
      set({ remote: e.remote });
      rememberAddresses(e.remote);
      // a quick tunnel got a new address: follow it when this app uses the old one
      followMove(e.remote, {
        notify: (next, open) => toast({ id: 'remote-moved', title: `The hub has a new address, ${next}.`, body: 'This one stops in a few seconds.', sticky: true, action: { label: 'Open it', run: open } }),
        reconnect: moveTo,
      });
      break;
    case 'subscriptions.updated':
      // events leave out `local` (it belongs to one request): keep what this client was told
      set({ subscriptions: { ...e.status, local: s.subscriptions?.local } });
      // signing in or removing an account changes the models
      if (JSON.stringify(e.status.models) !== JSON.stringify(s.subscriptions?.models)) void reloadModels();
      break;
    case 'accounts.updated':
      set({ accounts: e.status });
      break;
    case 'friend.updated':
      upsertFriend(e.friend);
      break;
    case 'friend.message':
      upsertFriendNote(e.message);
      break;
    case 'friend.share':
      upsertReceivedShare(e.share);
      break;
    case 'friend.share.sent':
      upsertSentShare(e.share);
      break;
    case 'friend.project':
      upsertSharedProject(e.project, e.change === 'forgotten');
      break;
    case 'config.updated':
      void loadAll();
      break;
    case 'import.offer': {
      const { [e.device]: _gone, ...rest } = s.importOffers;
      set({ importOffers: e.offer ? { ...rest, [e.device]: e.offer } : rest });
      break;
    }
    case 'models.updated':
      void reloadModels();
      break;
    case 'project.updated':
      set({ projects: { ...s.projects, [e.project.id]: e.project } });
      break;
    default:
      // events only the Next look reads (lib/next/events.ts)
      dispatchNextEvent(e);
  }
}

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

export function toolResultsFor(messages: Message[]): Record<string, ToolResultBlock> {
  const out: Record<string, ToolResultBlock> = {};
  for (const m of messages) for (const b of m.content) if (b.type === 'tool_result') out[b.toolUseId] = b;
  return out;
}

export function agentByName(name: string | undefined): AgentDef | undefined {
  if (!name) return undefined;
  return get().agents.find((a) => a.name === name);
}
