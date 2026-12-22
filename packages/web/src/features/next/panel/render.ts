/**
 * The artifact renderer's pure parts (r7 DESIGN.md 4.3): which files and
 * blocks render, the CSP-first document a sandboxed frame shows, and the
 * page "Open in new window" opens. Generated pages never run as the hub:
 * the frame is `sandbox` without allow-same-origin, so its origin is opaque
 * (no cookies, no storage, no hub token), and the CSP blocks the network.
 * Scripts run only when the owner turns them on, and then only inside that
 * sandbox: a srcdoc frame inherits the app's CSP (script-src 'self'), so a
 * scripted page loads in public/sandbox.html, which the hub serves with a
 * policy of its own (server/src/static.ts SANDBOX_CSP). test/preview-sandbox.test.ts reads these.
 */

export type ArtifactLang = 'html' | 'svg' | 'markdown';

/** The policy every rendered page starts with: no network, no forms, no base. */
export const CSP = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";

/** The frame's sandbox: never allow-same-origin, top navigation, popups or forms. */
export const sandboxFor = (scripts: boolean): string => (scripts ? 'allow-scripts' : '');

/** Past this a file shows its source only. */
export const RENDER_MAX = 2 * 1024 * 1024;

const ext = (name: string) => (/\.([^./\\]+)$/.exec(name)?.[1] ?? '').toLowerCase();

/** html, svg and markdown files render; the rest keep the media viewer. */
export function artifactLang(name: string, mediaType = ''): ArtifactLang | undefined {
  const e = ext(name);
  if (mediaType === 'text/html' || e === 'html' || e === 'htm') return 'html';
  if (mediaType === 'image/svg+xml' || e === 'svg') return 'svg';
  if (mediaType === 'text/markdown' || mediaType === 'text/x-markdown' || e === 'md' || e === 'markdown') return 'markdown';
  return undefined;
}

/** A fenced markdown block long enough to be a document of its own gets a Preview. */
export const MD_PREVIEW_LINES = 12;
export const isMarkdownLang = (lang: string | undefined) => lang === 'md' || lang === 'markdown';

// the attribute value may be quoted, entity-encoded (&#114;efresh) or both; any meta naming refresh goes
const REFRESH = /<meta\b[^>]*http-equiv[^>]*>/gi;
const isRefresh = (tag: string) => /refresh/i.test(tag.replace(/&#(x?)([0-9a-f]+);?/gi, (_, x: string, n: string) => String.fromCharCode(parseInt(n, x ? 16 : 10))));

/** The page that runs a scripted preview (public/sandbox.html). */
export const SANDBOX_HOST = `${import.meta.env?.BASE_URL ?? '/'}sandbox.html`;

/**
 * The document the frame shows. The CSP meta is the first thing after the
 * doctype, before any markup of the page (the parser puts the page's <html>
 * and <head> content after it, in the same head).
 */
export function previewDocument(doc: { lang: ArtifactLang; code: string }, scripts: boolean): string {
  const csp = scripts ? `${CSP}; script-src 'unsafe-inline'` : CSP;
  const meta = `<meta http-equiv="Content-Security-Policy" content="${csp}"><meta charset="utf-8"><meta name="referrer" content="no-referrer">`;
  // CSP does not stop a frame navigating itself: a meta refresh would load a remote page with no click
  const body = doc.code.replace(REFRESH, (tag) => (isRefresh(tag) ? '' : tag));
  if (doc.lang === 'svg')
    return `<!doctype html><html><head>${meta}<style>html,body{margin:0;height:100%;background:#fff}body{display:grid;place-items:center;padding:16px;box-sizing:border-box}svg{max-width:100%;max-height:100%;height:auto}</style></head><body>${body}</body></html>`;
  const code = body.replace(/^\uFEFF/, '').trim();
  // the page's own doctype stays first (its rendering mode); comments before it go
  const at = afterComments(code);
  const doctype = /^<!doctype[^>]*>/i.exec(code.slice(at));
  if (doctype) return `${doctype[0]}${meta}${code.slice(at + doctype[0].length)}`;
  return `<!doctype html>${meta}${code}`;
}

export interface PageScripts {
  /** Inline scripts: they run once the owner allows scripts, in the sandbox. */
  inline: boolean;
  /** Scripts from an address: the CSP has no script host, so these never load. */
  external: boolean;
}

const JS_TYPE = /^(module|(text|application)\/(java|ecma)script)$/;

/** Which scripts an html page has (a loop over indexOf, not one regex: linear on any input). */
export function pageScripts(code: string): PageScripts {
  const out = { inline: false, external: false };
  // ASCII only: toLowerCase can change the length (İ), and the indexes must match code
  const low = code.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  for (let i = low.indexOf('<script'); i >= 0 && !(out.inline && out.external); i = low.indexOf('<script', i)) {
    const gt = low.indexOf('>', i);
    if (gt < 0) break;
    const attrs = code.slice(i + 7, gt);
    i = gt + 1;
    // <scripts>, <script-x>: not a script tag
    if (attrs && !/^[\s/]/.test(attrs)) continue;
    const end = low.indexOf('</script', i);
    const body = code.slice(i, end < 0 ? code.length : end);
    // unclosed: the rest is its body, and nothing after it is a tag
    i = end < 0 ? low.length : end;
    const type = /(?:^|\s)type\s*=\s*["']?([^"'\s>]*)/i.exec(attrs)?.[1].toLowerCase();
    // json, templates and import maps never run
    if (type && !JS_TYPE.test(type)) continue;
    if (/(?:^|\s)src\s*=/i.test(attrs)) out.external = true;
    else if (body.trim()) out.inline = true;
  }
  return out;
}

/** The scripts line over a page, or undefined. Off with inline scripts, the page may look blank (an empty #app). */
export function scriptsNote(s: PageScripts, scripts: boolean): string | undefined {
  const ext = s.external ? ' Scripts from other addresses never load in a preview.' : '';
  if (scripts) return `Scripts run in a sandbox with no network and no access to Conclave.${ext}`;
  if (s.inline) return `This page uses scripts, which are off, so it may look blank.${ext}`;
  return s.external ? 'This page loads its scripts from other addresses, which never load in a preview, so it may look blank.' : undefined;
}

/** Where the leading comments and whitespace end (a loop, not a regex: no backtracking on many comments). */
function afterComments(code: string): number {
  let i = 0;
  for (;;) {
    while (i < code.length && /\s/.test(code[i])) i++;
    if (!code.startsWith('<!--', i)) return i;
    const end = code.indexOf('-->', i + 4);
    if (end < 0) return i;
    i = end + 3;
  }
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * "Open in new window": a page with no script of its own that holds the
 * same sandboxed frame. The blob URL has the hub's origin, so the generated
 * page never goes in it directly; it sits in the frame's srcdoc, escaped.
 * The outer CSP allows inline script only for the frame (srcdoc inherits
 * the policy) and only when scripts are on.
 */
export function windowDocument(doc: { lang: ArtifactLang; code: string; name?: string }, scripts: boolean): string {
  const csp = scripts ? `${CSP}; script-src 'unsafe-inline'` : CSP;
  const title = attr(doc.name ?? (doc.lang === 'svg' ? 'SVG preview' : 'HTML preview'));
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>${title}</title><style>html,body{margin:0;height:100%;background:#fff}iframe{border:0;width:100%;height:100%;display:block}</style><iframe sandbox="${sandboxFor(scripts)}" referrerpolicy="no-referrer" title="${title}" srcdoc="${attr(previewDocument(doc, scripts))}"></iframe>`;
}

/** Past this a scripted page does not fit a URL fragment; it opens with scripts off. */
const HASH_MAX = 1_500_000;

/** Open the page in a window of its own, with no opener. */
export function openInWindow(doc: { lang: ArtifactLang; code: string; name?: string }, scripts: boolean) {
  const hash = scripts ? encodeURIComponent(previewDocument(doc, true)) : '';
  // srcdoc and blob: documents inherit the app's CSP, which refuses inline scripts
  if (scripts && hash.length <= HASH_MAX) return void window.open(`${SANDBOX_HOST}#${hash}`, '_blank', 'noopener,noreferrer');
  scripts = false;
  const url = URL.createObjectURL(new Blob([windowDocument(doc, scripts)], { type: 'text/html' }));
  window.open(url, '_blank', 'noopener,noreferrer');
  // the new window has read it by then
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
