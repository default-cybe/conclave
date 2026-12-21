import { isAbsolute, relative, resolve } from 'node:path';
import type { PermissionMode } from '../types';
import type { Tool } from '../tools/types';
import { toolIsReadOnly } from '../tools/types';
import { gatedConstructs, heredocLines, maskSafeHeredocs, parseCommand, quoteEnd, readHeredoc, startsComment, substitutionBodies, type Heredoc } from '../tools/bash-rules';
import { isCmd } from '../machine/local';

/**
 * Permission rules use Claude Code syntax:
 *   "Bash"                 every Bash call
 *   "Bash(npm test:*)"     commands starting with "npm test"
 *   "Bash(git status)"     exact command
 *   "Read(./src/**)"       paths matching a glob (relative to cwd)
 *   "Edit(~/notes/**)"     home-relative glob
 *   "WebFetch(domain:github.com)"
 *   "mcp__github"          every tool from one MCP server (also "mcp__github__*")
 *   "mcp__github__create_issue"
 *
 * Order: deny beats ask beats allow. Then the permission mode decides.
 */
export interface PermissionRules {
  allow: string[];
  deny: string[];
  ask: string[];
  /**
   * WebFetch needs an allow rule (WebFetch(domain:x)) instead of passing as a
   * read-only tool. Set for routines made from a suggestion, whose allow list
   * is the whole contract while nobody watches: an unlisted domain is refused.
   */
  webFetchNeedsRule?: boolean;
  /**
   * Only an allow rule lets a call through: read-only tools ask like any
   * other, and bypass and acceptEdits modes allow nothing on their own. Set
   * for untrusted sessions (session/untrusted.ts), where a read can carry the
   * owner's files into a reply or a fetch.
   */
  askReadOnly?: boolean;
}

export interface PermissionCheck {
  decision: 'allow' | 'deny' | 'ask';
  reason: string;
  rule?: string;
}

interface ParsedRule {
  tool: string;
  content?: string;
  raw: string;
}

export function parseRule(raw: string): ParsedRule {
  // [\s\S]: an exact Bash rule may span lines (a command with a heredoc)
  const m = raw.trim().match(/^([^()]+?)(?:\(([\s\S]*)\))?$/);
  if (!m) return { tool: raw.trim(), raw };
  return { tool: m[1].trim(), content: m[2]?.trim() || undefined, raw };
}

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/** Claude Code treats Edit rules as covering every file-editing tool. */
function toolMatches(ruleTool: string, toolName: string): boolean {
  if (ruleTool === toolName || ruleTool === '*') return true;
  // Claude Code renamed Task to Agent; rules written either way match the Task tool.
  if (ruleTool === 'Agent' && toolName === 'Task') return true;
  if (ruleTool === 'Edit' && EDIT_TOOLS.has(toolName)) return true;
  if (ruleTool.startsWith('mcp__') && toolName.startsWith(ruleTool + '__')) return true;
  // "mcp__github__*" is the same as "mcp__github": every tool of that server
  if (ruleTool.startsWith('mcp__') && ruleTool.endsWith('__*') && toolName.startsWith(ruleTool.slice(0, -1))) return true;
  return false;
}

/** Glob to regex: ** any depth, * one segment, ? one char. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if ('\\^$+.()|{}[]'.includes(c)) re += '\\' + c;
    else re += c;
  }
  return new RegExp(`^${re}$`);
}

function matchPath(pattern: string, absPath: string, cwd: string, home: string): boolean {
  let base: string;
  let pat = pattern;
  if (pat.startsWith('//')) {
    base = '/';
    pat = pat.slice(1);
  } else if (pat.startsWith('~/')) {
    base = home;
    pat = pat.slice(2);
  } else if (pat.startsWith('/')) {
    // Claude Code: "/x" is relative to the settings file dir; we use cwd as the project root
    base = cwd;
    pat = pat.slice(1);
  } else {
    base = cwd;
    if (pat.startsWith('./')) pat = pat.slice(2);
  }
  const rel = relative(base, absPath);
  if (rel.startsWith('..') || isAbsolute(rel)) return false;
  return globToRegExp(pat).test(rel) || globToRegExp(pat).test(rel + '/');
}

function contentMatches(rule: ParsedRule, toolName: string, content: string | undefined, cwd: string, home: string): boolean {
  if (rule.content === undefined) return true;
  if (content === undefined) return false;
  // preview_start's content is the command line launch.json runs (browser/preview.ts)
  if (toolName === 'Bash' || rule.tool === 'Bash' || toolName === 'preview_start') {
    const c = content.trim();
    if (rule.content.endsWith(':*')) {
      const prefix = rule.content.slice(0, -2).trim();
      return c === prefix || c.startsWith(prefix + ' ');
    }
    if (rule.content.includes('*')) return globToRegExp(rule.content).test(c);
    return c === rule.content;
  }
  if (rule.content.startsWith('domain:')) return content === rule.content || content.endsWith('.' + rule.content.slice(7)) || content === `domain:${rule.content.slice(7)}`;
  // path-based tools
  const abs = isAbsolute(content) ? content : resolve(cwd, content);
  return matchPath(rule.content, abs, cwd, home);
}

/** Commands chained with && || ; | & and newlines must all be allowed, like Claude Code does. */
export function splitBashCommand(cmd: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let docs: Heredoc[] = [];
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    // a quote must end where the shell ends it ($'\'' is one quote, \' is none), or a later command hides inside it
    if (c === '"' || c === "'" || (c === '$' && cmd[i + 1] === "'")) {
      const end = quoteEnd(cmd, i);
      cur += cmd.slice(i, end === -1 ? cmd.length : end);
      i = (end === -1 ? cmd.length : end) - 1;
      continue;
    }
    if (c === '\\') {
      cur += cmd.slice(i, i + 2);
      i++;
      continue;
    }
    // a comment runs to the end of its line, quotes in it included
    if (c === '#' && startsComment(cmd, i)) {
      const nl = cmd.indexOf('\n', i);
      cur += cmd.slice(i, nl === -1 ? cmd.length : nl);
      i = (nl === -1 ? cmd.length : nl) - 1;
      continue;
    }
    const doc = c === '<' ? readHeredoc(cmd, i) : undefined;
    if (doc) {
      docs.push(doc.doc);
      cur += cmd.slice(i, doc.next);
      i = doc.next - 1;
      continue;
    }
    if (c === '\n' && docs.length) {
      // each body line is a part of its own, as before, but read as plain text
      const body = heredocLines(cmd, i + 1, docs);
      parts.push(cur, ...body.lines.map((l) => l.text));
      cur = '';
      docs = [];
      i = body.next - 1;
      continue;
    }
    if ((c === '&' && cmd[i + 1] === '&') || (c === '|' && cmd[i + 1] === '|')) {
      parts.push(cur);
      cur = '';
      i++;
      continue;
    }
    if (c === ';' || c === '|' || c === '\n') {
      parts.push(cur);
      cur = '';
      continue;
    }
    // a single & runs the left side in the background and goes on: a separator too.
    // It stays part of a redirect (2>&1, &>, >&) and of |& (the pipe already split).
    if (c === '&') {
      const prev = cmd[i - 1];
      if (prev === '|') continue;
      if (prev !== '>' && prev !== '<' && cmd[i + 1] !== '>') {
        parts.push(cur);
        cur = '';
        continue;
      }
    }
    cur += c;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** A sub-command without the grouping around it: "(rm -rf x)" and "{ rm x; }" read as "rm -rf x" and "rm x". */
function ungrouped(part: string): string {
  return part.replace(/^[\s({!]+/, '').replace(/[\s)}]+$/, '').trim();
}

/**
 * Every command a Bash line may run, for deny and ask rules: each sub-command,
 * the same without grouping or quotes (the parser also splits on a single &),
 * and the sub-commands inside $( ), backticks and process substitution. The
 * body of a $(cat <<'EOF' ... EOF) substitution is text, not commands.
 */
export function bashRuleTargets(cmd: string): string[] {
  const out = new Set<string>();
  cmd = maskSafeHeredocs(cmd);
  for (const line of [cmd, ...substitutionBodies(cmd)]) {
    for (const part of splitBashCommand(line)) {
      out.add(part);
      const bare = ungrouped(part);
      if (bare) out.add(bare);
    }
    for (const words of parseCommand(line).segments) if (words.length) out.add(words.join(' '));
  }
  return [...out];
}

/**
 * cmd.exe syntax these checks cannot read the way cmd does: % and ! expansion
 * and ^ escapes change the line before cmd parses it, ( ) and if/for/call/start
 * run commands in places the splitter does not look, plus redirects, line
 * breaks and an unclosed quote. Returns the construct's name, or undefined.
 */
export function cmdUnsure(cmd: string): string | undefined {
  if (/[%!^]/.test(cmd)) return 'cmd.exe expansion or ^ escape';
  if (/[\r\n]/.test(cmd)) return 'a line break';
  if ((cmd.match(/"/g)?.length ?? 0) % 2) return 'an unclosed quote';
  if (/[()]/.test(cmd)) return 'cmd.exe grouping or block';
  if (/[<>]/.test(cmd)) return 'redirect';
  if (cmdParts(cmd).some((p) => cmdNames(cmdCommand(p).name).some((n) => RUNS_OTHERS.has(n)))) return 'a command that runs other commands';
  return undefined;
}

/** Keywords and programs that run a command line of their own, which the checks do not read. */
const RUNS_OTHERS = new Set(['if', 'for', 'call', 'start', 'cmd', 'command', 'powershell', 'pwsh', 'powershell_ise', 'bash', 'sh', 'zsh', 'wsl', 'wscript', 'cscript', 'mshta', 'conhost', 'runas']);

/** The commands of a cmd.exe line: & && | || separate them outside double quotes; single quotes, backslashes and # are plain text to cmd. */
export function cmdParts(cmd: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let quoted = false;
  for (const c of cmd) {
    if (c === '"') quoted = !quoted;
    if (!quoted && (c === '&' || c === '|')) {
      parts.push(cur);
      cur = '';
    } else cur += c;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** One cmd command as its program, as written (a quoted one without its quotes), and the rest: cmd ends a bare name at a space , ; or =. */
function cmdCommand(part: string): { name: string; quoted: boolean; rest: string } {
  const s = part.replace(/^[\s@]+/, '');
  if (s.startsWith('"')) {
    const end = s.indexOf('"', 1);
    return end === -1 ? { name: s.slice(1), quoted: true, rest: '' } : { name: s.slice(1, end), quoted: true, rest: s.slice(end + 1) };
  }
  const name = /^[^\s,;=]*/.exec(s)![0];
  return { name, quoted: false, rest: s.slice(name.length) };
}

/**
 * The names a program may go by for rules, lower case: as written, its file
 * name after a \ or / path, the part before a glued /switch (cmd/c), each with
 * and without .exe/.com/.bat/.cmd. Only for deny, ask and nested-shell checks,
 * never to trust a program: dir.cmd is a script, not dir.
 */
function cmdNames(name: string): string[] {
  const n = name.toLowerCase();
  const forms = [n, n.slice(Math.max(n.lastIndexOf('\\'), n.lastIndexOf('/')) + 1), n.split('/')[0]];
  return [...new Set(forms.flatMap((f) => [f, f.replace(/\.(exe|com|bat|cmd)$/, '')]))].filter(Boolean);
}

/** Every command a cmd line may run, as written and under each name of its program, for deny and ask rules. */
function cmdTargets(cmd: string): string[] {
  return cmdParts(cmd).flatMap((p) => {
    const { name, rest } = cmdCommand(p);
    const args = rest.replace(/"/g, '').replace(/^[\s,;=]+/, '').trim();
    return [p, ...cmdNames(name).map((n) => `${n} ${args}`.trim())];
  });
}

/**
 * cmd's own commands that only read. Built-ins only: cmd runs them before any
 * file, while a program name (where, sort, git) may find a script in the
 * folder first, and Windows programs share names, not flags, with POSIX ones
 * (sort /o writes, date sets the clock).
 */
const CMD_READ_ONLY = new Set(['dir', 'type', 'echo', 'cd', 'chdir', 'ver', 'vol']);

/** True when a cmd line has nothing the checks cannot read and each of its commands is a read-only built-in, written bare. */
function cmdReadOnly(cmd: string): boolean {
  return !cmdUnsure(cmd) && cmdParts(cmd).every((p) => {
    const { name, quoted } = cmdCommand(p);
    // a quoted or suffixed name ("dir", dir.cmd) is looked up as a file, not run as the built-in
    return !quoted && /^[a-z]+$/i.test(name) && CMD_READ_ONLY.has(name.toLowerCase());
  });
}

/** The shell a machine runs commands in: a paired device's from its hello, the hub's own from shell(). */
export function machineShell(machine: unknown): string | undefined {
  const m = machine as { lastInfo?: { shell?: string }; shell?: () => string };
  if (m.lastInfo) return m.lastInfo.shell;
  return typeof m.shell === 'function' ? m.shell() : undefined;
}

/** A call's readOnly as the shell will run it: on cmd.exe the Bash tool's own bash reading can miss a command (echo hi #& del x). */
export function callReadOnly(tool: Tool, input: Record<string, any>, shell: string | undefined): boolean {
  if (tool.name !== 'Bash' || !shell || !isCmd(shell) || typeof input?.command !== 'string') return toolIsReadOnly(tool, input);
  return tool.readOnly !== false && !input.run_in_background && cmdReadOnly(input.command.trim());
}

export interface CheckInput {
  tool: Tool;
  input: Record<string, any>;
  /** Rule content (command, path, domain). */
  content?: string;
  mode: PermissionMode;
  rules: PermissionRules;
  /** Session-scoped grants from "allow for this session". */
  sessionAllow: string[];
  cwd: string;
  home: string;
  /** Directories edits may touch without asking in acceptEdits mode. */
  workspaceRoots: string[];
  /** The shell the command runs in (machineShell). cmd.exe gets its own reading of a Bash command; unset reads it as bash. */
  shell?: string;
}

/** Bash as checkOne needs it, for preview_start's command (no import cycle with tools/bash.ts). */
const BASH_RULES: Tool = { name: 'Bash', description: '', inputSchema: { type: 'object' }, readOnly: false, run: async () => ({ content: '' }) };

/**
 * The verdict for one call. preview_start's command line (launch.json, which
 * the agent can write) is judged by the session's Bash rules too: a Bash deny
 * or ask rule wins, and a Bash allow rule covers it like a preview_start one.
 */
export function checkPermission(c: CheckInput): PermissionCheck {
  const own = checkOne(c);
  if (c.tool.name !== 'preview_start' || !c.content) return own;
  const bash = checkOne({ ...c, tool: BASH_RULES, input: { command: c.content } });
  if (bash.decision === 'deny' || (bash.decision === 'ask' && bash.rule)) return bash;
  return own.decision === 'allow' ? own : bash;
}

function checkOne(c: CheckInput): PermissionCheck {
  const name = c.tool.name;
  // cmd.exe: single quotes, backslashes and # hide nothing, so the bash reading may miss a command
  const cmd = name === 'Bash' && !!c.content && !!c.shell && isCmd(c.shell) ? c.content : undefined;
  const unsure = cmd !== undefined ? cmdUnsure(cmd) : undefined;
  // the Bash tool's own readOnly reads the line as bash; sleep and watch waits are not read-only segments either way
  // (BASH_RULES, preview_start's stand-in, is never read-only)
  const readOnly = cmd !== undefined ? c.tool.readOnly !== false && !c.input?.run_in_background && cmdReadOnly(cmd) : toolIsReadOnly(c.tool, c.input);
  const rules = (list: string[]) => list.map(parseRule).filter((r) => toolMatches(r.tool, name));

  const matchAny = (list: ParsedRule[]): ParsedRule | undefined => {
    if (name === 'Bash' && c.content) {
      // every sub-command must match for allow; any sub-command matching is enough for deny/ask
      return list.find((r) => contentMatches(r, name, c.content, c.cwd, c.home));
    }
    return list.find((r) => contentMatches(r, name, c.content, c.cwd, c.home));
  };

  // deny: any sub-command hit denies, including commands inside $( ) and backticks
  const bashTargets = name === 'Bash' && c.content ? [...new Set([...bashRuleTargets(c.content), ...(cmd !== undefined ? cmdTargets(cmd) : [])])] : [];
  const denyRules = rules(c.rules.deny);
  for (const part of bashTargets) {
    const hit = denyRules.find((r) => contentMatches(r, name, part, c.cwd, c.home));
    if (hit) return { decision: 'deny', reason: `Denied by rule ${hit.raw}`, rule: hit.raw };
  }
  const deny = matchAny(denyRules);
  if (deny) return { decision: 'deny', reason: `Denied by rule ${deny.raw}`, rule: deny.raw };
  // cmd syntax that hides which commands run cannot be cleared against a command deny rule: fail closed
  const unsureDeny = unsure ? denyRules.find((r) => r.content !== undefined) : undefined;
  if (unsureDeny) return { decision: 'deny', reason: `Denied: ${unsure} hides which commands run from rule ${unsureDeny.raw}`, rule: unsureDeny.raw };

  if (c.mode === 'plan' && !readOnly && name !== 'ExitPlanMode') {
    return { decision: 'deny', reason: 'Plan mode is read-only. Present a plan with ExitPlanMode first.' };
  }

  // ask: like deny, any sub-command hit asks
  const askRules = rules(c.rules.ask);
  const ask =
    matchAny(askRules) ?? bashTargets.map((p) => askRules.find((r) => contentMatches(r, name, p, c.cwd, c.home))).find(Boolean) ?? (unsure ? askRules.find((r) => r.content !== undefined) : undefined);
  if (ask) return { decision: 'ask', reason: `Rule ${ask.raw} requires approval`, rule: ask.raw };

  const allowList = rules([...c.rules.allow, ...c.sessionAllow]);
  /** Set when prefix rules matched but the command has constructs they never cover. */
  let gatedReason: string | undefined;
  if (name === 'Bash' && c.content) {
    const whole = c.content.trim();
    const gated = cmd !== undefined ? (unsure ? [unsure] : []) : gatedConstructs(whole);
    // a $(cat <<'EOF' ... EOF) commit message is one word here, so its lines are not sub-commands
    const parts = cmd !== undefined ? cmdParts(whole) : splitBashCommand(maskSafeHeredocs(whole));
    if (gated.length) {
      // only a bare "Bash" rule or a rule naming this exact command covers substitution, redirects and the like;
      // the comparison is literal, so a suggested exact rule covers its command even when it contains *
      const exact = allowList.find((r) => r.content === undefined || r.content === whole);
      if (exact) return { decision: 'allow', reason: `Allowed by rule ${exact.raw}`, rule: exact.raw };
      // name the construct whenever a prefix rule matched any part, so the prompt says why the rule did not apply
      const used = [...new Set(parts.map((p) => allowList.find((r) => contentMatches(r, name, p, c.cwd, c.home))?.raw).filter((r): r is string => !!r))];
      if (used.length) gatedReason = `Needs approval: ${gated.join(', ')} ${gated.length > 1 ? 'are' : 'is'} not covered by ${used.join(', ')}`;
    } else if (parts.length && parts.every((p) => allowList.some((r) => contentMatches(r, name, p, c.cwd, c.home)))) {
      // name the rules that matched, for the Tools view and the audit trail
      const used = [...new Set(parts.map((p) => allowList.find((r) => contentMatches(r, name, p, c.cwd, c.home))!.raw))];
      return { decision: 'allow', reason: `Allowed by rule ${used.join(', ')}`, rule: used[0] };
    }
  } else {
    const allow = matchAny(allowList);
    if (allow) return { decision: 'allow', reason: `Allowed by rule ${allow.raw}`, rule: allow.raw };
  }

  // an untrusted session: nothing but an allow rule, or a reader built for it (MailSearch), lets a call through
  if (c.rules.askReadOnly && !(readOnly && c.tool.untrustedReader)) return { decision: 'ask', reason: gatedReason ?? 'Needs approval: this session reads untrusted input' };
  if (c.mode === 'bypass') return { decision: 'allow', reason: 'Bypass mode' };
  // a fetch can carry data out, so a strict routine fetches only from the domains it lists
  if (readOnly && !(name === 'WebFetch' && c.rules.webFetchNeedsRule)) return { decision: 'allow', reason: 'Read-only tool' };
  if (c.mode === 'acceptEdits' && c.tool.editsFiles) {
    const path = c.content;
    if (!path || c.workspaceRoots.some((root) => !relative(root, path).startsWith('..'))) {
      return { decision: 'allow', reason: 'acceptEdits mode' };
    }
  }
  return { decision: 'ask', reason: gatedReason ?? 'Needs approval' };
}

/** Commands that should never run without a human, regardless of mode. */
const DANGEROUS: RegExp[] = [
  /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)[a-z]*\s+(\/|~|\$HOME|\/\*)(\s|$)/i,
  /\bmkfs(\.\w+)?\b/,
  /\bdd\s+.*\bof=\/dev\/(sd|nvme|hd|vd)/,
  /:\(\)\s*\{\s*:\|:&\s*\};:/,
  /\bchmod\s+-R\s+0?777\s+\/(\s|$)/,
  />\s*\/dev\/(sd|nvme|hd|vd)[a-z]/,
  /\bgit\s+push\s+.*--force\b.*\b(main|master)\b/,
];

const POWER = /^(shutdown|reboot|poweroff|halt)$/;
const WRAPPERS = /^(sudo|doas|nohup|exec|command|nice|time|env|-\S*|\w+=\S*)$/;

/** shutdown, reboot, poweroff or halt run as a command, also inside a quoted remote command (ssh host 'sudo reboot'), never as a mere word in a grep pattern or text. */
function powerCommand(cmd: string, depth = 0): boolean {
  for (const line of [cmd, ...substitutionBodies(cmd)]) {
    for (const words of parseCommand(line).segments) {
      let i = 0;
      while (i < words.length - 1 && WRAPPERS.test(words[i])) i++;
      if (POWER.test(words[i] ?? '') || (words[i] === 'systemctl' && words.slice(i + 1).some((w) => POWER.test(w)))) return true;
      if (depth < 2 && words.some((w, k) => k > i && /\s/.test(w) && powerCommand(w, depth + 1))) return true;
    }
  }
  return false;
}

export function dangerousCommand(cmd: string): string | undefined {
  for (const re of DANGEROUS) if (re.test(cmd)) return re.source;
  if (powerCommand(maskSafeHeredocs(cmd))) return 'shutdown|reboot|poweroff|halt';
  return undefined;
}
