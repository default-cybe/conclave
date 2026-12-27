import type { SkillDef } from '../extensions/types';
import { resolveName } from '../extensions/registry';

/**
 * The skills section of the system prompt, kept under a token budget.
 *
 * Under the budget every skill is listed with its description, as before.
 * Over it, the skills most likely to matter get their descriptions: the
 * agent's own `skills:` list, project and hub (non-plugin) skills, and the
 * skills whose words match the agent's role or the session's first message.
 * Every other skill is listed by name, one line per plugin, and loads by
 * name as before. When even the names do not fit, plugins are listed with
 * counts and the Skill tool's query finds the rest.
 *
 * Copies of one skill (same description, or same name in another plugin or
 * folder) take one description: under the budget they share a line, over it
 * the others stay listed by name.
 *
 * The result depends only on its inputs (no clock, no per-turn data), so a
 * session that passes the same first message gets the same text every turn.
 */

/** Default budget for the section, in estimated tokens (agents.skillTokens). */
export const DEFAULT_SKILL_TOKENS = 6000;

/** Share of the budget the name-only lines may take before plugins are shown as counts. */
const NAMES_SHARE = 0.6;
/** Keyword matches that get a description, at most. */
const MAX_MATCHES = 12;

const HEAD = '# Skills\nBefore starting, use Skill to load the most relevant skill if one fits. When the task changes, search with Skill(query).';

/** Rough token count: about four characters per token for English text. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export interface SkillListInput {
  skills: SkillDef[];
  /** Estimated tokens the section may use; 0 or less lists every description. */
  budget?: number;
  /** The agent's own `skills:` frontmatter list. */
  wanted?: string[];
  /** Text to match skills against: the agent's name and description, the session's first message. */
  context?: string;
}

const line = (s: SkillDef) => `- ${s.name}: ${s.description}`;
const shortOf = (s: Pick<SkillDef, 'name' | 'plugin'>) => (s.plugin && s.name.startsWith(`${s.plugin}:`) ? s.name.slice(s.plugin.length + 1) : s.name);
const descKey = (d: string) => d.trim().replace(/\s+/g, ' ').toLowerCase();
/** Two skills are copies when they share either key. */
const copyKeys = (s: Pick<SkillDef, 'name' | 'description' | 'plugin'>) => [`n:${shortOf(s).toLowerCase()}`, `d:${descKey(s.description)}`];

/** One line per description, in first-seen order: copies with the same description share it as `- a, b: text`. */
export function skillLines(skills: Array<Pick<SkillDef, 'name' | 'description'>>): string[] {
  const groups = new Map<string, { names: string[]; description: string }>();
  for (const s of skills) {
    const g = groups.get(descKey(s.description));
    if (g) g.names.push(s.name);
    else groups.set(descKey(s.description), { names: [s.name], description: s.description });
  }
  return [...groups.values()].map((g) => `- ${g.names.join(', ')}: ${g.description}`);
}

export function skillsSection({ skills, budget = DEFAULT_SKILL_TOKENS, wanted = [], context = '' }: SkillListInput): string {
  const full = `${HEAD}\n${skillLines(skills).join('\n')}`;
  if (budget <= 0 || estimateTokens(full) <= budget) return full;

  const described = new Set<SkillDef>();
  const order: SkillDef[] = [];
  const add = (s: SkillDef | undefined) => {
    if (s && !order.includes(s)) order.push(s);
  };
  const own = new Set<SkillDef>();
  for (const w of wanted) {
    const s = resolveName(skills, w);
    if (s) own.add(s);
    add(s);
  }
  for (const s of skills) if (s.source === 'project') add(s);
  for (const s of distinct(matchSkills(skills, context)).slice(0, MAX_MATCHES)) add(s);
  for (const s of skills) if (s.source !== 'plugin') add(s);
  // a copy of a skill already described stays name-only; the agent's own skills always get theirs
  const seen = new Set<string>();

  let counts = estimateTokens(nameLines(skills, new Set(), false)) > budget * NAMES_SHARE;
  const render = () => {
    const top = skills.filter((s) => described.has(s));
    const rest = nameLines(skills, described, counts);
    return [HEAD, ...top.map(line), ...(rest ? [restIntro(counts), rest] : [])].join('\n');
  };
  for (const s of order) {
    if (!own.has(s) && copyKeys(s).some((k) => seen.has(k))) continue;
    described.add(s);
    if (estimateTokens(render()) > budget) described.delete(s);
    else for (const k of copyKeys(s)) seen.add(k);
  }
  // shortcut: when the described set alone overflows (a huge `skills:` list), names go to counts; fine for real lists
  if (!counts && estimateTokens(render()) > budget) counts = true;
  return render();
}

function restIntro(counts: boolean): string {
  return counts
    ? 'More skills are installed, counted by plugin below. Call the Skill tool with query set to a plugin name to list its skills, or to a few words to find one.'
    : 'More skills, by name only. Load one by its full name (plugin:name, as grouped below) with the Skill tool, or call Skill with query set to a few words to see descriptions.';
}

/** One line per plugin (and one for skills without a plugin), in the order the skills come. */
function nameLines(skills: SkillDef[], described: Set<SkillDef>, counts: boolean): string {
  const groups = new Map<string, string[]>();
  for (const s of skills) {
    if (described.has(s)) continue;
    const key = s.plugin ?? '';
    groups.set(key, [...(groups.get(key) ?? []), shortOf(s)]);
  }
  return [...groups]
    .map(([plugin, names]) => {
      const label = plugin || 'other';
      if (counts) return `- ${label}: ${names.length} skill${names.length === 1 ? '' : 's'}`;
      return plugin ? `- ${plugin}: ${names.join(', ')}` : `- ${names.join(', ')}`;
    })
    .join('\n');
}

const STOP = new Set(
  'the and for with that this from into your you are was were will when what which use using used uses also only then than them they their there here have has had not but can any all each other more most some such very just like make makes made about over under after before while where how why who its our out get got via per one two new add adds see run runs code task tasks work skill skills agent agents user users file files should must need needs want wants does done doing'.split(
    ' ',
  ),
);

/** Two-letter English words; other two-letter terms (ui, ux, qa, ci, db, go) are kept. */
const STOP2 = new Set('am an as at be by do eg he ie if in is it me my no of oh ok on or so to up us we'.split(' '));

/** Lowercase words of two or more letters, a trailing plural s or -ing dropped, stop words out. */
export function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z][a-z0-9+#]+/g) ?? []).map(stem).filter((w) => !STOP.has(w) && !STOP2.has(w));
}

function stem(w: string): string {
  if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  if (w.length < 7 || !w.endsWith('ing')) return w;
  const s = w.slice(0, -3);
  // debugging: debug, but installing: install
  return s.at(-1) === s.at(-2) && !'lsz'.includes(s.at(-1)!) ? s.slice(0, -1) : s;
}

/** The first skill of each copy set (same name past the plugin, or same description), order kept. */
export function distinct<T extends Pick<SkillDef, 'name' | 'description' | 'plugin'>>(skills: T[]): T[] {
  const seen = new Set<string>();
  return skills.filter((s) => {
    const k = copyKeys(s);
    const dup = k.some((x) => seen.has(x));
    for (const x of k) seen.add(x);
    return !dup;
  });
}

/**
 * Skills ranked by how well their name and description match the context:
 * each shared word counts by how rare it is across the skills (IDF), three
 * times over in the name. A skill needs a name word or two description words.
 * A learned skill's results (extensions/learned.ts skillWeight) scale its score.
 */
export function matchSkills(skills: SkillDef[], context: string): SkillDef[] {
  const want = new Set(words(context));
  if (!want.size) return [];
  const docs = skills.map((s) => ({ s, name: new Set(words(s.name.replace(/[-_:]/g, ' '))), desc: new Set(words(s.description)) }));
  const df = new Map<string, number>();
  for (const d of docs) for (const w of new Set([...d.name, ...d.desc])) df.set(w, (df.get(w) ?? 0) + 1);
  const scored: Array<{ s: SkillDef; score: number }> = [];
  for (const d of docs) {
    let score = 0;
    let inName = 0;
    let inDesc = 0;
    for (const w of want) {
      const idf = Math.log(1 + docs.length / (df.get(w) ?? 1));
      if (d.name.has(w)) {
        score += 3 * idf;
        inName++;
      } else if (d.desc.has(w)) {
        score += idf;
        inDesc++;
      }
    }
    if (inName || inDesc >= 2) scored.push({ s: d.s, score: score * (d.s.learned?.weight ?? 1) });
  }
  return scored.sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name)).map((x) => x.s);
}

/** The few skills a message plainly fits: at least two of its words are in the skill's name. */
export function closeMatches(skills: SkillDef[], message: string): SkillDef[] {
  const want = new Set(words(message));
  return matchSkills(skills, message)
    .filter((s) => new Set(words(s.name.replace(/[-_:]/g, ' ')).filter((w) => want.has(w))).size >= 2)
    .slice(0, 3);
}
