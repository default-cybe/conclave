/**
 * The chat composer (docs/design/CHAT-AND-MOTION.md 2.5), shaped like
 * Claude Code's (ComposerParts.tsx): one box with the field, "+" at the
 * left (attach, search the web) and the mic and Send at the right; Send
 * turns into Stop while a reply runs. Under the box one quiet row: the
 * model with its effort (the levels the model has, lib/effort.ts), the
 * Options chip (memory; design review #6) and the context ring at the right
 * (design PR #292). Picking
 * another model keeps the Effort level when it has it, else the nearest one
 * it has. The model's tooltip and the ring say the context left and the
 * cost; no status line under the box.
 *
 * A new Assistant or Code conversation uses the same box with a `target`
 * (SessionStart.tsx): the quiet row's left side, its Options chip (style,
 * agent, memory), its own model and effort, add-ons under "+", another place for
 * the message, and slash commands.
 *
 * Phones (docs/design/MOBILE-V2.md 4): the box of PhoneBox.tsx with +, the
 * target's options sheet, the mic and Send; the same chips and model wrap
 * under it, each opening a sheet. The Chat, Assistant and Code switch is in
 * Home's bar.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import type { Attachment, SwitchEstimate } from '@conclave/core/client';
import type { CyberProgram } from '@conclave/core/providers/access-programs';
import type { Session } from '@conclave/core/types';
import { askBtw, attempt, toast, useHub } from '@/store/store';
import { api } from '@/lib/api';
import { onPasteFiles } from '@/lib/pasteFiles';
import { BtwCards } from '@/features/chat/Pending';
import { btwQuestion, CHAT_COMMAND_NAMES, CHAT_COMMANDS, findSlash, skillItems } from '@/features/chat/slash';
import { cn, fuzzyFilter } from '@/lib/text';
import { useIsMobile } from '@/lib/hooks';
import { effortForModel, effortOf, type EffortSetting } from '@/lib/effort';
import { Kbd, MOD } from '@/components/ui/Kbd';
import { Button } from '@/components/ui/Button';
import { Popover, type MenuItem } from '@/components/ui/Overlay';
import { SwitchChoice } from '@/features/chat/SwitchChoice';
import { switchEstimate, switchSession } from '@/features/chat/switch';
import { Tooltip } from '@/components/ui/Tooltip';
import { Rim, SendStopButton, type RimState } from '@/components/motion';
import { appendDraft, downloadExport, isReminder } from '@/features/chat/util';
import { useDraft } from '@/features/chat/useDraft';
import { announceSent } from '@/features/chat/window';
import { recall, RECALL_IDLE, sentTexts } from '@/features/chat/recall';
import { canDictate, DictateButton } from './Dictate';
import { PlanChips } from './PlanChips';
import { LimitHeadsUp } from '@/features/chat/Notices';
import { AskAside, AttachmentStrip, ContextRing, memoryModeOf, memoryPatch, ModelEffort, OptionsChip, PlusMenu, QuietRow, readPickedFor, type EffortFollow } from './ComposerParts';
import { AddButton, fitField, PHONE_FIELD, PhoneBox, PhoneSend, sizeField } from './PhoneBox';
import { branchChat, compactChat, patchChat, rewindLast, sendTo, startChat, stopChat, type Outgoing } from './actions';
import { DEFAULTS_EVENT, readDefaults, saveDefaults, setEditing, setRestore, useChatUi, usePutBack, type Thinking } from './state';
import { useSharedChat } from '@/features/chat/shared';
import { ModelName } from '@/components/logo';
import { useNext } from '@/lib/next';
import { ModelChip } from '@/features/next/chat/ModelChip';
import { NextUsageLine } from '@/features/next/chat/Limits';
import { AskStrip } from '@/features/next/chat/AskStrip';
import { Fill, NextCard, NextChatFolderChip, NextModeChip, NextScope, NextUnder, NX_FIELD, usePlusItems } from '@/features/next/chat/CardChips';
import type { SlotCtx } from '@/lib/next/theme';
import { fileChat } from '@/features/next/side/folders';
import { useChatAt } from '@/features/next/chat/DeviceFiles';
import { NO_KV } from '@/features/chat/draft';
import { firstSend, INCOGNITO_LINE, memoryChat, usePrivacy, type MemoryMode } from './incognito';

export const FILES_EVENT = 'conclave:chat-files';
/** A target that held a message to ask something first (Code's device and folder) sends it with this. */
export const SEND_EVENT = 'conclave:chat-send';

interface Switches {
  model?: string;
  webSearch: boolean;
  memory: boolean;
  thinking?: Thinking;
  cyber?: CyberProgram;
}

type FileItem = Attachment & { size: number; preview?: string };

/** A hub command offered while the message is "/" and part of its name. */
export interface SlashCommand {
  name: string;
  description?: string;
  argumentHint?: string;
  /** A skill: picking it waits for its arguments; sending runs it on the hub. */
  skill?: boolean;
}

/**
 * Somewhere else for the message to go than a chat (a new Assistant or Code
 * session). The box, attachments and keys stay the same; the quiet row, the
 * "+" menu and the send change.
 */
export interface ComposerTarget {
  /** The quiet row's left side: the permission mode, Code's folder and device. */
  left?: ReactNode;
  /** The Next look: only the folder, device or repository part of `left` (the permission is `phoneLeft`). */
  place?: ReactNode;
  /** The model and its effort, at the right of the quiet row (and in the box on phones). */
  model: string | undefined;
  /** The picker offers the coding agents the owner turned on as engines (Code). */
  harnesses?: boolean;
  /** Unset runs at `follow`'s level (the agent's), else the model's default. */
  effort?: EffortSetting;
  follow?: EffortFollow;
  onModel: (ref: string) => void;
  onEffort: (effort: EffortSetting | undefined) => void;
  /** Cyber access for a ChatGPT plan model (session.chat.cyber at the start); offered where the model takes one. */
  cyber?: CyberProgram;
  onCyber?: (v: CyberProgram | undefined) => void;
  /** Same model for all work at the start (chat.sameModel), held for this one session. */
  sameModel?: boolean;
  onSameModel?: (on: boolean) => void;
  /** "+" after Attach files: the add-ons (a GitHub repository, a worktree, a design direction). */
  plus?: MenuItem[];
  /** The Options chip after the model: style, agent, memory (ComposerParts.tsx OptionsChip). */
  chips?: ReactNode;
  /** Phones: the start of the chip row (the permission mode); `left` is desktop's. */
  phoneLeft?: ReactNode;
  /** Phones: the options button and its sheet. */
  phoneOptions: ReactNode;
  /**
   * Before the box clears: false holds the message here while the target asks
   * for something first. It sends it later with SEND_EVENT.
   */
  prepare?: (out: Outgoing) => boolean;
  /** Send it. False when it did not go: the text and files come back. */
  send: (out: Outgoing) => Promise<boolean>;
  /** The send button's name and tooltip ("Start session"). */
  sendLabel: string;
  /** An empty box may send: the target has the task already (an issue picked). */
  sendEmpty?: boolean;
  placeholder: string;
  /** A quiet line under the box, in place of the memory note. */
  note?: ReactNode;
  /** Offered in a menu while the message is "/" and part of a name. */
  commands?: SlashCommand[];
  /** The session will be incognito: the draft is not stored in the browser. */
  incognito?: boolean;
}

const drafts = new Map<string, string>();
/** Attachments of a send the hub refused, for the composer that took this one's place. */
const fileDrafts = new Map<string, FileItem[]>();
/**
 * You sent from a focused composer. The first send of a new chat swaps the
 * empty page for the chat, which mounts a new composer: it takes the focus
 * back, so the keyboard stays open on phones.
 */
let focusUntil = 0;

/** A chat's slash menu, as the hub's commands list it (slash.ts CHAT_COMMANDS). */
const CHAT_MENU: SlashCommand[] = CHAT_COMMANDS.map((c) => ({ name: c.name, description: c.description, argumentHint: c.arg }));

/** Click a chip of the quiet row (the model picker, the context ring) for a command that opens it. */
const openChip = (chip: string) => document.querySelector<HTMLButtonElement>(`[data-chip="${chip}"]`)?.click();

/** The switches of a chat, or of the next new chat (the last ones used on this device). */
function useSwitches(session: Session | undefined): [Switches, (p: Partial<Switches>) => void] {
  const hubModel = useHub((s) => s.hub?.defaultModel);
  const [local, setLocal] = useState<Switches>(() => readDefaults());
  useEffect(() => {
    const reread = () => setLocal(readDefaults());
    window.addEventListener(DEFAULTS_EVENT, reread);
    return () => window.removeEventListener(DEFAULTS_EVENT, reread);
  }, []);
  const current: Switches = session
    ? { model: session.model, webSearch: session.chat?.webSearch !== false, memory: session.chat?.memory !== false, thinking: session.chat?.thinking, cyber: session.chat?.cyber }
    : { ...local, model: local.model ?? hubModel };
  const change = (patch: Partial<Switches>) => {
    // another model keeps the Effort level when it has it, else takes the nearest one it has
    let p = patch;
    if (patch.model !== undefined && !('thinking' in patch) && current.thinking) {
      const next = effortForModel(current.thinking, effortOf(useHub.getState().models, patch.model));
      if (next !== current.thinking) p = { ...patch, thinking: next };
    }
    saveDefaults(p);
    if (!session) {
      setLocal((x) => ({ ...x, ...p }));
      return;
    }
    if (p.model !== undefined) void patchChat(session.id, { model: p.model });
    const chat: Record<string, unknown> = {};
    if (p.webSearch !== undefined) chat.webSearch = p.webSearch;
    if (p.memory !== undefined) chat.memory = p.memory;
    if ('thinking' in p) chat.thinking = p.thinking ?? null;
    if ('cyber' in p) chat.cyber = p.cyber ?? null;
    if (Object.keys(chat).length) void patchChat(session.id, { chat });
  };
  return [current, change];
}

/** Whether the model can think: a reply holds a row for its thought. The Effort control reads the model's levels (lib/effort.ts). */
export function useModelThinks(model: string | undefined): boolean {
  return useHub((s) => {
    if (!model) return false;
    for (const g of s.models) for (const m of g.models) if (m.ref === model) return m.thinking;
    return false;
  });
}

export function ChatComposer({
  session,
  chatId,
  autoFocus,
  placeholder: placeholderProp,
  target,
  minRows = 2,
  blurOnEsc,
}: {
  session?: Session;
  chatId: string;
  autoFocus?: boolean;
  placeholder?: string;
  /** A new Assistant or Code session: its own quiet row, "+" items and send. */
  target?: ComposerTarget;
  /** Lines the empty box shows on desktop (phones show one). */
  minRows?: number;
  /** Esc leaves the box, so the page's single keys work again (Home). */
  blurOnEsc?: boolean;
}) {
  const [text, setText] = useState(() => drafts.get(chatId) ?? '');
  const [files, setFiles] = useState<FileItem[]>([]);
  // the chat the box shows now, so a slow read never attaches to the next one
  const shownId = useRef(chatId);
  shownId.current = chatId;
  const [busy, setBusy] = useState(false);
  // Up and Down walk what you sent in this chat (recall.ts)
  const walk = useRef(RECALL_IDLE);
  const box = useRef<HTMLTextAreaElement>(null);
  const mobile = useIsMobile();
  const next = useNext();
  // r8 4.6: the card and the row under it follow the theme pack's composer slots; a start (target) is Code's or Security's box
  const ctx: SlotCtx = { surface: target ? 'code' : 'chat', phone: mobile, sessionId: session?.id };
  const packPlus = usePlusItems(ctx);
  const [, navigate] = useLocation();
  const [sw, change] = useSwitches(session);
  // Same model for all work: a switch of this chat only, never a default for the next one; a new chat holds it until the first send
  const [heldSame, setHeldSame] = useState(false);
  const same = session
    ? { sameModel: !!session.chat?.sameModel, onSameModel: (on: boolean) => void patchChat(session.id, { chat: { sameModel: on } }) }
    : target
      ? { sameModel: target.sameModel, onSameModel: target.onSameModel }
      : { sameModel: heldSame, onSameModel: setHeldSame };
  // the switches that go with the model, in Options (design review #7)
  const turn = target ? { model: target.model, cyber: target.cyber, onCyber: target.onCyber, ...same } : { model: sw.model, cyber: sw.cyber, onCyber: (v: CyberProgram | undefined) => change({ cyber: v }), ...same };
  // a new chat's Incognito (the toggle at the top right) and memory setting; incognito is not kept for the next one
  const [priv, setMemory] = usePrivacy(sw.memory ? 'save' : 'off');
  const setPrivacy = (m: MemoryMode) => {
    setMemory(m);
    change({ memory: m !== 'off' });
  };
  const incognito = session ? !!session.incognito : target ? !!target.incognito : priv.incognito;
  const restore = useChatUi((s) => s.restore[chatId]);
  // a chat with other people in it (features/chat/shared.tsx): in someone else's chat (`mine`) your turns run on your
  // seat, so its status is your Send and Stop; the owner's settings, files and usage are not yours to change
  const { shared, mine, seat } = useSharedChat(target ? undefined : session);
  const [justTalk, setJustTalk] = useState(false);
  const own = mine ? seat : session;
  // a chat with history switches its model as Code does (SwitchChoice.tsx): the price first in a big chat; an empty one takes it at once
  // the hub's count says so before the history loads, as the hub decides (engine.ts updateSession)
  const populated = useHub((s) => !!session && (session.stats.messages > 0 || !!s.messages[session.id]?.length));
  // the next chat's model follows only a switch that went through; Effort moves to the nearest level the new model has, as change() does
  const switched = (s: Session) => {
    const was = s.chat?.thinking;
    const thinking = was && effortForModel(was, effortOf(useHub.getState().models, s.model));
    saveDefaults(thinking !== was ? { model: s.model, thinking } : { model: s.model });
    if (thinking !== was) void patchChat(s.id, { chat: { thinking: thinking ?? null } });
  };
  // "/model <name>" in a big chat: its price step, as the picker shows it
  const [slashSwitch, setSlashSwitch] = useState<{ model: string; estimate: SwitchEstimate } | null>(null);
  // waiting on you (an approval or a question) is still a reply in flight: Stop stays, the Rim breathes amber
  const onYou = own?.status === 'waiting_approval' || own?.status === 'waiting_input';
  const running = own?.status === 'running' || onYou;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    setText(drafts.get(chatId) ?? '');
    setFiles([]);
    walk.current = RECALL_IDLE;
    setSlashSwitch(null);
  }, [chatId]);
  useEffect(() => {
    drafts.set(chatId, text);
  }, [text, chatId]);
  // the stored draft (text and files) comes back after a reload
  const clearDraft = useDraft(
    chatId,
    text,
    files,
    (d) => {
      setText((t) => t || d.text);
      setFiles((f) => (f.length ? f : d.files));
    },
    incognito ? NO_KV : undefined,
  );
  // a Stop dropped messages that were queued behind the reply: they come back here to send again
  useEffect(() => {
    if (restore === undefined) return;
    setRestore(chatId, undefined);
    if (restore) setText((t) => (t.trim() ? `${t}\n\n${restore}` : restore));
    const back = fileDrafts.get(chatId);
    if (back) {
      fileDrafts.delete(chatId);
      setFiles((x) => [...x, ...back]);
    }
    box.current?.focus({ preventScroll: true });
  }, [restore, chatId]);
  // Edit on a queued message: its words after what is here, its files with these
  usePutBack(chatId, (b) => {
    setText((t) => appendDraft(t, b.text));
    setFiles((x) => [...x, ...b.files]);
    box.current?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if ((autoFocus && !mobile) || Date.now() < focusUntil) box.current?.focus({ preventScroll: true });
  }, [autoFocus, mobile, chatId]);

  // grow to 12 lines (6 on phones), then scroll
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (mobile) return fitField(el);
    const cs = getComputedStyle(el);
    const lh = parseFloat(cs.lineHeight) || 24;
    const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const max = lh * 12;
    const content = sizeField(el, (h) => Math.max(lh * minRows, Math.min(h - pad, max)) + pad) - pad;
    el.style.overflowY = content > max + 1 ? 'auto' : 'hidden';
  }, [text, mobile, minRows]);

  // "/" and part of a name lists the hub's commands (Session mode on Home), or a chat's own: arrows, Enter or Tab, Esc
  const listId = useId();
  // the skills the chat's agent can load (the hub puts one into the turn, engine/commands.ts); a new chat gets them too
  const allSkills = useHub((s) => s.skills);
  const chatAgent = useHub((s) => s.agents.find((a) => a.name === (session?.agent ?? 'chat')));
  const skillMenu = useMemo<SlashCommand[]>(
    () => (target || mine ? [] : skillItems('chat', allSkills, chatAgent, new Set(CHAT_COMMAND_NAMES)).map((k) => ({ name: k.name, description: k.description, argumentHint: k.arg, skill: true }))),
    [target, mine, allSkills, chatAgent],
  );
  // a chat's commands act on the chat, so only its owner gets them, once it exists
  // Just talk: no command menu either, "/" is only words to the others
  const menuCommands = useMemo(() => (target ? target.commands : mine || (shared && justTalk) ? undefined : [...(session ? CHAT_MENU : []), ...skillMenu]), [target, mine, shared, justTalk, session, skillMenu]);
  const query = menuCommands?.length ? /^\/(\S*)$/.exec(text)?.[1] : undefined;
  // a chat lists every match (the list scrolls), so the skills show under the commands
  const commands = useMemo(() => (query !== undefined && menuCommands ? fuzzyFilter(menuCommands, query, (c) => c.name).slice(0, target ? 8 : 200) : []), [query, menuCommands, target]);
  const [sel, setSel] = useState(0);
  const [menuOff, setMenuOff] = useState(false);
  const menuOpen = commands.length > 0 && !menuOff;
  useEffect(() => {
    setSel(0);
    setMenuOff(false);
  }, [query]);
  // the list scrolls once skills are in it: keep the arrowed row in view
  useEffect(() => {
    if (menuOpen) document.getElementById(`${listId}-${sel}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [sel, menuOpen, listId]);
  const pickCommand = (i: number) => {
    const c = commands[i];
    if (!c) return;
    setMenuOff(true);
    box.current?.focus();
    // a chat's command that needs nothing more runs at once; one that needs words, or a skill, waits for them
    if (!target && !c.skill && !c.argumentHint?.startsWith('<')) {
      setText('');
      return void runChatCommand(c.name, '');
    }
    setText(`/${c.name} `);
  };

  /** A chat's built-in command (slash.ts CHAT_COMMANDS), with what followed its name. */
  const runChatCommand = async (name: string, arg: string): Promise<unknown> => {
    if (!session) return;
    switch (name) {
      case 'btw':
        return arg ? askBtw(session.id, arg) : setText('/btw ');
      case 'compact':
        return compactChat(session.id, arg);
      case 'rewind':
        return rewindLast(session);
      case 'fork':
        return branchChat(session, undefined, navigate);
      case 'export':
        return downloadExport(session, arg === 'json' ? 'json' : 'md');
      case 'new':
        return navigate('/chat');
      case 'model': {
        if (!arg) return openChip('model');
        if (!populated) return change({ model: arg });
        if (arg === session.model) return;
        const estimate = await switchEstimate(session, arg);
        // the price step only in the chat it was asked for, never the one shown now
        if (estimate?.confirm) return shownId.current === session.id && setSlashSwitch({ model: arg, estimate });
        const s = await switchSession(session, arg);
        return s && switched(s);
      }
      case 'cost':
      case 'status':
        return openChip('context');
    }
  };

  const addFiles = async (list: FileList | File[]) => {
    const out = await readPickedFor(chatId, shownId, Array.from(list));
    if (out.length) setFiles((x) => [...x, ...out]);
    box.current?.focus();
  };

  // the Next look: @ opens files from any online device (features/next/chat/DeviceFiles.tsx)
  const at = useChatAt(next && !target && !mine, text, setText, (up) => setFiles((x) => [...x, up]), () => shownId.current === chatId);

  // files dropped anywhere on the chat column
  useEffect(() => {
    const onFiles = (e: Event) => {
      const list = (e as CustomEvent<File[]>).detail;
      if (list?.length) void addFiles(list);
    };
    window.addEventListener(FILES_EVENT, onFiles);
    return () => window.removeEventListener(FILES_EVENT, onFiles);
  });

  const hasText = !!text.trim() || files.length > 0 || !!target?.sendEmpty;
  // the hub steers only a reply that is running (runner.ts enqueue), not one waiting on you; someone else's chat sends on your seat
  // Just talk never reaches the AI, so it never steers
  const canSteer = !!session && !target && !mine && !(shared && justTalk) && own?.status === 'running';

  // the Next look: the chat folder a new chat goes in once it exists
  const [folder, setFolder] = useState<string | null>(null);
  const send = async (whenBusy?: 'steer') => {
    if (!hasText || busy) return;
    const out: Outgoing = { text: text.trim(), attachments: files.map(({ size: _s, preview: _p, ...a }) => a), ...(whenBusy ? { whenBusy } : {}) };
    // Just talk never calls the AI: "/btw", a command or a skill goes to everyone as the words typed
    const talking = shared && justTalk;
    // /btw: a side question, never the turn or the queue (Pending.tsx BtwCards)
    const btw = !target && session && !talking && !files.length ? btwQuestion(out.text) : undefined;
    if (btw && session) {
      setText('');
      return void askBtw(session.id, btw);
    }
    // a chat's own command runs here instead of going to the model as text; any other "/..." is a message
    const cmd = !target && session && !mine && !talking && !files.length ? /^\/(\S+)\s*([\s\S]*)$/.exec(out.text) : null;
    const known = cmd ? findSlash(CHAT_COMMANDS, cmd[1]) : undefined;
    if (cmd && known) {
      setText('');
      return void runChatCommand(known.name, cmd[2].trim());
    }
    // /<skill> args: the hub loads the skill into this turn (engine/commands.ts runSkill)
    const skill = !target && !mine && !talking && !files.length ? /^\/(\S+)/.exec(out.text)?.[1] : undefined;
    const isSkill = !!skill && skillMenu.some((k) => k.name.toLowerCase() === skill.toLowerCase());
    if (isSkill && session) {
      setText('');
      clearDraft();
      announceSent(session.id);
      const r = await attempt(() => api().command(session.id, out.text));
      // refused (an output is the hub saying why it did not run): the words come back to this chat's box, wherever it is now
      if (r?.output) toast({ title: `/${skill}`, body: r.output, level: 'info' });
      if (!r || r.output) setRestore(session.id, out.text);
      return;
    }
    if (target?.prepare && !target.prepare(out)) return;
    // the composer clears in the same frame; a refusal puts the text back
    if (document.activeElement === box.current) focusUntil = Date.now() + 1500;
    setText('');
    setFiles([]);
    drafts.delete(chatId);
    clearDraft();
    setBusy(true);
    // a new chat or session: the incognito toggle goes while its first message is on the way
    if (!session) firstSend();
    let ok = false;
    // a new chat made but its first message refused: the text and files go back to that chat
    let back = chatId;
    try {
      ok = target
        ? await target.send(out)
        : session
          ? await sendTo(mine ? { ...session, status: 'idle' } : session, shared && justTalk ? { ...out, justTalk: true } : out)
          : await startChat(out, { command: isSkill, model: sw.model, incognito: priv.incognito, chat: { webSearch: sw.webSearch, ...memoryChat(priv.memory), ...(sw.thinking ? { thinking: sw.thinking } : {}), ...(sw.cyber ? { cyber: sw.cyber } : {}), ...(heldSame ? { sameModel: true } : {}) }, onUndelivered: (id) => (back = id) }, navigate);
    } finally {
      // a throw must not leave the toggle hidden
      // a chat made whose first message did not go still used up this one-shot Incognito
      if (!session) firstSend(ok || back !== chatId);
    }
    // startChat leaves the page on /chat/<id> once the chat exists; a made chat goes in the folder even when its first message did not go
    const made = next && folder && !session && !target ? (back !== chatId ? back : ok ? /^\/chat\/([^/]+)$/.exec(window.location.pathname)?.[1] : undefined) : undefined;
    if (made) void fileChat(made, folder, { quiet: true });
    if (!ok) {
      if (alive.current && back === chatId) {
        setText(out.text);
        setFiles(files);
      } else {
        // the first send of a new chat failed after the page swapped composers: the new one gets it back
        if (files.length) fileDrafts.set(back, files);
        setRestore(back, out.text);
      }
    }
    if (!alive.current) return;
    setBusy(false);
    box.current?.focus({ preventScroll: true });
  };

  const stop = () => {
    if (session) void stopChat(session.id);
  };

  // the target has what it asked for: send what it held
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    const on = () => void sendRef.current();
    window.addEventListener(SEND_EVENT, on);
    return () => window.removeEventListener(SEND_EVENT, on);
  }, []);

  const editLast = () => {
    if (!session) return false;
    const list = useHub.getState().messages[session.id] ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      // the hub's own notes (output limit, Stop hook feedback) are user messages too, but not yours to edit
      if (m.role === 'user' && m.content.some((b) => b.type === 'text' && !isReminder(b))) {
        setEditing(session.id, m.id);
        return true;
      }
    }
    return false;
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!menuOpen && !e.nativeEvent.isComposing && at.onKey(e)) return;
    if (menuOpen && !e.nativeEvent.isComposing) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setSel((s) => (s + (e.key === 'ArrowDown' ? 1 : commands.length - 1)) % commands.length);
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
        e.preventDefault();
        pickCommand(sel);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMenuOff(true);
        return;
      }
    }
    if (e.key === 'Escape' && running) {
      e.preventDefault();
      stop();
      return;
    }
    if (e.key === 'Escape' && blurOnEsc) {
      e.preventDefault();
      box.current?.blur();
      return;
    }
    // Shift+Up on an empty box edits your last message; Up and Down walk what you sent (recall.ts)
    if (e.key === 'ArrowUp' && e.shiftKey && !text && !files.length && !e.metaKey && !e.ctrlKey) {
      if (editLast()) e.preventDefault();
      return;
    }
    if (session && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !menuOpen && !files.length && !e.nativeEvent.isComposing && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      const el = e.currentTarget;
      const r = recall(e.key === 'ArrowUp' ? 'up' : 'down', sentTexts(useHub.getState().messages[session.id]), walk.current, { text, start: el.selectionStart, end: el.selectionEnd });
      if (r) {
        e.preventDefault();
        walk.current = r.state;
        setText(r.text);
        requestAnimationFrame(() => box.current?.setSelectionRange(r.text.length, r.text.length));
      }
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      if (mobile && !(e.metaKey || e.ctrlKey)) return; // phones: Enter is a new line, Send sends
      e.preventDefault();
      walk.current = RECALL_IDLE;
      // Cmd+Enter while a reply runs: steer it, as in a session
      void send((e.metaKey || e.ctrlKey) && canSteer ? 'steer' : undefined);
    }
  };

  // one light on the box's edge says what the reply is doing (spec 1.3): it runs while the reply
  // runs (from the moment you send), breathes amber while it waits on you, settles
  // when it ends and stays as a short red mark when it fails
  const status = own?.status;
  // a limit has no light (spec 1.3): the reply's grey stub and its countdown say it
  const rim: RimState = onYou ? 'waiting' : running || busy ? 'live' : status === 'error' ? 'failed' : status === 'waiting_reset' ? 'idle' : session ? 'done' : 'idle';

  const placeholder = placeholderProp ?? target?.placeholder ?? (!session ? 'Ask anything, or type / for skills' : shared && justTalk ? 'Message everyone, no AI reply' : running ? 'Reply, it will be sent when this one finishes' : mine ? 'Reply' : 'Reply, or type / for commands');
  // "Just talk": your words go to the others and start no AI turn (SHARED-WITH-MEMBERS.md 10.1)
  const talk = shared && (
    <Tooltip content={justTalk ? 'On: sends to everyone, no AI reply' : 'Send to everyone without an AI reply'}>
      <button
        type="button"
        aria-pressed={justTalk}
        onClick={() => setJustTalk((v) => !v)}
        className={cn('shrink-0 rounded-full px-2.5 font-medium transition-colors duration-[var(--dur-1)]', mobile ? 'h-9 text-[14px]' : 'h-[26px] text-[12px]', justTalk ? 'bg-hover text-fg' : 'text-fg-3 hov:bg-hover hov:text-fg')}
      >
        Just talk
      </button>
    </Tooltip>
  );
  // your turns in someone else's chat run on your own account and model: said, not picked here
  const seatModel = mine && (
    <span className="flex min-w-0 items-center gap-1 truncate text-[12px] text-fg-3 phone:text-[13px]">
      Your turns: {seat?.model ? <ModelName model={seat.model} size={13} /> : 'your default model'}
    </span>
  );
  // a Viewer reads only: no box, one quiet line
  if (mine?.access === 'viewer')
    return <p className="mx-auto w-full max-w-[784px] px-8 pb-4 text-center text-[13px] text-fg-3 phone:px-4">Read only: the owner gave you read access.</p>;
  const sendLabel = target?.sendLabel ?? 'Send';

  const memoryNote = !target && (session ? !sw.memory : priv.memory === 'off');
  // desktop says it under the toggle at the top right
  const incognitoNote = mobile && !target && !session && priv.incognito;
  const notes =
    memoryNote || incognitoNote || target?.note ? (
      <div data-composer-notes="" className="mt-2 space-y-0.5 px-0.5 text-[12px] text-fg-3 phone:px-2 phone:text-[13px]">
        {incognitoNote && <p>Incognito. {INCOGNITO_LINE}</p>}
        {memoryNote && <p>Memory is off for this chat. It will not read or save notes.</p>}
        {target?.note}
      </div>
    ) : null;
  // while a reply runs: ask something on the side, the running reply never sees it (/btw)
  const askAside = running && session && !target && !mine && !(shared && justTalk) && !btwQuestion(text) && <AskAside onClick={() => (setText((t) => `/btw ${t.trimStart()}`), box.current?.focus())} />;
  const commandList = menuOpen && (
    <ul
      id={listId}
      role="listbox"
      aria-label="Commands"
      // phones and an open chat (its box sits at the bottom): above the box, so the keyboard or the window edge does not cover it
      className={cn('absolute left-0 z-30 max-h-[min(440px,52vh)] w-[min(420px,100%)] overflow-y-auto rounded-[var(--r-2)] border border-rule-2 bg-raise p-1 shadow-[var(--shadow-pop)] anim-pop phone:max-h-[48dvh]', mobile || !target ? 'bottom-[calc(100%+4px)]' : 'top-[calc(100%+4px)]')}
    >
      {commands.map((c, i) => [
        c.skill && !commands[i - 1]?.skill && (
          <li key="skills-heading" role="presentation" className={cn('px-2 pb-1 text-[12px] font-medium text-fg-3 phone:text-[13px]', i === 0 ? 'pt-1' : 'mt-1 border-t border-rule pt-2')}>
            Skills
          </li>
        ),
        <li
          key={c.name}
          id={`${listId}-${i}`}
          role="option"
          aria-selected={i === sel}
          onMouseMove={() => setSel(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            pickCommand(i);
          }}
          className={cn('flex min-h-[30px] cursor-default items-baseline gap-3 rounded-[var(--r-1)] px-2 py-1.5 text-[13px] phone:min-h-11 phone:items-center phone:text-[15px]', i === sel && 'bg-hover')}
        >
          <span className="mono shrink-0 text-fg">/{c.name}</span>
          {c.argumentHint && <span className="mono shrink-0 text-fg-3">{c.argumentHint}</span>}
          <span className="min-w-0 truncate text-fg-3">{c.description}</span>
        </li>,
      ])}
    </ul>
  );
  const field = (className: string) => (
    <textarea
      ref={box}
      data-composer
      rows={1}
      value={text}
      aria-label="Message"
      aria-autocomplete={menuCommands ? 'list' : undefined}
      aria-controls={menuOpen ? listId : undefined}
      aria-activedescendant={menuOpen ? `${listId}-${sel}` : undefined}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={onKey}
      onPaste={(e) => onPasteFiles(e, (list) => void addFiles(list))}
      placeholder={placeholder}
      enterKeyHint={mobile ? 'enter' : 'send'}
      className={className}
    />
  );

  // "+" holds the files or the target's add-ons; web search, memory, agent and style are in Options, so "No web" shows on the chip
  const plus: MenuItem[] = target ? (target.plus ?? []) : [];
  // a new chat's memory is the toggle's while incognito (the header holds it); a chat's is its own switches
  const memoryMode: MemoryMode = session ? memoryModeOf(session.chat) : priv.memory;
  const pickMemory = (m: MemoryMode) => {
    if (!session) return setPrivacy(m);
    saveDefaults({ memory: m !== 'off' });
    void patchChat(session.id, { chat: memoryPatch(m) });
  };
  // a target that has no chips of its own (an Assistant start) still offers Cyber access where the model takes it
  const chips = target ? (target.chips || <OptionsChip turn={turn} />) : <OptionsChip web={{ on: sw.webSearch, onChange: (on) => change({ webSearch: on }) }} memory={!session && priv.incognito ? undefined : { value: memoryMode, onChange: pickMemory }} turn={turn} />;
  // the Next look: provider mark + name + effort inside the card, same picker body (features/next/chat/ModelChip.tsx)
  const Picker = next ? ModelChip : ModelEffort;
  const modelEffort = target ? (
    <Picker model={target.model} value={target.effort} follow={target.follow} onModel={target.onModel} onEffort={target.onEffort} harnesses={target.harnesses} sameModel={!!same.sameModel} onSameModel={same.onSameModel} />
  ) : (
    // keyed by chat: a price step asked for in one chat never opens over the next one
    <Picker key={session?.id} session={session} model={sw.model} value={sw.thinking} onModel={(m) => change({ model: m })} onEffort={(v) => change({ thinking: v })} sameModel={!!same.sameModel} onSameModel={same.onSameModel} switchOf={populated ? session : undefined} onSwitched={switched} />
  );
  const slashStep = session && slashSwitch && (
    <Popover anchor={box} open onClose={() => setSlashSwitch(null)} placement="top-start" width={400} label="Switch model" sheetTitle="Switch model">
      <SwitchChoice session={session} model={slashSwitch.model} estimate={slashSwitch.estimate} onDone={() => setSlashSwitch(null)} onSwitched={switched} />
    </Popover>
  );
  const right = mine ? (
    seatModel
  ) : (
    <>
      <PlanChips session={session} model={target ? target.model : sw.model} />
      {modelEffort}
      {chips}
      <ContextRing session={session} model={target ? target.model : sw.model} />
    </>
  );

  const usedModel = target ? target.model : sw.model;
  // the Next look (r8 DESIGN.md §3): a new conversation says its mode on one plain line, only when it is not a chat
  const upper = next && !session && !mine && (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5 empty:hidden">
      <Fill slot="composer.upper" ctx={ctx} w={{ scope: <NextScope />, 'folder.chip': !target && <NextChatFolderChip value={folder} onChange={setFolder} />, 'mode.chip': <NextModeChip /> }} />
    </div>
  );
  const nextSend = (
    <SendStopButton
      running={running && !hasText}
      ready={hasText}
      size={mobile ? 18 : 17}
      tone="accent"
      sendLabel={sendLabel}
      aria-disabled={!running && !hasText ? true : undefined}
      onMouseDown={(e) => {
        if (document.activeElement === box.current) e.preventDefault();
      }}
      onClick={running ? (hasText ? () => send() : stop) : () => send()}
      className={cn('rounded-full!', mobile ? 'relative size-10 after:absolute after:-inset-[3px]' : 'size-[38px]')}
    />
  );
  const steer = canSteer && hasText && (
    <Button variant="quiet" busy={busy} onMouseDown={(e) => document.activeElement === box.current && e.preventDefault()} onClick={() => send('steer')} title={`Add this to the running reply now (${MOD}↵)`} className={mobile ? 'h-11 px-3 text-[15px]' : undefined}>
      Steer
    </Button>
  );
  const nextBox = next && (
    <NextCard
      rim={rim}
      top={
        <>
          {session && <AskStrip sessionId={session.id} />}
          <AttachmentStrip phone={mobile} files={files} onRemove={(i) => setFiles((x) => x.filter((_, k) => k !== i))} />
        </>
      }
      field={field(mobile ? PHONE_FIELD : NX_FIELD)}
      row={
        <>
          <Fill
            slot="composer.card.left"
            ctx={ctx}
            w={{
              plus: !mine && (mobile ? <AddButton onFiles={(list) => void addFiles(list)} items={target ? packPlus : [...plus, ...packPlus]} /> : <PlusMenu items={[...plus, ...packPlus]} onFiles={(list) => void addFiles(list)} />),
              model: !mine && modelEffort,
            }}
          />
          <span className="flex-1" />
          <Fill
            slot="composer.card.right"
            ctx={ctx}
            w={{
              steer,
              mic: canDictate() && <DictateButton onText={(t) => setText((x) => (x.trim() ? `${x.trimEnd()} ${t}` : t))} className={mobile ? undefined : 'size-10 [&_svg]:size-[18px]'} />,
              send: (
                <Tooltip content={running && !hasText ? (<span className="inline-flex items-center gap-1.5">Stop <Kbd>esc</Kbd></span>) : running ? 'Send when this reply ends' : sendLabel}>
                  {nextSend}
                </Tooltip>
              ),
            }}
          />
        </>
      }
    />
  );
  // the row under the card: Edits and usage at the left; aside, talk, the place, Options and the ring (last) at the right
  const nextUnder = next && (
    <NextUnder
      left={mine ? seatModel : <Fill slot="composer.bottom.left" ctx={ctx} w={{ edits: target?.phoneLeft, usage: <NextUsageLine session={session} model={usedModel} />, context: <ContextRing session={session} model={usedModel} /> }} />}
      right={
        !mine && (
          <Fill
            slot="composer.bottom.right"
            ctx={ctx}
            w={{
              aside: !mobile && askAside,
              talk,
              folder: !mobile && (target ? target.place : !session && <NextChatFolderChip value={folder} onChange={setFolder} />),
              options: mobile && target ? target.phoneOptions : chips,
              context: <ContextRing session={session} model={usedModel} />,
            }}
          />
        )
      }
    />
  );
  if (mobile)
    return (
      <div className="w-full px-3 pt-1 pb-2">
        <LimitHeadsUp session={session} model={target ? target.model : sw.model} />
        <div className="relative">
          {commandList}
          {slashStep}
          {!menuOpen && at.box}
          {session && <BtwCards sessionId={session.id} />}
          {upper}
          {nextBox || (
            <PhoneBox
              rim={rim}
              attachments={<AttachmentStrip phone files={files} onRemove={(i) => setFiles((x) => x.filter((_, k) => k !== i))} />}
              field={field(PHONE_FIELD)}
              // the target's add-ons are in its options sheet on phones
              add={mine ? null : <AddButton onFiles={(list) => void addFiles(list)} items={target ? [] : plus} />}
              options={target ? target.phoneOptions : talk}
              // the slot before the mic: Steer, as in a session, while a reply runs and the box has words
              model={
                canSteer &&
                hasText && (
                  <Button variant="quiet" busy={busy} onMouseDown={(e) => document.activeElement === box.current && e.preventDefault()} onClick={() => send('steer')} title="Add this to the running reply now" className="h-11 px-3 text-[15px]">
                    Steer
                  </Button>
                )
              }
              mic={canDictate() && <DictateButton onText={(t) => setText((x) => (x.trim() ? `${x.trimEnd()} ${t}` : t))} />}
              send={<PhoneSend running={running} ready={hasText} label={sendLabel} onSend={() => send()} onStop={stop} keepFocus={() => document.activeElement === box.current} />}
            />
          )}
        </div>
        {nextUnder || (mine ? <div className="mt-1.5 flex justify-center px-2">{seatModel}</div> : <QuietRow wrap left={target?.phoneLeft} right={right} />)}
        {notes}
      </div>
    );

  return (
    <div className="mx-auto w-full max-w-[784px] px-8 pb-3 phone:px-4 phone:pb-3">
      <LimitHeadsUp session={session} model={target ? target.model : sw.model} />
      <div className="relative">
        {commandList}
        {slashStep}
        {!menuOpen && at.box}
        {session && <BtwCards sessionId={session.id} />}
        {upper}
        {nextBox || (
          <div className="relative rounded-[var(--r-2)] border border-rule-2 bg-sunk transition-[border-color] duration-[var(--dur-1)] has-[textarea:focus-visible]:border-edge">
            <Rim state={rim} />
            <AttachmentStrip files={files} onRemove={(i) => setFiles((x) => x.filter((_, k) => k !== i))} />
            {field('t-chat block w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-fg outline-none placeholder:text-fg-3 focus-visible:outline-none')}
            <div className="flex items-center gap-1 px-2 pb-2">
              {!mine && <PlusMenu items={plus} onFiles={(list) => void addFiles(list)} />}
              {talk}
              <span className="flex-1" />
              {askAside}
              {canSteer && hasText && (
                <Button variant="quiet" busy={busy} onClick={() => send('steer')} title={`Add this to the running reply now (${MOD}↵)`}>
                  Steer
                </Button>
              )}
              {canDictate() && <DictateButton onText={(t) => setText((x) => (x.trim() ? `${x.trimEnd()} ${t}` : t))} className="size-[30px] [&_svg]:size-[18px]" />}
              <Tooltip content={running && !hasText ? (<span className="inline-flex items-center gap-1.5">Stop <Kbd>esc</Kbd></span>) : running ? 'Send when this reply ends' : sendLabel}>
                <SendStopButton
                  running={running && !hasText}
                  ready={hasText}
                  size={16}
                  sendLabel={sendLabel}
                  aria-disabled={!running && !hasText ? true : undefined}
                  onMouseDown={(e) => {
                    if (document.activeElement === box.current) e.preventDefault();
                  }}
                  onClick={running ? (hasText ? () => send() : stop) : () => send()}
                  className="size-[30px]"
                />
              </Tooltip>
            </div>
          </div>
        )}
      </div>
      {nextUnder || <QuietRow left={target?.left} right={right} />}
      {notes}
    </div>
  );
}

/** Effort as a menu or segments: ComposerParts.tsx, where the model and effort picker uses them. */
export { EffortMenu, EffortSegments } from './ComposerParts';
