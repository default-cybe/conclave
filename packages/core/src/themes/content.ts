/**
 * What a theme pack may hold (r8 DESIGN.md 4.1, 4.8): file types, caps, and
 * the content checks for SVG and CSS. Run by the hub on write and by the web
 * again on load. Token based, no DOM: refuse anything that could run script,
 * load from elsewhere or break out of a <style>.
 */

export const CAPS = {
  files: 200,
  file: 4 * 1024 * 1024,
  pack: 10 * 1024 * 1024,
  packs: 50,
  themeJson: 256 * 1024,
  html: 512 * 1024,
  css: 128 * 1024,
  svg: 64 * 1024,
  ratio: 100,
} as const;

const TYPES: Record<string, string> = {
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  css: 'text/css',
  // never text/html from the hub origin: the app fetches it as text for the sandbox
  html: 'text/plain; charset=utf-8',
};

/** A safe relative path inside a pack: no .., no absolute, no backslash, no dotfiles, at most 200 chars. */
export function safePath(p: string): boolean {
  if (!p || p.length > 200 || p.includes('\\') || p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.includes('\0')) return false;
  return p.split('/').every((seg) => seg && seg !== '.' && seg !== '..' && !seg.startsWith('.') && /^[A-Za-z0-9._\[\],-]+$/.test(seg));
}

/** The content type a pack file is served with, or null when the type is not allowed (415). */
export function mimeOf(p: string): string | null {
  if (!safePath(p)) return null;
  if (p === 'theme.json') return 'application/json';
  const base = p.split('/').pop()!;
  if (/^(OFL|LICENSE[A-Za-z0-9._-]*)(\.txt|\.md)?$/.test(base)) return 'text/plain; charset=utf-8';
  return TYPES[base.split('.').pop()!.toLowerCase()] ?? null;
}

/** The size cap of one file. */
export function capOf(p: string): number {
  if (p === 'theme.json') return CAPS.themeJson;
  if (p.endsWith('.html')) return CAPS.html;
  if (p.endsWith('.css')) return CAPS.css;
  if (p.endsWith('.svg')) return CAPS.svg;
  return CAPS.file;
}

/** Why an SVG is refused, or null when it is fine. */
export function checkSvg(text: string): string | null {
  if (text.length > CAPS.svg) return 'is over 64 KB';
  const t = text.toLowerCase();
  // <style> and character references (&#…;) could hide CSS the checks below cannot see
  for (const bad of ['<script', '<style', '<foreignobject', '<iframe', '<embed', '<object', '<!entity', '<!doctype', '@import', 'javascript:', '&#', '\\']) if (t.includes(bad)) return `may not contain ${bad}`;
  if (URL_FUNCS.test(t)) return 'may not use image-set(), image(), src() or similar';
  if (/\son[a-z]+\s*=/.test(t)) return 'may not have on… event attributes';
  for (const m of t.matchAll(/(?:xlink:)?href\s*=\s*["']?\s*([^"'\s>]*)/g)) if (!m[1].startsWith('#')) return 'may only link inside itself (href="#…")';
  for (const m of t.matchAll(/data:([a-z0-9.+/-]*)/g)) if (!/^image\/(png|jpeg|webp)$/.test(m[1])) return 'may only embed data:image/png, jpeg or webp';
  if (/url\(\s*["']?\s*(?!#)/.test(t)) return 'may only use url(#…)';
  return null;
}

/** CSS functions besides url() that take a URL string: refused everywhere. */
const URL_FUNCS = /(^|[^a-z0-9_-])(-[a-z]+-)?(image-set|image|src|cross-fade|element)\s*\(/i;

/**
 * Why the braces, strings or comments of a CSS text are unsafe to nest under
 * the Next root, or null: a '}' that closes a block it did not open, an
 * unclosed block, string or comment would let rules escape the wrapper.
 */
function checkBlocks(text: string): string | null {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) return 'has a comment that is not closed';
      i = end + 1;
    } else if (c === '"' || c === "'") {
      const end = text.indexOf(c, i + 1);
      if (end < 0 || text.slice(i, end).includes('\n')) return 'has a string that is not closed';
      i = end;
    } else if (c === '{') depth++;
    else if (c === '}' && --depth < 0) return 'has a } that closes nothing';
  }
  return depth ? 'has a { that is not closed' : null;
}

/** Why a CSS file is refused, or null. `files` are the pack's paths, for url() targets. */
export function checkCss(text: string, files?: ReadonlySet<string>): string | null {
  if (text.length > CAPS.css) return 'is over 128 KB';
  const t = text.toLowerCase();
  for (const bad of ['@import', '@namespace', 'expression(', 'behavior:', '-moz-binding', 'javascript:', '</style']) if (t.includes(bad)) return `may not contain ${bad}`;
  // a backslash escape could spell any token (ur\l, @\import) or a brace, so none at all
  if (text.includes('\\')) return 'may not use backslashes (CSS escapes)';
  if (URL_FUNCS.test(t)) return 'may not use image-set(), image(), src() or similar; use url(images/…)';
  const blocks = checkBlocks(text);
  if (blocks) return blocks;
  // every url( must be one well-formed url(path) the loop below can check
  const WHOLE = /url\(\s*(["']?)[^"'()\s]*\1\s*\)/iy;
  for (const m of t.matchAll(/url\(/g)) {
    WHOLE.lastIndex = m.index!;
    if (!WHOLE.test(text)) return 'has a url( that is not url(images/…) or url(fonts/…)';
  }
  for (const m of text.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)) {
    const u = m[2];
    if (!safePath(u) || !/^(images|fonts)\//.test(u)) return `url(${u}) must point to a file in images/ or fonts/ of this pack`;
    if (files && !files.has(u)) return `url(${u}) names a file the pack does not have`;
  }
  return null;
}
