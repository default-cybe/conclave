import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SkillDef } from '../../src/extensions/types';
import { resolveName } from '../../src/extensions/registry';
import { DEFAULT_SKILL_TOKENS, estimateTokens, matchSkills, skillsSection, words } from '../../src/session/skill-list';
import { buildSystemPrompt } from '../../src/session/prompt';
import { SkillTool } from '../../src/tools/skill';
import { createEngine } from '../../src/engine';
import { fakeHost, makeCtx, text } from '../tools/helpers';

const TOPICS = ['kubernetes', 'postgres', 'react', 'django', 'rust', 'terraform', 'kafka', 'swift', 'flutter', 'graphql'];

/** 500 skills: 480 in five plugins, 20 of the hub's own; descriptions about 200 characters. */
function fakeSkills(): SkillDef[] {
  const out: SkillDef[] = [];
  for (let i = 0; i < 500; i++) {
    const plugin = i < 480 ? `pack${i % 5}` : undefined;
    const topic = TOPICS[i % TOPICS.length];
    const base = `${topic}-helper-${i}`;
    out.push({
      name: plugin ? `${plugin}:${base}` : base,
      description: `Patterns and checks for ${topic} work number ${i}: setup, review, failure modes, and the commands to verify a change. Use when a ${topic} task needs a careful, repeatable method.`,
      dir: `/skills/${base}`,
      path: `/skills/${base}/SKILL.md`,
      source: plugin ? 'plugin' : 'user',
      ...(plugin ? { plugin } : {}),
    });
  }
  out.push({ name: 'pack0:zebra-striping', description: 'Stripe zebra tables in spreadsheets with alternating colors.', dir: '/z', path: '/z/SKILL.md', source: 'plugin', plugin: 'pack0' });
  return out;
}

const described = (section: string, s: SkillDef) => section.includes(`- ${s.name}: ${s.description}`);
const short = (s: SkillDef) => (s.plugin ? s.name.slice(s.plugin.length + 1) : s.name);

describe('skills section budget', () => {
  const skills = fakeSkills();

  test('a small list keeps every description, as before', () => {
    const few = skills.slice(0, 5);
    const out = skillsSection({ skills: few });
    for (const s of few) expect(described(out, s)).toBe(true);
    expect(out).not.toContain('by name only');
  });

  test('500 skills stay under the budget and every name stays in the section', () => {
    const out = skillsSection({ skills, context: 'general-purpose' });
    expect(estimateTokens(skillsSection({ skills, budget: 0 }))).toBeGreaterThan(DEFAULT_SKILL_TOKENS * 4);
    expect(estimateTokens(out)).toBeLessThanOrEqual(DEFAULT_SKILL_TOKENS);
    const lines = out.split('\n');
    for (const s of skills) {
      const groupLine = lines.find((l) => l.startsWith(s.plugin ? `- ${s.plugin}: ` : '- ') && !l.includes(': Patterns'));
      expect(described(out, s) || !!groupLine?.split(/: |, /).includes(short(s))).toBe(true);
    }
    // the hub's own skills keep their descriptions before plugin skills do
    expect(skills.filter((s) => s.source === 'user').some((s) => described(out, s))).toBe(true);
  });

  test("the agent's own skills and keyword matches get descriptions", () => {
    const own = skills[7];
    const out = skillsSection({ skills, wanted: [short(own)], context: 'Please stripe the zebra table colors in my spreadsheet' });
    expect(described(out, own)).toBe(true);
    const zebra = skills.find((s) => s.name === 'pack0:zebra-striping')!;
    expect(matchSkills(skills, 'stripe zebra colors')[0]).toBe(zebra);
    expect(described(out, zebra)).toBe(true);
  });

  test('past the names cap, plugins show as counts with the Skill query hint', () => {
    const out = skillsSection({ skills, budget: 1000 });
    expect(estimateTokens(out)).toBeLessThanOrEqual(1000);
    expect(out).toContain('- pack0: ');
    expect(out).toMatch(/- pack1: \d+ skills/);
    expect(out).toContain('query set to a plugin name');
  });

  test('the Skill tool loads a name-only skill and lists or searches the rest', async () => {
    const out = skillsSection({ skills, context: '' });
    const nameOnly = skills.find((s) => s.plugin === 'pack3' && !described(out, s))!;
    const host = {
      ...fakeHost(),
      async loadSkill(name: string) {
        const s = resolveName(skills, name);
        return s ? { name: s.name, body: `Body of ${s.name}`, dir: s.dir } : undefined;
      },
      async listSkills() {
        return skills;
      },
    };
    const loaded = await SkillTool.run({ skill: nameOnly.name }, makeCtx({ cwd: '/tmp', host: host as never }));
    expect(loaded.isError).toBeFalsy();
    expect(text(loaded)).toContain(`Body of ${nameOnly.name}`);
    const listed = text(await SkillTool.run({ query: 'pack3' }, makeCtx({ cwd: '/tmp', host: host as never })));
    expect(listed).toContain('96 skills in pack3');
    expect(listed).toContain(nameOnly.name);
    const found = text(await SkillTool.run({ query: 'zebra stripes' }, makeCtx({ cwd: '/tmp', host: host as never })));
    expect(found.split('\n')[1]).toContain('pack0:zebra-striping');
    expect((await SkillTool.run({}, makeCtx({ cwd: '/tmp' }))).isError).toBe(true);
  });
});

/** The core skills a large catalog vendors again and again. Made-up text in the style of public skills. */
const CORE: Array<[string, string]> = [
  ['frontend-design', 'Create distinctive, production-grade frontend interfaces with high design quality. Use when building web components, pages, landing pages or dashboards.'],
  ['ui-ux-pro', 'UI/UX design intelligence: styles, color palettes, font pairings, UX guidelines and accessibility checks for web and mobile apps.'],
  ['web-design-guidelines', 'Review web interface code against design guidelines: accessibility, focus states, forms, motion and typography.'],
  ['swiftui-expert', 'Write, review and refactor SwiftUI views with modern state management, navigation and performance on iOS and macOS.'],
  ['code-review', 'Review a pull request or diff for bugs, regressions and missing tests before merge.'],
  ['test-driven-development', 'Use when implementing any feature or bugfix, before writing implementation code: write the failing test first, then make it pass.'],
  ['webapp-testing', 'Test local web apps with a headless browser: verify frontend behavior, capture screenshots and read console logs.'],
  ['systematic-debugging', 'Use when hitting any bug, test failure or unexpected behavior, before proposing fixes: reproduce, isolate, then fix the root cause.'],
  ['ci-pipeline', 'Set up and fix CI pipelines: build, lint and test jobs, caching, and release steps.'],
  ['db-migrations', 'Plan and write DB schema migrations that are safe to roll back, with data backfills.'],
];
const FILLER = ['kubernetes', 'postgres', 'django', 'rust', 'terraform', 'kafka', 'flutter', 'graphql', 'android', 'pandas', 'spark', 'redis'];

/**
 * A large catalog in the shape real installs have: the core skills copied
 * into a personal folder, a project folder and many plugins (some forked
 * with a new description), next to 30 plugins of 15 unrelated skills.
 */
function realisticCatalog(): SkillDef[] {
  const out: SkillDef[] = [];
  const add = (name: string, description: string, source: SkillDef['source'], plugin?: string) =>
    out.push({ name: plugin ? `${plugin}:${name}` : name, description, dir: `/s/${plugin ?? source}/${name}`, path: `/s/${plugin ?? source}/${name}/SKILL.md`, source, ...(plugin ? { plugin } : {}) });
  for (const [n, d] of CORE.slice(0, 4)) add(n, d, 'project');
  for (const [n, d] of CORE) add(n, d, 'claude');
  for (const [n, d] of CORE) add(n, d, 'agents');
  for (let p = 0; p < 8; p++) for (const [n, d] of CORE) add(n, p === 7 ? `${d} Forked with team defaults.` : d, 'plugin', `kit${p}`);
  for (let p = 0; p < 30; p++) {
    for (let i = 0; i < 15; i++) {
      const t = FILLER[(p + i) % FILLER.length];
      add(`${t}-recipe-${p}-${i}`, `Patterns and checks for ${t} number ${i}: setup, failure modes, tuning, and the commands to verify a change. Use when a ${t} job needs a careful, repeatable method.`, 'plugin', `pack${p}`);
    }
  }
  return out;
}

const shortName = (s: SkillDef) => (s.plugin ? s.name.slice(s.plugin.length + 1) : s.name);

describe('skill discovery on a large catalog', () => {
  const cat = realisticCatalog();
  const top = (q: string, n: number) => [...new Set(matchSkills(cat, q).map(shortName))].slice(0, n);

  test('two-letter terms and -ing forms count as words', () => {
    const w = words('Polish the UI/UX, then run QA testing in CI; go to it');
    for (const x of ['ui', 'ux', 'qa', 'test', 'ci', 'polish']) expect(w).toContain(x);
    for (const x of ['to', 'it', 'the']) expect(w).not.toContain(x);
    expect(words('debugging reviewing designing installing')).toEqual(['debug', 'review', 'design', 'install']);
  });

  test('design, SwiftUI, review and test intents find the right skill first', () => {
    expect(top('Polish the UI/UX of the settings page', 1)).toEqual(['ui-ux-pro']);
    expect(top('Build a SwiftUI settings screen', 1)).toEqual(['swiftui-expert']);
    expect(top('Please review my pull request', 1)).toEqual(['code-review']);
    expect(top('web design for a landing page', 2)).toContain('frontend-design');
    expect(top('debugging a failing test', 2)).toContain('systematic-debugging');
    expect(top('dev testing of the web app in a browser', 1)).toEqual(['webapp-testing']);
  });

  test('copies of one skill take one description slot, the agent\'s own copy still shows', () => {
    const out = skillsSection({ skills: cat, context: 'Redesign the UI/UX and web design of the dashboard' });
    expect(estimateTokens(out)).toBeLessThanOrEqual(DEFAULT_SKILL_TOKENS);
    const descs = out.split('\n').filter((l) => l.startsWith('- ') && cat.some((s) => l.endsWith(`: ${s.description}`)));
    const bodies = descs.map((l) => l.slice(l.indexOf(': ') + 2));
    expect(new Set(bodies).size).toBe(bodies.length);
    for (const n of ['ui-ux-pro', 'frontend-design', 'web-design-guidelines']) expect(out).toContain(`- ${n}: `);
    // every skill is still described or listed by name
    const lines = out.split('\n');
    for (const s of cat) {
      const listed = lines.some((l) => (l.startsWith(`- ${s.plugin ?? ''}`) && l.split(/: |, /).includes(s.plugin ? shortName(s) : s.name)) || l.startsWith(`- ${s.name}: `));
      expect(listed).toBe(true);
    }
    const own = cat.find((s) => s.name === 'kit3:swiftui-expert')!;
    expect(described(skillsSection({ skills: cat, wanted: [own.name], context: 'swiftui' }), own)).toBe(true);
  });

  test('identical descriptions share one line when everything fits', () => {
    const few = cat.filter((s) => s.source !== 'plugin' || s.plugin === 'kit0');
    const out = skillsSection({ skills: few, budget: 0 });
    const naive = few.map((s) => `- ${s.name}: ${s.description}`).join('\n');
    expect(out).toContain(`- frontend-design, frontend-design, frontend-design, kit0:frontend-design: ${CORE[0][1]}`);
    expect(out.length).toBeLessThan(naive.length * 0.5);
  });

  test('the head says to load the most relevant skill and to query again when the task changes', () => {
    const out = skillsSection({ skills: cat.slice(0, 3) });
    expect(out).toContain('most relevant skill');
    expect(out).toContain('task changes');
  });

  test('a Skill query shows each copy set once', async () => {
    const host = { ...fakeHost(), async listSkills() { return cat; } };
    const found = text(await SkillTool.run({ query: 'swiftui views' }, makeCtx({ cwd: '/tmp', host: host as never })));
    expect(found.split('\n').filter((l) => l.endsWith(CORE[3][1]))).toHaveLength(1);
    expect(found).toContain('kit6:swiftui-expert');
  });
});

describe('skills section in a session', () => {
  test('matches the first message and is the same on the next turn', async () => {
    const home = mkdtempSync(join(tmpdir(), 'conclave-skill-list-'));
    const claude = mkdtempSync(join(tmpdir(), 'conclave-skill-list-claude-'));
    const saved = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = claude;
    for (let i = 0; i < 300; i++) {
      const dir = join(home, 'skills', `topic-${i}`);
      mkdirSync(dir, { recursive: true });
      const desc = i === 123 ? 'Stripe zebra tables in spreadsheets.' : `Generic method ${i} for routine work with long careful steps, checks and pitfalls to avoid in practice.`;
      writeFileSync(join(dir, 'SKILL.md'), `---\nname: topic-${i}\ndescription: ${desc}\n---\nbody ${i}\n`);
    }
    const engine = await createEngine({ home, noBackground: true, version: 'test' });
    try {
      engine.config.update({ agents: { ...engine.config.get().agents, skillTokens: 1500 } });
      const session = await engine.createSession({ title: 't', cwd: home, agent: 'general-purpose' });
      engine.addMessage(session.id, { role: 'user', kind: 'normal', content: [{ type: 'text', text: '<system-reminder>\nnoise\n</system-reminder>' }, { type: 'text', text: 'Stripe the zebra table please' }] });
      const section = async () => {
        const parts = await engine.systemPromptParts(session, engine.agentFor(session), 'x/y', 'agent', ['Skill', 'Read']);
        return buildSystemPrompt(parts).find((b) => b.text.startsWith('# Skills'))!.text;
      };
      const first = await section();
      expect(first).toContain('- topic-123: Stripe zebra tables in spreadsheets.');
      expect(estimateTokens(first)).toBeLessThanOrEqual(1500);
      engine.addMessage(session.id, { role: 'assistant', kind: 'normal', content: [{ type: 'text', text: 'Done.' }] });
      engine.addMessage(session.id, { role: 'user', kind: 'normal', content: [{ type: 'text', text: 'Now something about kubernetes postgres react' }] });
      expect(await section()).toBe(first);
    } finally {
      await engine.shutdown();
      if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = saved;
      rmSync(home, { recursive: true, force: true });
      rmSync(claude, { recursive: true, force: true });
    }
  }, 30_000);
});
