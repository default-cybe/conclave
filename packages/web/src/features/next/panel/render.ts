/**
 * The artifact renderer's pure parts (r7 DESIGN.md 4.3): which files and
 * blocks render, the CSP-first document a sandboxed frame shows, and the
 * page "Open in new window" opens. Generated pages never run as the hub:
 * the frame is `sandbox` without allow-same-origin and loads by srcdoc, so
 * its origin is opaque (no cookies, no storage, no hub token), and the CSP
 * blocks the network. Scripts run only when the owner turns them on, and
 * then only inside that sandbox. test/preview-sandbox.test.ts reads these.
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

const REFRESH = /<meta\b[^>]*http-equiv\s*=\s*["']?\s*refresh[^>]*>/gi;

/**
 * The document the frame shows. The CSP meta is the first thing after the
 * doctype, before any markup of the page (the parser puts the page's <html>
 * and <head> content after it, in the same head).
 */
export function previewDocument(doc: { lang: ArtifactLang; code: string }, scripts: boolean): string {
  const csp = scripts ? `${CSP}; script-src 'unsafe-inline'` : CSP;
  const meta = `<meta http-equiv="Content-Security-Policy" content="${csp}"><meta charset="utf-8"><meta name="referrer" content="no-referrer">`;
  // CSP does not stop a frame navigating itself: a meta refresh would load a remote page with no click
  const body = doc.code.replace(REFRESH, '');
  if (doc.lang === 'svg')
    return `<!doctype html><html><head>${meta}<style>html,body{margin:0;height:100%;background:#fff}body{display:grid;place-items:center;padding:16px;box-sizing:border-box}svg{max-width:100%;max-height:100%;height:auto}</style></head><body>${body}</body></html>`;
  const code = body.replace(/^\uFEFF/, '').trim();
  // the page's own doctype stays first (its rendering mode); comments before it go
  const doctype = /^(?:<!--[\s\S]*?-->\s*)*(<!doctype[^>]*>)/i.exec(code);
  if (doctype) return `${doctype[1]}${meta}${code.slice(doctype[0].length)}`;
  return `<!doctype html>${meta}${code}`;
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

/** Open the page in a window of its own, with no opener. */
export function openInWindow(doc: { lang: ArtifactLang; code: string; name?: string }, scripts: boolean) {
  const url = URL.createObjectURL(new Blob([windowDocument(doc, scripts)], { type: 'text/html' }));
  window.open(url, '_blank', 'noopener,noreferrer');
  // the new window has read it by then
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
