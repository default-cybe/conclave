/**
 * Diagrams in chat replies: a ```mermaid fence drawn by mermaid, a ```svg
 * fence drawn as itself. Loaded with import() by conversation/Diagram.tsx on
 * the first such fence, so mermaid and DOMPurify are chunks of their own and
 * never in the main entry. Every SVG, mermaid's too, goes through cleanSvg
 * before it reaches the page.
 */
import createDOMPurify, { type DOMPurify } from 'dompurify';

let purify: DOMPurify | undefined;

/** An url(...) that points anywhere but a fragment of the same SVG (#grad). */
const OUTSIDE_URL = /url\s*\(\s*(?!['"]?\s*#)/i;

function purifier(win: Window & typeof globalThis): DOMPurify {
  const p = createDOMPurify(win);
  // links only to fragments of the same picture: no remote image, stylesheet or javascript: URL
  p.addHook('uponSanitizeAttribute', (_node, data) => {
    const name = data.attrName.toLowerCase();
    if ((name === 'href' || name === 'xlink:href' || name === 'src') && !data.attrValue.trim().startsWith('#')) data.keepAttr = false;
    if (OUTSIDE_URL.test(data.attrValue)) data.keepAttr = false;
  });
  p.addHook('uponSanitizeElement', (node, data) => {
    // a <style> may not fetch: no @import, no url() to a host
    // emptied, not removed: removing a node mid-walk would skip its sibling
    if (data.tagName === 'style' && /@import|url\s*\(\s*(?!['"]?\s*#)/i.test(node.textContent ?? '')) node.textContent = '';
  });
  return p;
}

/**
 * The SVG profile of DOMPurify: no script, no foreignObject, no event
 * handlers, no external references. Null when it is not one <svg> or the
 * browser cannot sanitise (then nothing is drawn: it fails closed).
 */
export function cleanSvg(svg: string, win: Window & typeof globalThis = window): string | null {
  purify ??= purifier(win);
  if (!purify.isSupported) return null;
  const out = purify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ['use'],
    FORBID_TAGS: ['foreignObject', 'script', 'iframe', 'object', 'embed', 'audio', 'video', 'animate', 'set', 'animateMotion', 'animateTransform'],
  });
  return /^\s*<svg[\s>]/i.test(out) && /<\/svg>\s*$/i.test(out) ? out : null;
}

let mermaid: Promise<typeof import('mermaid').default> | undefined;
let n = 0;
/** One render at a time: mermaid.initialize is global, a dark and a light render must not interleave. */
let queue: Promise<unknown> = Promise.resolve();

/** A mermaid fence as a sanitised SVG; throws on a parse error. */
export function renderMermaid(src: string, dark: boolean): Promise<string> {
  const run = async () => {
    mermaid ??= import('mermaid').then((m) => m.default);
    const m = await mermaid;
    m.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      // labels as SVG text, never HTML in a foreignObject
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      suppressErrorRendering: true,
      theme: dark ? 'dark' : 'neutral',
      // the page's font by name, so the picture keeps it in the viewer's <img> too
      // the <img> in the viewer cannot see the page's web fonts: a system sans after it, never the serif/mono default
      fontFamily: `${getComputedStyle(document.body).fontFamily || 'inherit'}, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`,
      // an %%{init}%% line in the fence cannot turn these back
      secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'htmlLabels', 'flowchart', 'themeCSS', 'fontFamily'],
    });
    const { svg } = await m.render(`cv-diagram-${++n}`, src);
    const clean = cleanSvg(svg);
    if (!clean) throw new Error('Could not draw this diagram');
    return clean;
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}
