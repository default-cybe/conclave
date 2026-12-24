/**
 * Chat mode: plain conversations from the Chat page. A chat is a normal
 * session with kind "chat", the chat agent, the hub as its device, and three
 * switches the owner sets per chat (web search, memory, effort).
 * An agent session keeps two of them: its effort and the memory switch.
 */
import type { ChatSettings, Session } from '../types';
import { isEffortSetting } from '../providers/effort';
import { isCyberProgram } from '../providers/access-programs';

/** The built-in agent new chats use unless the request names another. */
export const CHAT_AGENT = 'chat';

/** A switch the owner never touched is on; thinking falls back to the agent. */
export const CHAT_DEFAULTS: ChatSettings = { webSearch: true, memory: true };

/** Tools that reach outside services: the web switch takes maps away too, so a chat with it off stays offline. */
const WEB_TOOLS = new Set(['WebSearch', 'WebFetch', 'PlaceSearch', 'PlaceDetails', 'Directions', 'MapImage']);
const MEMORY_TOOLS = new Set(['MemorySearch', 'MemorySave', 'MemoryForget', 'SessionSearch', 'SessionRead']);

/** The switches in force for a session, or undefined when it is not a chat. */
export function chatSettings(s: Pick<Session, 'kind' | 'chat'>): ChatSettings | undefined {
  if (s.kind !== 'chat') return undefined;
  return { ...CHAT_DEFAULTS, ...(s.chat ?? {}) };
}

/** Merge a patch into the current switches. Throws a message the API can return as a 400. */
export function mergeChatSettings(base: ChatSettings | undefined, patch: unknown): ChatSettings {
  const next: ChatSettings = { ...CHAT_DEFAULTS, ...(base ?? {}) };
  if (patch === undefined || patch === null) return next;
  if (typeof patch !== 'object' || Array.isArray(patch)) throw new Error('chat must be an object with webSearch, memory or thinking');
  const p = patch as Record<string, unknown>;
  // on-only switches: Same model for all work, Security (sec-* roles for Task) and its Auto-approve unlisted hosts and Hunt in chat
  for (const key of ['sameModel', 'security', 'autoApproveUnlisted', 'huntInChat'] as const) {
    if (p[key] === undefined) continue;
    if (typeof p[key] !== 'boolean') throw new Error(`chat.${key} must be true or false`);
    if (p[key]) next[key] = true;
    else delete next[key];
  }
  // they go with Security, so turning Security on again starts with them off
  if (!next.security) {
    delete next.autoApproveUnlisted;
    delete next.huntInChat;
  }
  for (const key of ['webSearch', 'memory', 'adaptiveUi'] as const) {
    if (p[key] === undefined) continue;
    if (typeof p[key] !== 'boolean') throw new Error(`chat.${key} must be true or false`);
    next[key] = p[key] as boolean;
  }
  // "Use only": read memory, save nothing; true (or null) goes back to saving
  if (p.memorySave !== undefined) {
    if (p.memorySave === null || p.memorySave === true) delete next.memorySave;
    else if (p.memorySave === false) next.memorySave = false;
    else throw new Error('chat.memorySave must be true or false');
  }
  if (p.thinking !== undefined) {
    if (p.thinking === null) delete next.thinking;
    else if (isEffortSetting(p.thinking)) next.thinking = p.thinking;
    else throw new Error('chat.thinking must be off, low, medium, high, xhigh, max or ultra');
  }
  // the Cyber access program for a ChatGPT plan model; null goes back to Default (send nothing)
  if (p.cyber !== undefined) {
    if (p.cyber === null) delete next.cyber;
    else if (isCyberProgram(p.cyber)) next.cyber = p.cyber;
    else throw new Error('chat.cyber must be standard, daybreak_blue or daybreak_red');
  }
  return next;
}

/** True when the chat's switches allow this tool. Sessions that are not chats allow everything. */
export function chatAllowsTool(settings: ChatSettings | undefined, name: string): boolean {
  if (!settings) return true;
  // the browser reaches the web too (a chat with the assistant, which has it)
  if (!settings.webSearch && (WEB_TOOLS.has(name) || name.startsWith('browser_'))) return false;
  if (!settings.memory && (MEMORY_TOOLS.has(name) || name.startsWith(BASIC_MEMORY_PREFIX))) return false;
  if ((!settings.memory || settings.memorySave === false) && savesToMemory(name)) return false;
  return true;
}

const BASIC_MEMORY_PREFIX = 'mcp__basic-memory__';

/** Hub tools that write a memory entry: ProactivePrefs saves a profile memory (assistant/prefs.ts), SaveInspiration an inspiration one. */
const MEMORY_WRITE_TOOLS = new Set(['MemorySave', 'MemoryForget', 'ProactivePrefs', 'SaveInspiration']);
/** Basic Memory tools that only read; every other one (write_note, canvas, sync...) can write a note, so it goes. */
const BASIC_MEMORY_READ = /^mcp__basic-memory__(search|read|build_context|recent_activity|list|view|fetch|get_current_project|project_info|sync_status)/;

/** Tools that write memory: taken away in "Use only" (chat.memorySave false) and Off. */
function savesToMemory(name: string): boolean {
  return MEMORY_WRITE_TOOLS.has(name) || (name.startsWith(BASIC_MEMORY_PREFIX) && !BASIC_MEMORY_READ.test(name));
}

/** False when the session reads memory but saves nothing ("Use only") or has memory off. */
export function chatSavesMemory(s: Pick<Session, 'kind' | 'chat'>): boolean {
  return chatUsesMemory(s) && (chatSettings(s) ?? s.chat)?.memorySave !== false;
}

/**
 * False for a chat or an agent session with memory off: no profile, no
 * recall, no notes written after the turn, no memory tools. An agent session
 * reads chat.memory too (the memory switch works for every session).
 */
export function chatUsesMemory(s: Pick<Session, 'kind' | 'chat'>): boolean {
  return (chatSettings(s) ?? s.chat)?.memory !== false;
}

/**
 * True when the session's switches allow this tool: a chat's web and memory
 * switches, an agent session's memory switch. Everything else is allowed.
 */
export function sessionAllowsTool(s: Pick<Session, 'kind' | 'chat' | 'parentId' | 'incognito' | 'agent'>, name: string): boolean {
  // only a session of a security project has one to read, and a hunt's own roles (security/project-desk.ts checks the rest)
  if (name === 'SecurityProject' && (s.kind || s.incognito || (s.parentId ? !s.agent?.startsWith('sec-') : !s.chat?.security))) return false;
  // Security sessions only; a subagent's chain is checked when it runs (session/egress.ts huntGate)
  if (['LlmProbe', 'Callback', 'HttpSend', 'HttpRace', 'HttpRaw', 'Traffic'].includes(name) && !s.chat?.security && !s.parentId && s.agent !== 'security') return false;
  // Hunt in chat: nothing here can start the hunt workflow
  if (name === 'Workflow' && s.chat?.huntInChat) return false;
  const chat = chatSettings(s);
  if (chat) return chatAllowsTool(chat, name);
  // an agent session: only the memory switches (its web tools stay)
  return chatAllowsTool({ webSearch: true, memory: s.chat?.memory !== false, ...(s.chat?.memorySave === false ? { memorySave: false } : {}) }, name);
}
