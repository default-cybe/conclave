/**
 * Theme packs on the hub (r8 DESIGN.md 4.4): custom packs are folders in
 * <home>/themes/<id>/, built-ins come from ./builtin and are read-only. Every
 * write is checked whole (theme.json, file types, caps, content, extends)
 * before it lands, and lands by renaming a finished folder over the old one.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BUILTIN_IDS, BUILTIN_PACKS, builtinPack } from './builtin/index';
import { nativeColors } from './color';
import { CAPS, capOf, mimeOf } from './content';
import { resolvePack } from './resolve';
import type { ThemeDetail, ThemeFileInfo, ThemeIssue, ThemeListItem, ThemePack } from './types';
import { validateResolved, validateTheme } from './validate';

export class ThemeError extends Error {
  constructor(
    public status: 400 | 404 | 409 | 413 | 415,
    message: string,
    public errors: ThemeIssue[] = [],
  ) {
    super(message);
  }
}

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

export class ThemeStore {
  readonly dir: string;
  constructor(home: string) {
    this.dir = join(home, 'themes');
  }

  private custom(): string[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir).filter((d) => ID.test(d) && !BUILTIN_IDS.includes(d) && existsSync(join(this.dir, d, 'theme.json')));
  }

  /** A pack's files (custom: from disk; built-in: its theme.json). */
  files(id: string): Map<string, Uint8Array> {
    const b = builtinPack(id);
    if (b) return new Map([['theme.json', new TextEncoder().encode(JSON.stringify(b, null, 2) + '\n')]]);
    const root = join(this.dir, id);
    if (!ID.test(id) || !existsSync(join(root, 'theme.json'))) throw new ThemeError(404, `no theme pack ${id}`);
    const out = new Map<string, Uint8Array>();
    const walk = (rel: string) => {
      for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
        const p = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(p);
        else if (e.isFile()) out.set(p, readFileSync(join(root, p)));
      }
    };
    walk('');
    return out;
  }

  /** theme.json of a pack, parsed; undefined when there is none or it does not parse. */
  load = (id: string): ThemePack | undefined => {
    const b = builtinPack(id);
    if (b) return b;
    try {
      return JSON.parse(readFileSync(join(this.dir, id, 'theme.json'), 'utf8')) as ThemePack;
    } catch {
      return undefined;
    }
  };

  static rev(files: ReadonlyMap<string, Uint8Array>): string {
    const list = [...files].filter(([p]) => p !== 'theme.json').map(([p, b]) => `${p}:${sha(b)}`).sort();
    return sha(`${sha(files.get('theme.json') ?? '')}\n${list.join('\n')}`).slice(0, 12);
  }

  list(): ThemeListItem[] {
    const out: ThemeListItem[] = BUILTIN_PACKS.map((p) => ({ id: p.id, name: p.name, builtin: true, extends: p.extends, rev: ThemeStore.rev(this.files(p.id)), size: 0, files: 1, valid: true }));
    const custom: ThemeListItem[] = [];
    for (const id of this.custom()) {
      const files = this.files(id);
      const theme = this.load(id);
      const d = this.check(id, files);
      custom.push({
        id,
        name: theme?.name ?? id,
        builtin: false,
        extends: theme?.extends,
        rev: ThemeStore.rev(files),
        updatedAt: statSync(join(this.dir, id, 'theme.json')).mtimeMs,
        size: [...files.values()].reduce((a, b) => a + b.length, 0),
        files: files.size,
        valid: !d.errors.length,
        ...(d.errors.length ? { error: `${d.errors[0].path || 'theme.json'}: ${d.errors[0].message}` } : {}),
      });
    }
    return [...out, ...custom.sort((a, b) => a.name.localeCompare(b.name))];
  }

  /** Validate one pack's files (and its chain, with `others` standing in for stored packs). */
  check(id: string, files: ReadonlyMap<string, Uint8Array>, others: (id: string) => ThemePack | undefined = this.load): { theme: ThemePack | null; errors: ThemeIssue[]; warnings: ThemeIssue[]; resolved: ThemeDetail['resolved'] } {
    const issues: ThemeIssue[] = [];
    let theme: ThemePack | null = null;
    const raw = files.get('theme.json');
    if (!raw) issues.push({ path: '', message: 'the pack has no theme.json', severity: 'error' });
    else
      try {
        theme = JSON.parse(new TextDecoder().decode(raw));
      } catch (e) {
        issues.push({ path: '', message: `theme.json is not JSON: ${e instanceof Error ? e.message : e}`, severity: 'error' });
      }
    const texts = new Map<string, string | null>();
    let total = 0;
    for (const [p, b] of files) {
      total += b.length;
      if (!mimeOf(p)) issues.push({ path: `file:${p}`, message: `${p}: this file type is not allowed in a pack`, severity: 'error' });
      else if (b.length > capOf(p)) issues.push({ path: `file:${p}`, message: `${p} is over ${Math.round(capOf(p) / 1024)} KB`, severity: 'error' });
      texts.set(p, /\.(svg|css)$/.test(p) ? new TextDecoder().decode(b) : null);
    }
    if (files.size > CAPS.files) issues.push({ path: '', message: `a pack holds at most ${CAPS.files} files`, severity: 'error' });
    if (total > CAPS.pack) issues.push({ path: '', message: `a pack is at most ${CAPS.pack >> 20} MB`, severity: 'error' });
    let resolved: ThemeDetail['resolved'] = null;
    if (theme) {
      issues.push(...validateTheme(theme, texts));
      if (theme.id !== id && typeof theme.id === 'string') issues.push({ path: '/id', message: `id is ${theme.id} but the pack is stored as ${id}`, severity: 'error' });
      if (!issues.some((i) => i.severity === 'error')) {
        const r = resolvePack(id, (x) => (x === id ? theme! : others(x)));
        issues.push(...r.errors);
        if (r.pack) {
          const more = validateResolved(r.pack);
          issues.push(...more);
          if (!more.some((i) => i.severity === 'error')) resolved = r.pack;
        }
      }
    }
    const errors = issues.filter((i) => i.severity === 'error');
    return { theme, errors, warnings: issues.filter((i) => i.severity === 'warning'), resolved: errors.length ? null : resolved };
  }

  get(id: string): ThemeDetail {
    const files = this.files(id);
    const d = this.check(id, files);
    const info: ThemeFileInfo[] = [...files].map(([path, b]) => ({ path, size: b.length, type: mimeOf(path) ?? 'application/octet-stream', sha256: sha(b) }));
    return {
      theme: d.theme ?? ({ schema: 1, id, name: id } as ThemePack),
      resolved: d.resolved,
      native: d.resolved ? nativeColors(d.resolved as never) : null,
      files: info,
      rev: ThemeStore.rev(files),
      errors: d.errors,
      warnings: d.warnings,
      builtin: BUILTIN_IDS.includes(id),
    };
  }

  /** One file of a pack, with its type; 404 or 415. */
  file(id: string, path: string): { data: Uint8Array; type: string; rev: string } {
    const type = mimeOf(path);
    if (!type) throw new ThemeError(415, 'this file type is not served');
    const files = this.files(id);
    const data = files.get(path);
    if (!data) throw new ThemeError(404, `no file ${path} in ${id}`);
    return { data, type, rev: ThemeStore.rev(files) };
  }

  /** Create or replace a whole custom pack. Throws ThemeError with the issues. */
  put(id: string, files: ReadonlyMap<string, Uint8Array>): ThemeDetail {
    if (!ID.test(id)) throw new ThemeError(400, 'a pack id is lowercase letters, digits and dashes');
    if (BUILTIN_IDS.includes(id)) throw new ThemeError(409, `${id} is built in. Duplicate it first.`);
    if (!existsSync(join(this.dir, id)) && this.custom().length >= CAPS.packs) throw new ThemeError(409, `a hub keeps at most ${CAPS.packs} packs`);
    const d = this.check(id, files);
    if (d.errors.length) throw new ThemeError(files.size > CAPS.files || [...files.values()].reduce((a, b) => a + b.length, 0) > CAPS.pack ? 413 : 400, d.errors[0].message, d.errors);
    mkdirSync(this.dir, { recursive: true });
    const tmp = join(this.dir, `.tmp-${id}-${randomBytes(4).toString('hex')}`);
    const old = join(this.dir, `.old-${id}-${randomBytes(4).toString('hex')}`);
    try {
      for (const [p, b] of files) {
        mkdirSync(dirname(join(tmp, p)), { recursive: true });
        writeFileSync(join(tmp, p), b);
      }
      const dest = join(this.dir, id);
      if (existsSync(dest)) renameSync(dest, old);
      renameSync(tmp, dest);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
      rmSync(old, { recursive: true, force: true });
    }
    return this.get(id);
  }

  /** Change some files: theme.json and/or path to bytes (null deletes). */
  patch(id: string, changes: ReadonlyMap<string, Uint8Array | null>): ThemeDetail {
    if (BUILTIN_IDS.includes(id)) throw new ThemeError(409, `${id} is built in. Duplicate it first.`);
    const files = this.files(id);
    for (const [p, b] of changes) {
      if (b === null) files.delete(p);
      else files.set(p, b);
    }
    return this.put(id, files);
  }

  remove(id: string): void {
    if (BUILTIN_IDS.includes(id)) throw new ThemeError(409, `${id} is built in and cannot be deleted`);
    if (!this.custom().includes(id)) throw new ThemeError(404, `no theme pack ${id}`);
    rmSync(join(this.dir, id), { recursive: true, force: true });
  }

  /** A free id for an import: id, id-2, id-3, ... */
  freeId(id: string): string {
    const taken = new Set([...BUILTIN_IDS, ...this.custom()]);
    if (!taken.has(id)) return id;
    for (let n = 2; ; n++) {
      const c = `${id.slice(0, 36)}-${n}`;
      if (!taken.has(c)) return c;
    }
  }
}
