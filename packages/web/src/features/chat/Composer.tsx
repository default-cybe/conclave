/**
 * The composer (spec 11.2.3), shaped like Claude Code's
 * (conversation/ComposerParts.tsx): one box with "+" at the left, the
 * field, the mic and Send, or Steer and Queue while a turn runs. Under it
 * one quiet row: the permission mode (Bypass always, as a red chip) and
 * Code's folder with its device as one chip ("~/code/x · MacBook", the
 * device when there is more than one place to run) at the left; at the
 * right the model with its effort (the levels the model has; unset runs at
 * the agent's), one Options chip for the style (with Ultra), the agent
 * (Code) and memory (design review #6), and the context ring (design PR
 * #292). "+" holds the files only. The model's tooltip, the ring and the
 * session panel say the context left and the cost; no status line under
 * the box.
 * "/" opens the menu of slash.ts, as in Claude Code: Commands, Skills (run
 * through the Skill tool as /<name> args) and Custom. Settings commands
 * (/mcp, /context, /hooks, ...) open a sheet over the session
 * (sheets/SessionSheets.tsx). "@" opens files from the session's device.
 *
 * Phones (the iPhone app, docs/design/MOBILE-V2.md 4): the box of
 * conversation/PhoneBox.tsx. +, the options sheet (agent, device and
 * folder, permissions, Ultra, mode), the mic and Send, which folds into
 * Stop; the same chips and the model wrap under the box.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import type { Session, SessionMode } from '@conclave/core/types';
import type { EffortSetting } from '@/lib/effort';
import type { Attachment } from '@conclave/core/client';
import { api } from '@/lib/api';
import { acceptFileDrag, droppedFiles } from '@/lib/fileDrop';
import { onPasteFiles } from '@/lib/pasteFiles';
import { askBtw, attempt, sendQueued, toast, upsertSeat, upsertSession, useHub } from '@/store/store';
import { BtwCards } from './Pending';
import { CommentTray } from './CommentTray';
import { openNewChat, openPalette } from '@/store/ui';
import { cn, fuzzyFilter } from '@/lib/text';
import { bytes, hhmm } from '@/lib/format';
import { useIsMobile } from '@/lib/hooks';
import { modelName } from '@/lib/models';
import { Button } from '@/components/ui/Button';
import { Segmented } from '@/components/ui/Field';
import { Kbd, MOD } from '@/components/ui/Kbd';
import { Tooltip } from '@/components/ui/Tooltip';
import { Rim, SendStopButton, type RimState } from '@/components/motion';
import { Sheet, type MenuItem } from '@/components/ui/Overlay';
import { canDictate, DictateButton } from '@/features/conversation/Dictate';
import { AddButton, fitField, OptionsButton, PHONE_FIELD, PhoneBox, PhoneSend, sizeField } from '@/features/conversation/PhoneBox';
import { AgentPicker, DEFAULT_DEBATE, DEFAULT_JURY, DebatersPicker, DeviceFolderPicker, JudgePicker, JurorsPicker, LoopPicker, ModePicker, modePatch, PermissionPicker } from './pickers';
import { moveSessionTo } from './FolderChooser';
import { MODES } from './modes';
import { UltraSwitch } from '../workflows/UltraSwitch';
import { GrantChip } from './GrantChip';
import { PlanChips } from '@/features/conversation/PlanChips';
import { LimitHeadsUp } from './Notices';
import { AskAside, AttachmentStrip, ContextRing, memoryModeOf, memoryPatch, ModelEffort, OptionsChip, PlusMenu, QuietRow, readPickedFor, useAgentFollow, type StripFile } from '@/features/conversation/ComposerParts';
import { FolderChip } from '@/features/home/Where';
import { CODE_AGENT, customAgent, modeOf } from '@/features/home/start';
import { useModeOn } from '@/features/home/modes';
import { appendDraft, COMPOSE_EVENT, downloadExport, type ComposeDetail } from './util';
import { usePutBack } from '@/features/conversation/state';
import { announceSent } from './window';
import { compactChat, rewindLast } from '@/features/conversation/actions';
import { readDesign } from '@conclave/core/session/design-directions';
import { sessionRepo } from '@/lib/github';
import { findSlash, INIT_PROMPT, menuList, PHONE_TOP_COMMANDS, pickAction, SECTION_WORDS, slashItems, slashMode, type SheetId, type SlashItem, type SlashSection } from './slash';
import { useNext } from '@/lib/next';
import { ModelChip } from '@/features/next/chat/ModelChip';
import { NextUsageLine } from '@/features/next/chat/Limits';
import { Fill, NextCard, NextPermission, NextUnder, NX_FIELD, usePlusItems } from '@/features/next/chat/CardChips';
import { COMPOSER_EVENT } from '@/features/next/chat/composer.actions';
import type { SlotCtx } from '@/lib/next/theme';
import { AskStrip } from '@/features/next/chat/AskStrip';
import { attachFromDevice, browseReason, DeviceRow } from '@/features/next/chat/DeviceFiles';
import { SessionSheets } from './sheets/SessionSheets';
import { useMeId, useParticipants } from './shared';
import { useDraft } from './useDraft';
import { LaneChip } from './Security';
import { NO_KV } from './draft';
import { recall, RECALL_IDLE, sentTexts } from './recall';

type FileEntry = { name: string; path: string; type: 'dir' | 'file'; size?: number };

/** The folder and device chip at the left of the quiet row, else the phone sheet's device picker: /device and /cwd open it. */
const PLACE_PICKER = '[data-picker="folder"],[data-picker="device"]';

const drafts = new Map<string, string>();

/** Phones: the session menu asks the composer to open its sheet of pickers (agent, model, device, mode). */
export const SESSION_SETTINGS_EVENT = 'conclave:session-settings';

export function Composer({ session, narrow }: { session: Session; /** A column of Side by side: no folder or device chips (the session page has them). */ narrow?: boolean }) {
  const commands = useHub((s) => s.commands);
  const skills = useHub((s) => s.skills);
  const agentDef = useHub((s) => s.agents.find((a) => a.name === session.agent));
  const devices = useHub((s) => s.devices);
  const messages = useHub((s) => s.messages[session.id]);
  const [text, setText] = useState(() => drafts.get(session.id) ?? '');
  const [files, setFiles] = useState<Array<Attachment & StripFile>>([]);
  // the session the box shows now, so a slow read never attaches to the next one
  const shownId = useRef(session.id);
  shownId.current = session.id;
  const [sel, setSel] = useState(0);
  const [drag, setDrag] = useState(false);
  const [sending, setSending] = useState<false | 'send' | 'queue' | 'steer'>(false);
  const [sheet, setSheet] = useState(false);
  /** The "/" menu's sheet over the session (/mcp, /context, ...). */
  const [panel, setPanel] = useState<SheetId | null>(null);
  const [caret, setCaret] = useState(0);
  // Up and Down walk what you sent here (recall.ts)
  const walk = useRef(RECALL_IDLE);
  const bar = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [, navigate] = useLocation();
  const mobile = useIsMobile();
  const running = session.status === 'running';
  const waitingOnYou = session.status === 'waiting_approval' || session.status === 'waiting_input';
  const waitingReset = session.status === 'waiting_reset';
  const empty = !messages?.length;
  const agents = useHub((s) => s.agents);
  const code = session.kind !== 'chat' && modeOf(session) === 'code';
  // a hunt works in a folder on a computer too: its folder and device chips, not Code's agent list
  const folders = code || (session.kind !== 'chat' && modeOf(session) === 'security');
  // a chat with other people in it (features/chat/shared.tsx); a Viewer reads only, and "Just talk" sends without a turn
  const meId = useMeId();
  // Security off in Settings: no Security switch, unless this session has it on (so it can still be turned off)
  const securitySwitch = useModeOn('security') || !!session.chat?.security;
  const member = useHub((s) => s.me?.role === 'member');
  const { rows: people } = useParticipants(session.id, session.kind === 'chat');
  const sharedChat = !!people?.some((r) => r.state === 'active' || r.state === 'invited');
  const mineRow = people?.find((r) => r.accountId === meId && r.state === 'active');
  const [justTalk, setJustTalk] = useState(false);
  // your own turn runs on your seat, not on the chat: its status (kept by the socket, fetched on open) drives your Stop
  const seat = useHub((s) => s.seats[session.id]);
  useEffect(() => {
    if (mineRow?.seatId) void attempt(() => api().getSession(mineRow.seatId!)).then((s) => s && upsertSeat(session.id, s));
  }, [mineRow?.seatId, session.id]);
  const ownTurn = !!mineRow && seat?.status === 'running';
  // with no Effort of its own a session runs at its agent's level (a coding agent's medium), so the row says what runs
  const follow = useAgentFollow(session.agent, session.model, folders);
  // the Next look (owner only, r5 DESIGN.md §6): same behaviour, its own skin and menus
  const next = useNext();
  // r8 4.6: the card and the row under it follow the theme pack's composer slots
  const ctx: SlotCtx = { surface: folders ? 'code' : 'chat', phone: mobile, sessionId: session.id, running };
  const packPlus = usePlusItems(ctx);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; sessionId?: string }>).detail;
      if (d.id === 'design.direction' && d.sessionId === session.id) setPanel('design');
    };
    window.addEventListener(COMPOSER_EVENT, on);
    return () => window.removeEventListener(COMPOSER_EVENT, on);
  }, [session.id]);
  const [slashTab, setSlashTab] = useState<SlashSection | 'all'>('all');
  // @ lists files of this device; the Next look can switch to any online one (#573)
  const [atDevice, setAtDevice] = useState(session.device);
  useEffect(() => setAtDevice(session.device), [session.device]);

  useEffect(() => {
    setText(drafts.get(session.id) ?? '');
    setFiles([]);
    walk.current = RECALL_IDLE;
  }, [session.id]);
  useEffect(() => {
    drafts.set(session.id, text);
  }, [text, session.id]);
  // the stored draft (text and files) comes back after a reload
  useDraft(
    session.id,
    text,
    files,
    (d) => {
      setText((t) => t || d.text);
      setFiles((f) => (f.length ? f : d.files));
    },
    session.incognito ? NO_KV : undefined,
  );

  useEffect(() => {
    const open = () => setSheet(true);
    window.addEventListener(SESSION_SETTINGS_EVENT, open);
    return () => window.removeEventListener(SESSION_SETTINGS_EVENT, open);
  }, []);

  useEffect(() => {
    const onCompose = (e: Event) => {
      const { text, sessionId } = ((e as CustomEvent).detail ?? {}) as ComposeDetail;
      if (sessionId && sessionId !== session.id) return;
      if (text) setText(text);
      requestAnimationFrame(() => box.current?.focus());
    };
    window.addEventListener(COMPOSE_EVENT, onCompose);
    return () => window.removeEventListener(COMPOSE_EVENT, onCompose);
  }, [session.id]);
  // Edit on a queued message: its words after what is here, its files with these
  usePutBack(session.id, (b) => {
    setText((now) => appendDraft(now, b.text));
    setFiles((now) => [...now, ...b.files]);
    requestAnimationFrame(() => box.current?.focus());
  });

  // grow to 12 lines (6 on phones), then scroll
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (mobile) return fitField(el);
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
    const max = lh * 12 + 8;
    const content = sizeField(el, (h) => Math.max(lh * 2 + 8, Math.min(h, max)));
    el.style.overflowY = content > max ? 'auto' : 'hidden';
  }, [text, mobile]);

  const patch = async (p: Parameters<ReturnType<typeof api>['updateSession']>[1]) => {
    const s = await attempt(() => api().updateSession(session.id, p));
    if (s) upsertSession(s);
  };
  // unset goes back to the agent's level
  const pickEffort = (v: EffortSetting | undefined) => void patch({ chat: { thinking: v ?? null } });

  const switchModel = async (model: string) => {
    if (model === session.model) return;
    if (messages?.length) {
      const s = await attempt(() => api().handoff(session.id, model), `Switched to ${modelName(model)}.`);
      if (s) upsertSession(s);
    } else void patch({ model });
  };

  const setMode = (mode: SessionMode) => void patch(modePatch(mode, session.modeConfig));

  const mode = slashMode(session);
  const items: SlashItem[] = useMemo(() => slashItems({ mode, skills, commands, agent: agentDef }), [mode, skills, commands, agentDef]);

  /** A built-in command of the "/" menu (slash.ts), with what followed its name. */
  const runBuiltin = async (name: string, a: string): Promise<unknown> => {
    switch (name) {
      case 'agents':
        return a ? patch({ agent: a }) : setPanel('agents');
      case 'model':
        return a ? switchModel(a) : setPanel('model');
      case 'mode':
        return MODES.some((m) => m.value === a) ? setMode(a as SessionMode) : openPalette('mode');
      case 'jury':
      case 'debate':
        setMode(name);
        if (a) await send(a);
        return;
      case 'review':
        return attempt(() => api().secondOpinion(session.id, { reviewer: a || undefined, includeDiff: true }), 'Asked for a second opinion.');
      case 'handoff':
        return a ? switchModel(a) : setPanel('model');
      case 'device': {
        const d = Object.values(devices).find((x) => x.id === a || x.name === a);
        // a move finds the project's folder on that device (FolderChooser.tsx)
        if (d) return void moveSessionTo(session, d.id);
        document.querySelector<HTMLButtonElement>(PLACE_PICKER)?.click();
        return;
      }
      case 'move':
        // /move hub --copy: Move to hub (core projects/hubcopy.ts); progress shows in the session
        if (/^hub\b/.test(a) && /(^|\s)--copy\b/.test(a)) return attempt(() => api().moveToHub(session.id), 'Copying the folder to the hub.');
        return toast({ title: '/move hub --copy', body: 'Copies this folder to the hub and runs there. /device moves without copying.', level: 'info' });
      case 'cwd':
        return a ? patch({ cwd: a }) : document.querySelector<HTMLButtonElement>(PLACE_PICKER)?.click();
      case 'new':
        return openNewChat({ agent: session.agent, model: session.model, device: session.device });
      case 'fork': {
        const s = await attempt(() => api().forkSession(session.id));
        if (s) {
          upsertSession(s);
          navigate(`/s/${s.id}`);
        }
        return;
      }
      case 'rewind':
        return rewindLast(session);
      case 'compact':
        return compactChat(session.id, a);
      case 'export':
        return downloadExport(session, a === 'json' ? 'json' : 'md');
      case 'clear': {
        // like Claude Code's /clear: a fresh conversation; this one stays in the list for /resume
        const s = await attempt(() => api().createSession({ agent: session.agent, model: session.model, device: session.device, cwd: session.cwd, mode: session.mode, permissionMode: session.permissionMode, modeConfig: session.modeConfig }));
        if (s) {
          upsertSession(s);
          navigate(`/s/${s.id}`);
        }
        return;
      }
      case 'init':
        return send(INIT_PROMPT);
      case 'btw':
        // a side question: never the turn or the queue (Pending.tsx BtwCards shows the answer)
        return a ? askBtw(session.id, a) : setText('/btw ');
      default: {
        const it = findSlash(items, name);
        if (it?.sheet) setPanel(it.sheet);
      }
    }
  };

  const slashQuery = /^\/(\S*)$/.exec(text)?.[1];
  // a bare "/" lists the top commands and a row for the rest, so skills show without scrolling
  const [allCommands, setAllCommands] = useState(false);
  useEffect(() => {
    if (slashQuery === undefined) setAllCommands(false);
  }, [slashQuery]);
  const slashAll = slashQuery !== undefined ? menuList(items, slashQuery, allCommands || (next && slashTab !== 'all'), mobile ? PHONE_TOP_COMMANDS : undefined) : [];
  const slashTabs = next ? (['commands', 'skills', 'custom'] as const).filter((t) => items.some((it) => it.section === t)) : [];
  const slashItemsShown = next && slashTab !== 'all' ? slashAll.filter((s) => s.section === slashTab && !s.more) : slashAll;
  useEffect(() => {
    if (slashQuery === undefined) setSlashTab('all');
  }, [slashQuery]);

  // @ files: the token before the caret
  const at = caret < 0 ? null : /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  const atQuery = slashItemsShown.length || (next && slashQuery !== undefined) ? undefined : at?.[2];
  const [fileItems, fileError] = useFileMatches(session, atQuery, next ? atDevice : session.device);
  const otherDevice = next && atDevice !== session.device ? devices[atDevice] : undefined;
  // the Next look keeps an open / menu on an empty tab, and an @ menu with no match, so its tabs and devices stay reachable
  const menu: 'slash' | 'files' | null = slashItemsShown.length || (next && slashQuery !== undefined && slashAll.length) ? 'slash' : atQuery !== undefined && (fileItems.length || (next && Object.keys(devices).length > 1)) ? 'files' : null;
  const count = menu === 'slash' ? slashItemsShown.length : menu === 'files' ? fileItems.length : 0;
  useEffect(() => setSel(0), [slashQuery, atQuery]);

  async function send(raw: string, whenBusy?: 'queue' | 'steer') {
    const value = raw.trim();
    if (!value && !files.length) return;
    const m = /^\/(\S+)\s*([\s\S]*)$/.exec(value);
    if (m && !files.length) {
      const cmd = findSlash(items, m[1]);
      if (cmd) {
        setText('');
        if (cmd.section === 'commands') await runBuiltin(cmd.name, m[2].trim());
        else {
          // a skill (the hub runs it through the Skill tool) or a custom command
          const r = await attempt(() => api().command(session.id, value));
          if (r?.output) toast({ title: `/${cmd.name}`, body: r.output, level: 'info' });
        }
        return;
      }
    }
    const busy = running ? (whenBusy ?? 'queue') : waitingReset || waitingOnYou ? 'queue' : undefined;
    setSending(busy ?? 'send');
    const sent = files;
    const attachments = sent.map(({ size: _s, preview: _p, ...a }) => a);
    // the box clears in the same frame as the press; if the hub refuses, the text comes back
    setText('');
    setFiles([]);
    const input = { text: value, ...(sharedChat && justTalk ? { justTalk: true } : {}), attachments: attachments.length ? attachments : undefined };
    // the transcript jumps to what you sent and follows the reply, even when you had scrolled up
    announceSent(session.id);
    // while a turn runs (or waits on you) the message shows at once in the log, Queued, until its turn takes it (Pending.tsx)
    const r = busy && (running || waitingOnYou) ? await sendQueued(session.id, { ...input, whenBusy: busy }) : await attempt(() => api().send(session.id, { ...input, whenBusy: busy }));
    setSending(false);
    setJustTalk(false);
    if (r) {
      if (waitingReset && session.resumeAt) toast({ title: `Queued for ${hhmm(session.resumeAt)}.`, level: 'info' });
    } else {
      setText((now) => now || raw);
      setFiles((now) => (now.length ? now : sent));
    }
    box.current?.focus({ preventScroll: true });
  }

  const insertFile = (f: FileEntry) => {
    // a file on another device: read and attached, its @word dropped (DeviceFiles.tsx)
    if (otherDevice && f.type === 'file') {
      setText(text.slice(0, caret).replace(/@([^\s@]*)$/, '') + text.slice(caret));
      void attachFromDevice(otherDevice, f.path).then((up) => up && shownId.current === session.id && setFiles((x) => [...x, up]));
      return;
    }
    const before = text.slice(0, caret);
    const after = text.slice(caret);
    const rel = (otherDevice ? f.path.replace(/^~\/?/, '') : relPath(f.path, session.cwd)) + (f.type === 'dir' ? '/' : ' ');
    const next = before.replace(/@([^\s@]*)$/, `@${rel}`);
    setText(next + after);
    const pos = next.length;
    requestAnimationFrame(() => {
      box.current?.setSelectionRange(pos, pos);
      setCaret(pos);
    });
  };

  /** Pick a "/" item: open its sheet, wait for its arguments, or run it. */
  const pickSlash = (it: SlashItem) => {
    const how = pickAction(it);
    if (how === 'more') setAllCommands(true);
    else if (how === 'sheet') {
      setText('');
      setPanel(it.sheet!);
    } else if (how === 'fill') setText(`/${it.name} `);
    else void send(`/${it.name}`);
  };

  const pick = (i: number) => {
    if (menu === 'slash') {
      const s = slashItemsShown[i];
      if (!s) return;
      pickSlash(s);
      if (pickAction(s) === 'sheet') return;
    } else if (menu === 'files') {
      const f = fileItems[i];
      if (f) insertFile(f);
    }
    box.current?.focus();
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (menu) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (count) setSel((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + count) % count);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        if (menu === 'slash' && e.key === 'Tab') {
          const s = slashItemsShown[sel];
          if (s?.more) setAllCommands(true);
          else if (s) setText(`/${s.name} `);
        } else pick(sel);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (menu === 'slash') setText('');
        else setCaret(-1);
        return;
      }
    }
    if (e.key === 'Escape' && (running || waitingOnYou)) {
      e.preventDefault();
      void attempt(() => api().abort(session.id));
      return;
    }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !menu && !files.length && !e.nativeEvent.isComposing && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      const el = e.currentTarget;
      const r = recall(e.key === 'ArrowUp' ? 'up' : 'down', sentTexts(messages), walk.current, { text, start: el.selectionStart, end: el.selectionEnd });
      if (r) {
        e.preventDefault();
        walk.current = r.state;
        setText(r.text);
        requestAnimationFrame(() => box.current?.setSelectionRange(r.text.length, r.text.length));
      }
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      if (mobile && !(e.metaKey || e.ctrlKey)) return; // phones: Enter is a new line
      e.preventDefault();
      walk.current = RECALL_IDLE;
      void send(text, (e.metaKey || e.ctrlKey) && running ? 'steer' : 'queue');
    }
  };

  const addFiles = async (list: FileList | File[]) => {
    const out = await readPickedFor(session.id, shownId, Array.from(list));
    if (out.length) setFiles((x) => [...x, ...out]);
  };

  const placeholder = running ? 'Reply, or steer the running turn' : waitingOnYou ? 'Reply. It is sent after you answer above' : waitingReset && session.resumeAt ? `Reply. Sent when it resumes at ${hhmm(session.resumeAt)}` : 'Type / for commands';
  const phonePlaceholder = running ? 'Reply or steer' : waitingOnYou ? 'Reply, sent after you answer' : waitingReset && session.resumeAt ? `Reply, sent at ${hhmm(session.resumeAt)}` : empty ? 'What should it do?' : 'Reply';
  const hasText = !!text.trim() || files.length > 0;
  // with the box empty while a turn runs or waits on you, Send has folded into Stop (spec 1.4)
  const stopping = (running || waitingOnYou) && !hasText;
  // one light on the edge says what the turn is doing (spec 1.3)
  const rim: RimState = running || sending === 'send' ? 'live' : waitingOnYou ? 'waiting' : session.status === 'error' ? 'failed' : waitingReset ? 'idle' : 'done';

  const menuBox = menu && (
        <div
          role="listbox"
          aria-label={menu === 'slash' ? 'Commands' : 'Files'}
          data-nx-menu={next ? menu : undefined}
          className={cn('absolute inset-x-8 bottom-[calc(100%+4px)] z-30 overflow-y-auto rounded-[var(--r-2)] border border-rule-2 bg-raise p-1 phone:inset-x-3', next ? 'nx-menu bottom-[calc(100%+6px)] max-h-[min(360px,52vh)] rounded-[10px] phone:max-h-[48dvh]' : menu === 'slash' ? 'anim-pop max-h-[min(440px,52vh)] phone:max-h-[48dvh]' : 'anim-pop max-h-72')}
          style={{ boxShadow: 'var(--shadow-pop)' }}
        >
          {next && menu === 'slash' && slashTabs.length > 1 && (
            <div role="tablist" aria-label="Show" className="sticky -top-1 z-10 -mx-1 -mt-1 mb-1 flex gap-3 border-b border-rule bg-raise px-3 pt-1.5">
              {(['all', ...slashTabs] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={slashTab === t}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setSlashTab(t);
                    setSel(0);
                  }}
                  className={cn('-mb-px h-7 border-b-2 text-[12.5px] transition-colors duration-150', slashTab === t ? 'border-signal font-medium text-fg' : 'border-transparent text-fg-3 hov:text-fg')}
                >
                  {t === 'all' ? 'All' : SECTION_WORDS[t]}
                </button>
              ))}
            </div>
          )}
          {next && menu === 'files' && <DeviceRow devices={devices} current={session.device} value={atDevice} onPick={setAtDevice} />}
          {next && menu === 'files' && !fileItems.length && <p className="m-0 px-2 py-2 text-[12.5px] text-fg-3">{devices[atDevice]?.online === false ? 'Offline' : (fileError ?? 'Nothing here matches')}</p>}
          {menu === 'slash'
            ? slashItemsShown.map((s, i) => (
                <div key={`${s.section}:${s.name}`} role="presentation">
                  {(i === 0 || slashItemsShown[i - 1].section !== s.section) && (
                    <div role="presentation" className={cn('px-2 pb-1 text-[12px] font-medium text-fg-3 phone:text-[13px]', i === 0 ? 'pt-1' : 'mt-1 border-t border-rule pt-2')}>
                      {SECTION_WORDS[s.section]}
                    </div>
                  )}
                  <MenuRow on={i === sel} onHover={() => setSel(i)} onPick={() => pick(i)}>
                    {s.more ? (
                      <>
                        <span className="shrink-0 text-fg-2">Show {s.more} more commands</span>
                        {s.description && <span className="mono min-w-0 flex-1 truncate text-fg-3">{s.description}</span>}
                      </>
                    ) : (
                      <>
                        <span className="mono shrink-0 text-fg">/{s.name}</span>
                        {s.arg && <span className="mono shrink-0 text-fg-3 phone:hidden">{s.arg}</span>}
                        <span className="min-w-0 flex-1 truncate text-fg-3">{s.description}</span>
                        {s.source && <span className="max-w-[30%] shrink-0 truncate text-[12px] text-fg-3 phone:hidden">{s.source}</span>}
                      </>
                    )}
                  </MenuRow>
                </div>
              ))
            : next
              ? fileItems.map((f, i) => {
                  const rel = otherDevice ? f.path : relPath(f.path, session.cwd);
                  const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
                  return (
                    <MenuRow key={f.path} on={i === sel} onHover={() => setSel(i)} onPick={() => pick(i)}>
                      <span className="mono shrink-0 text-fg">
                        {f.name}
                        {f.type === 'dir' ? '/' : ''}
                      </span>
                      <span className="mono min-w-0 flex-1 truncate text-[12px] text-fg-3">{parent}</span>
                      {otherDevice && f.type === 'file' && <span className="shrink-0 text-[11.5px] text-fg-3">attach</span>}
                      {f.type === 'file' && f.size !== undefined && <span className="num shrink-0 text-[12px] text-fg-3">{bytes(f.size)}</span>}
                    </MenuRow>
                  );
                })
              : fileItems.map((f, i) => (
                <MenuRow key={f.path} on={i === sel} onHover={() => setSel(i)} onPick={() => pick(i)}>
                  <span className="mono min-w-0 flex-1 truncate text-fg">
                    {relPath(f.path, session.cwd)}
                    {f.type === 'dir' ? '/' : ''}
                  </span>
                  {f.type === 'file' && f.size !== undefined && <span className="num shrink-0 text-[12px] text-fg-3">{bytes(f.size)}</span>}
                </MenuRow>
              ))}
          {next ? (
            <div className="sticky -bottom-1 mt-1 -mb-1 flex h-6 items-center gap-1.5 border-t border-rule bg-raise px-2 text-[11.5px] text-fg-3 phone:hidden">
              ↑↓ choose · {menu === 'slash' ? 'Tab complete · ↵ run' : '↵ insert'} · Esc close
            </div>
          ) : (
          <div className="sticky -bottom-1 mt-1 -mb-1 flex gap-4 phone:hidden border-t border-rule bg-raise px-2 pt-1.5 pb-2 text-[12px] text-fg-3">
            <span>
              <b className="font-medium text-fg-2">↵</b> {menu === 'slash' ? 'run' : 'insert'}
            </span>
            {menu === 'slash' && (
              <span>
                <b className="font-medium text-fg-2">tab</b> complete
              </span>
            )}
            <span>
              <b className="font-medium text-fg-2">esc</b> close
            </span>
          </div>
          )}
        </div>
      );
  const sheets = (
    <SessionSheets
      session={session}
      sheet={panel}
      onClose={() => setPanel(null)}
      onOpen={setPanel}
      items={items}
      onPick={(it) => {
        if (pickAction(it) !== 'sheet') setPanel(null);
        pickSlash(it);
        if (pickAction(it) === 'fill') requestAnimationFrame(() => box.current?.focus());
      }}
    />
  );
  const sendStop = (
    <SendStopButton
      running={stopping}
      ready={hasText}
      size={16}
      sendLabel={running || waitingOnYou || waitingReset ? 'Queue' : 'Send'}
      aria-disabled={(!stopping && !hasText) || !!sending ? true : undefined}
      onMouseDown={(e) => {
        if (document.activeElement === box.current) e.preventDefault();
      }}
      onClick={() => {
        if (stopping) void attempt(() => api().abort(session.id));
        else if (hasText && !sending) void send(text);
      }}
      tone={next ? 'accent' : undefined}
      className={next ? 'size-[38px] rounded-full!' : 'size-[30px]'}
    />
  );
  // a shared chat: your own turn runs on your account, one at a time; the phone gets Just talk here, the desktop in its bar (SHARED-WITH-MEMBERS.md 6)
  const sharedRow = sharedChat && (mobile || ownTurn) && (
    <div className="mt-1.5 flex items-center justify-center gap-2 px-2 text-[12px] text-fg-3 phone:text-[13px]" data-shared-running={ownTurn ? '' : undefined}>
      {mobile && (
        <button type="button" aria-pressed={justTalk} onClick={() => setJustTalk((v) => !v)} className={cn('min-h-9 rounded-[6px] px-2 font-medium', justTalk ? 'text-fg' : 'text-fg-3')}>
          Just talk
        </button>
      )}
      {ownTurn && (
        <>
          Your turn is running on your account.
          <Button variant="quiet" size="xs" onClick={() => void attempt(() => api().abort(session.id))}>
            Stop
          </Button>
        </>
      )}
    </div>
  );
  // one Options chip (design review #6): the style with Ultra where the session takes it, the agent (Code), memory
  const customs = agents.filter((a) => (a.primary !== false && a.source !== 'builtin' && customAgent(a.name)) || a.name === session.agent).filter((a) => a.name !== CODE_AGENT);
  const ultraOk = session.kind !== 'chat' && session.mode !== 'chat';
  const options = (
    <OptionsChip
      style={{ mode: session.mode, onMode: setMode, ultra: !!session.ultra, onUltra: ultraOk ? (ultra) => void patch({ ultra }) : undefined }}
      agent={code ? { value: session.agent, agents: [{ name: CODE_AGENT, description: 'The default. Hands work to its subagents itself' }, ...customs], onChange: (agent) => void patch({ agent }) } : undefined}
      memory={session.incognito ? undefined : { value: memoryModeOf(session.chat), onChange: (m) => void patch({ chat: memoryPatch(m) }) }}
      turn={{
        model: session.model,
        cyber: session.chat?.cyber,
        onCyber: (v) => void patch({ chat: { cyber: v ?? null } }),
        sameModel: !!session.chat?.sameModel,
        onSameModel: (on) => void patch({ chat: { sameModel: on } }),
        security: !!session.chat?.security,
        onSecurity: securitySwitch ? (on) => void patch({ chat: { security: on } }) : undefined,
        huntInChat: !!session.chat?.huntInChat,
        onHuntInChat: (on) => void patch({ chat: { huntInChat: on } }),
        autoApprove: !!session.chat?.autoApproveUnlisted,
        onAutoApprove: member ? undefined : (on) => void patch({ chat: { autoApproveUnlisted: on } }),
      }}
    />
  );
  // Bypass is never hidden, not even in the Chat style where permissions do not apply (design review #6)
  const permission = (className: string) => (session.mode !== 'chat' || session.permissionMode === 'bypass') && <PermissionPicker look="text" value={session.permissionMode} onChange={(permissionMode) => void patch({ permissionMode })} className={className} />;
  const right = !mineRow && (
    <>
      <PlanChips session={session} />
      <ModelEffort session={session} model={session.model} value={session.chat?.thinking} follow={follow} onModel={(m) => void switchModel(m)} onEffort={pickEffort} sameModel={!!session.chat?.sameModel} onSameModel={(on) => void patch({ chat: { sameModel: on } })} harnesses switchOf={messages?.length ? session : undefined} />
      {options}
      <ContextRing session={session} />
    </>
  );
  // the Next look (r7 DESIGN.md §3): round 2's card, the model inside it, the limits on the line under it
  const nextModel = !mineRow && (
    <ModelChip session={session} model={session.model} value={session.chat?.thinking} follow={follow} onModel={(m) => void switchModel(m)} onEffort={pickEffort} sameModel={!!session.chat?.sameModel} onSameModel={(on) => void patch({ chat: { sameModel: on } })} harnesses switchOf={messages?.length ? session : undefined} />
  );
  // Bypass is never hidden, not even in the Chat style (design review #6)
  const nextPermission = !mineRow && (session.mode !== 'chat' || session.permissionMode === 'bypass') && <NextPermission value={session.permissionMode} onChange={(permissionMode) => void patch({ permissionMode })} />;
  const nextUsage = !mineRow && <NextUsageLine session={session} model={session.model} />;
  // a Viewer reads only (SHARED-WITH-MEMBERS.md 6): no box, one quiet line
  if (mineRow?.access === 'viewer')
    return (
      <div className="mx-auto w-full max-w-[924px] px-8 pb-4 text-center text-[13px] text-fg-3 phone:px-3">
        Read only: the chat's owner gave you read access.
      </div>
    );
  const phoneArea = (
    <textarea
      ref={box}
      data-composer
      rows={1}
      value={text}
      aria-label="Message"
      onChange={(e) => {
        setText(e.target.value);
        setCaret(e.target.selectionStart);
      }}
      onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart)}
      onKeyDown={onKey}
      onBlur={() => setTimeout(() => setCaret(-1), 150)}
      onFocus={(e) => setCaret(e.target.selectionStart)}
      onPaste={(e) => onPasteFiles(e, (list) => void addFiles(list))}
      placeholder={phonePlaceholder}
      className={PHONE_FIELD}
    />
  );
  const phoneSteer = running && hasText && (
    <Button variant="quiet" busy={sending === 'steer'} onMouseDown={(e) => document.activeElement === box.current && e.preventDefault()} onClick={() => send(text, 'steer')} title="Add this to the running turn now" className="h-11 px-3 text-[15px]">
      Steer
    </Button>
  );
  const phoneMic = canDictate() && <DictateButton onText={(t) => setText((x) => (x.trim() ? `${x.trimEnd()} ${t}` : t))} />;
  const phoneSend = (
    <PhoneSend
      running={running || waitingOnYou}
      ready={hasText}
      label={running || waitingOnYou || waitingReset ? 'Queue' : 'Send'}
      onSend={() => {
        if (hasText && !sending) void send(text);
      }}
      onStop={() => void attempt(() => api().abort(session.id))}
      keepFocus={() => document.activeElement === box.current}
    />
  );
  // a participant's turns run on their own seat and its model: the owner's pickers are not theirs to change
  const phoneOptions = mineRow ? undefined : <OptionsButton label="Options: agent, device and permissions" onClick={() => setSheet(true)} />;
  if (mobile)
    return (
      <div
        className="relative px-3 pt-1 pb-2"
        onDragEnter={acceptFileDrag}
        onDragOver={acceptFileDrag}
        onDrop={(e) => {
          e.preventDefault();
          const dropped = droppedFiles(e.dataTransfer);
          if (dropped.length) void addFiles(dropped);
        }}
      >
        {menuBox}
        <LimitHeadsUp session={session} />
        <BtwCards sessionId={session.id} />
        <CommentTray session={session} />
        {next ? (
          <NextCard
            rim={rim}
            top={
              <>
                <AskStrip sessionId={session.id} />
                <AttachmentStrip phone files={files} onRemove={(i) => setFiles((x) => x.filter((_, k) => k !== i))} />
              </>
            }
            field={phoneArea}
            row={
              <>
                <Fill slot="composer.card.left" ctx={ctx} w={{ plus: <AddButton onFiles={(list) => void addFiles(list)} items={packPlus} />, model: nextModel }} />
                <span className="flex-1" />
                <Fill slot="composer.card.right" ctx={ctx} w={{ steer: phoneSteer, mic: phoneMic, send: phoneSend }} />
              </>
            }
          />
        ) : (
          <PhoneBox
            rim={rim}
            attachments={<AttachmentStrip phone files={files} onRemove={(i) => setFiles((x) => x.filter((_, k) => k !== i))} />}
            field={phoneArea}
            add={<AddButton onFiles={(list) => void addFiles(list)} />}
            options={phoneOptions}
            // the slot before the mic: Steer, as on a computer, while a turn runs and the box has words
            model={phoneSteer}
            mic={phoneMic}
            send={phoneSend}
          />
        )}
        {sharedRow}
        {/* the Security lane and the permission mode both stay in view (design review #6) */}
        {!mineRow &&
          (next ? (
            // r8 §3: one options entry on a phone, the sliders button last; its sheet holds the Options chip too
            <NextUnder
              left={<Fill slot="composer.bottom.left" ctx={ctx} w={{ edits: nextPermission, usage: nextUsage, context: <ContextRing session={session} /> }} />}
              right={<Fill slot="composer.bottom.right" ctx={ctx} w={{ lane: <LaneChip session={session} />, options: phoneOptions, context: <ContextRing session={session} /> }} />}
            />
          ) : (
            <QuietRow
              wrap
              left={
                <>
                  <LaneChip session={session} />
                  {permission('h-9 text-[13px]')}
                </>
              }
              right={right}
            />
          ))}
        {/* the phone row has no chips: the Live grant chip and its Revoke sit here */}
        {agentDef?.recipes?.includes('scope-guard') && (
          <div className="flex px-1 empty:hidden">
            <GrantChip sessionId={session.id} />
          </div>
        )}
        <Sheet open={sheet} onClose={() => setSheet(false)} title="Options">
          <div className="space-y-4 px-4 pb-4">
            {/* the everyday styles; Jury, Debate and Loop sit under More styles in the Style picker below */}
            {empty && <Segmented size="touch" full label="Style" value={session.mode} onChange={setMode} options={MODES.filter((m) => !m.more || m.value === session.mode).map((m) => ({ value: m.value, label: m.label }))} />}
            {/* the Next look has no Options chip under a phone card: style, memory and the rest open from here */}
            {next && !mineRow && <div className="flex">{options}</div>}
            <ComposerPickers session={session} patch={patch} switchModel={switchModel} setMode={setMode} look="field" />
          </div>
        </Sheet>
        {sheets}
      </div>
    );

  // "+" is the files and Code's design direction: agent, mode, Ultra and memory are in Options, the device is the chip at the left
  const plus: MenuItem[] = code ? [{ label: 'Design direction…', detail: readDesign(session.meta) ? 'Set for this session' : 'How UI changes should look', onSelect: () => setPanel('design') }] : [];
  const cfg = session.modeConfig ?? {};
  const left = (
    <>
      {!mineRow && <LaneChip session={session} />}
      {permission('h-[24px] text-[12px]')}
      {session.mode === 'jury' && <JurorsPicker look="text" value={cfg.jury} onChange={(jury) => void patch({ modeConfig: { ...cfg, jury } })} judgeFallback={session.model} className="h-[24px] text-[12px]" />}
      {session.mode === 'debate' && <DebatersPicker look="text" value={cfg.debate} onChange={(debate) => void patch({ modeConfig: { ...cfg, debate } })} judgeFallback={session.model} className="h-[24px] text-[12px]" />}
      {agentDef?.recipes?.includes('scope-guard') && <GrantChip sessionId={session.id} />}
      {session.mode === 'loop' && <LoopPicker look="text" value={cfg.loop} onChange={(loop) => void patch({ modeConfig: { ...cfg, loop } })} className="h-[24px] text-[12px]" />}
      {folders && !narrow && <FolderChip device={session.device} cwd={session.cwd} onCwd={sessionRepo(session) ? undefined : (cwd) => void patch({ cwd })} onDevice={(id) => void moveSessionTo(session, id)} />}
    </>
  );

  return (
    <div
      className="relative mx-auto w-full max-w-[924px] px-8 pb-3 phone:px-3 phone:pb-3"
      onDragEnter={acceptFileDrag}
      onDragOver={(e) => {
        if (acceptFileDrag(e)) setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        const dropped = droppedFiles(e.dataTransfer);
        if (dropped.length) void addFiles(dropped);
      }}
    >
      {menuBox}
      {sheets}
      <LimitHeadsUp session={session} />
      <BtwCards sessionId={session.id} />
      <CommentTray session={session} />

      {next ? (
        <>
          <NextCard
            rim={rim}
            drag={drag}
            top={
              <>
                <AskStrip sessionId={session.id} />
                <AttachmentStrip files={files} onRemove={(i) => setFiles((x) => x.filter((_, k) => k !== i))} />
              </>
            }
            field={
              <textarea
                ref={box}
                data-composer
                rows={1}
                value={text}
                aria-label="Message"
                onChange={(e) => {
                  setText(e.target.value);
                  setCaret(e.target.selectionStart);
                }}
                onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart)}
                onKeyDown={onKey}
                onBlur={() => setTimeout(() => setCaret(-1), 150)}
                onFocus={(e) => setCaret(e.target.selectionStart)}
                onPaste={(e) => onPasteFiles(e, (list) => void addFiles(list))}
                placeholder={placeholder}
                className={NX_FIELD}
              />
            }
            row={
              <>
                <Fill slot="composer.card.left" ctx={ctx} w={{ plus: <PlusMenu items={packPlus} onFiles={(list) => void addFiles(list)} />, model: nextModel }} />
                <span className="flex-1" />
                <Fill
                  slot="composer.card.right"
                  ctx={ctx}
                  w={{
                    steer: running && hasText && (
                      <Button variant="quiet" busy={sending === 'steer'} onClick={() => send(text, 'steer')} title={`Add this to the running turn now (${MOD}↵)`}>
                        Steer
                      </Button>
                    ),
                    mic: canDictate() && <DictateButton onText={(t) => setText((x) => (x.trim() ? `${x.trimEnd()} ${t}` : t))} className="size-10 [&_svg]:size-[18px]" />,
                    send: (
                      <Tooltip content={stopping ? <span className="inline-flex items-center gap-1.5">Stop <Kbd>esc</Kbd></span> : running ? 'Send after this turn' : waitingOnYou || waitingReset ? 'Queue' : 'Send'}>
                        {sendStop}
                      </Tooltip>
                    ),
                  }}
                />
              </>
            }
          />
          {sharedRow}
          {/* r8 §3: Edits and usage at the left; aside, talk, the lane, mode pickers, the folder, Options and the ring (last) at the right */}
          <NextUnder
            left={!mineRow && <Fill slot="composer.bottom.left" ctx={ctx} w={{ edits: nextPermission, usage: nextUsage, context: <ContextRing session={session} /> }} />}
            right={
              !mineRow && (
                <Fill
                  slot="composer.bottom.right"
                  ctx={ctx}
                  w={{
                    aside: (running || waitingOnYou) && !/^\/btw\b/i.test(text) && <AskAside onClick={() => (setText((t) => `/btw ${t.trimStart()}`), box.current?.focus())} />,
                    talk: sharedChat && (
                      <button type="button" aria-pressed={justTalk} title="Send without starting your AI turn" onClick={() => setJustTalk((v) => !v)} className={cn('h-7 rounded-[8px] px-2 text-[13px] hov:bg-hover', justTalk ? 'text-fg' : 'text-fg-3 hov:text-fg')}>
                        Just talk
                      </button>
                    ),
                    lane: <LaneChip session={session} />,
                    jurors: session.mode === 'jury' && <JurorsPicker look="text" value={cfg.jury} onChange={(jury) => void patch({ modeConfig: { ...cfg, jury } })} judgeFallback={session.model} className="h-7 text-[12.5px]" />,
                    debaters: session.mode === 'debate' && <DebatersPicker look="text" value={cfg.debate} onChange={(debate) => void patch({ modeConfig: { ...cfg, debate } })} judgeFallback={session.model} className="h-7 text-[12.5px]" />,
                    grant: agentDef?.recipes?.includes('scope-guard') && <GrantChip sessionId={session.id} />,
                    loop: session.mode === 'loop' && <LoopPicker look="text" value={cfg.loop} onChange={(loop) => void patch({ modeConfig: { ...cfg, loop } })} className="h-7 text-[12.5px]" />,
                    folder: folders && !narrow && <FolderChip device={session.device} cwd={session.cwd} onCwd={sessionRepo(session) ? undefined : (cwd) => void patch({ cwd })} onDevice={(id) => void moveSessionTo(session, id)} />,
                    options,
                    context: <ContextRing session={session} />,
                  }}
                />
              )
            }
          />
        </>
      ) : (
        <>
          <div className={cn('relative rounded-[var(--r-2)] border bg-sunk transition-[border-color] duration-[var(--dur-1)] has-[textarea:focus]:border-edge', drag ? 'border-signal' : 'border-rule-2')}>
            <Rim state={rim} />
            <AttachmentStrip files={files} onRemove={(i) => setFiles((x) => x.filter((_, k) => k !== i))} />
            <textarea
                ref={box}
                data-composer
                rows={1}
                value={text}
                aria-label="Message"
                onChange={(e) => {
                  setText(e.target.value);
                  setCaret(e.target.selectionStart);
                }}
                onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart)}
                onKeyDown={onKey}
                onBlur={() => setTimeout(() => setCaret(-1), 150)}
                onFocus={(e) => setCaret(e.target.selectionStart)}
                onPaste={(e) => onPasteFiles(e, (list) => void addFiles(list))}
                placeholder={placeholder}
                className="block w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-[14px] leading-[1.5] text-fg outline-none placeholder:text-fg-3 focus-visible:outline-none phone:text-[16px]"
              />
            <div ref={bar} className="flex items-center gap-1 px-2 pb-2">
              <PlusMenu items={plus} onFiles={(list) => void addFiles(list)} />
              {sharedChat && (
                <Tooltip content="Send without starting your AI turn">
                  <button type="button" aria-pressed={justTalk} onClick={() => setJustTalk((v) => !v)} className={cn('h-[24px] rounded-[6px] px-1.5 text-[12px] font-medium transition-colors duration-[var(--dur-1)] hov:bg-side-hover', justTalk ? 'text-fg' : 'text-fg-3 hov:text-fg')}>
                    Just talk
                  </button>
                </Tooltip>
              )}
              <span className="flex-1" />
              {/* a side question while the turn runs (/btw), next to Stop */}
              {(running || waitingOnYou) && !mineRow && !/^\/btw\b/i.test(text) && <AskAside onClick={() => (setText((t) => `/btw ${t.trimStart()}`), box.current?.focus())} />}
              {running && hasText && (
                <Button variant="quiet" busy={sending === 'steer'} onClick={() => send(text, 'steer')} title={`Add this to the running turn now (${MOD}↵)`}>
                  Steer
                </Button>
              )}
              {canDictate() && <DictateButton onText={(t) => setText((x) => (x.trim() ? `${x.trimEnd()} ${t}` : t))} className="size-[30px] [&_svg]:size-[18px]" />}
              <Tooltip content={stopping ? <span className="inline-flex items-center gap-1.5">Stop <Kbd>esc</Kbd></span> : running ? 'Send after this turn' : waitingOnYou || waitingReset ? 'Queue' : 'Send'}>
                {sendStop}
              </Tooltip>
            </div>
          </div>
          {sharedRow}

          {/* one placement for Chat and Code: the row under the box */}
          <QuietRow left={mineRow ? undefined : left} right={right} />
        </>
      )}
    </div>
  );
}

function MenuRow({ on, onHover, onPick, children }: { on: boolean; onHover: () => void; onPick: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [on]);
  return (
    <div
      ref={ref}
      role="option"
      aria-selected={on}
      onMouseMove={onHover}
      onMouseDown={(e) => {
        e.preventDefault();
        onPick();
      }}
      className={cn('flex min-h-[30px] items-center gap-3 rounded-[var(--r-1)] px-2 text-[13px] phone:min-h-11 phone:text-[15px]', on && 'bg-hover')}
    >
      {children}
    </div>
  );
}

/** The pickers in the composer bar, split by 14px rules. Field look inside the phone sheet. */
function ComposerPickers({
  session,
  patch,
  switchModel,
  setMode,
  look,
  fit = 'full',
}: {
  session: Session;
  patch: (p: Parameters<ReturnType<typeof api>['updateSession']>[1]) => Promise<void>;
  switchModel: (m: string) => Promise<void>;
  setMode: (m: SessionMode) => void;
  look: 'text' | 'field';
  fit?: 'full' | 'compact' | 'tight';
}) {
  const cfg = session.modeConfig ?? {};
  const bare = fit === 'tight';
  const hiddenAgent = useHub((s) => s.agents.find((a) => a.name === session.agent)?.primary === false);
  const items: Array<{ key: string; label: string; node: ReactNode }> = [];
  const device = <DeviceFolderPicker look={look} bare={bare} showCwd={fit === 'full'} device={session.device} cwd={session.cwd} closeOnDevice onDevice={(device) => void moveSessionTo(session, device)} onCwd={(cwd) => patch({ cwd })} />;
  if (session.mode === 'jury') {
    items.push({ key: 'mode', label: 'Style', node: <ModePicker look={look} bare={bare} value={session.mode} onChange={setMode} /> });
    items.push({ key: 'jurors', label: 'Jurors', node: <JurorsPicker look={look} value={cfg.jury} onChange={(jury) => patch({ modeConfig: { ...cfg, jury } })} /> });
    items.push({ key: 'judge', label: 'Judge', node: <JudgePicker look={look} bare={bare} value={cfg.jury?.judge} fallback={session.model} onChange={(judge) => patch({ modeConfig: { ...cfg, jury: { ...(cfg.jury ?? DEFAULT_JURY), judge } } })} /> });
    items.push({ key: 'device', label: 'Device', node: device });
  } else if (session.mode === 'debate') {
    items.push({ key: 'mode', label: 'Style', node: <ModePicker look={look} bare={bare} value={session.mode} onChange={setMode} /> });
    items.push({ key: 'debaters', label: 'Debaters', node: <DebatersPicker look={look} value={cfg.debate} onChange={(debate) => patch({ modeConfig: { ...cfg, debate } })} /> });
    items.push({ key: 'judge', label: 'Judge', node: <JudgePicker look={look} bare={bare} value={cfg.debate?.judge} fallback={session.model} onChange={(judge) => patch({ modeConfig: { ...cfg, debate: { ...(cfg.debate ?? DEFAULT_DEBATE), judge } } })} /> });
    items.push({ key: 'device', label: 'Device', node: device });
  } else {
    items.push({ key: 'agent', label: 'Agent', node: <AgentPicker look={look} includeHidden={hiddenAgent} prefix={look === 'text' && !bare ? 'Agent' : undefined} value={session.agent} onChange={(agent) => patch({ agent })} /> });
    if (session.mode === 'loop') items.push({ key: 'loop', label: 'Loop', node: <LoopPicker look={look} value={cfg.loop} onChange={(loop) => patch({ modeConfig: { ...cfg, loop } })} /> });
    items.push({ key: 'device', label: 'Device and folder', node: device });
    if (session.mode !== 'chat') items.push({ key: 'perm', label: 'Permissions', node: <PermissionPicker look={look} value={session.permissionMode} onChange={(permissionMode) => patch({ permissionMode })} /> });
    if (session.mode !== 'chat' && session.kind !== 'chat') items.push({ key: 'ultra', label: 'Ultra', node: <UltraSwitch look={look} session={session} onChange={(ultra) => patch({ ultra })} /> });
    if (look === 'field') items.push({ key: 'mode', label: 'Style', node: <ModePicker look={look} value={session.mode} onChange={setMode} /> });
  }
  if (look === 'field')
    return (
      <div className="space-y-3">
        {items.map((it) => (
          <div key={it.key}>
            <div className="mb-1 text-[13px] font-medium text-fg-2">{it.label}</div>
            {it.node}
          </div>
        ))}
      </div>
    );
  return (
    <>
      {items.map((it, i) => (
        <span key={it.key} className="flex shrink-0 items-center">
          {i > 0 && <span aria-hidden className="mx-1 h-3.5 w-px bg-rule" />}
          {it.node}
        </span>
      ))}
    </>
  );
}

function relPath(path: string, cwd: string | undefined): string {
  if (cwd && path.startsWith(cwd.replace(/\/$/, '') + '/')) return path.slice(cwd.replace(/\/$/, '').length + 1);
  return path;
}

/** Entries from the session device for an "@" query: "src/au" lists src and filters by "au". Second: why the folder did not list. */
function useFileMatches(session: Session, query: string | undefined, device = session.device): [FileEntry[], string | undefined] {
  const [cache, setCache] = useState<Record<string, FileEntry[] | string>>({});
  // another device has no session folder: its home
  const base = (device === session.device ? session.cwd || '~' : '~').replace(/\/$/, '');
  const slash = query?.lastIndexOf('/') ?? -1;
  const dir = query === undefined ? undefined : slash >= 0 ? `${base}/${query.slice(0, slash)}` : base;
  const needle = query === undefined ? '' : query.slice(slash + 1);
  // ~ on one device is not ~ on another: a session that moved, or the next session opened here, lists its own
  const key = `${device}:${dir}`;
  useEffect(() => {
    if (dir === undefined || cache[key]) return;
    let live = true;
    api()
      .browse(device, dir)
      .then((list) => {
        if (live) setCache((c) => ({ ...c, [key]: list as FileEntry[] }));
      })
      .catch((err) => {
        if (live) setCache((c) => ({ ...c, [key]: browseReason(err) }));
      });
    return () => {
      live = false;
    };
  }, [dir, key, device, cache]);
  if (dir === undefined) return [[], undefined];
  const got = cache[key];
  if (typeof got === 'string') return [[], got];
  const list = [...(got ?? [])].sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  return [(needle ? fuzzyFilter(list, needle, (f) => f.name) : list).slice(0, 10), undefined];
}
