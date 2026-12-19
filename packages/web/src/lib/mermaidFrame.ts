/**
 * Mermaid in a sandboxed iframe (public/mermaid-frame.js). Laid out in the
 * page, a diagram's image node or style could load a URL before the SVG is
 * sanitised (the hub allows https: images). The frame has no origin
 * (sandbox="allow-scripts" only) and its own policy allows data: images and
 * no connections, so nothing a fence holds reaches the network. The script is
 * mermaid's single-file build, fetched on the first diagram only.
 */
import mermaidUrl from 'mermaid/dist/mermaid.min.js?url';

const LOAD_MS = 30_000;
const DRAW_MS = 10_000;

let frame: HTMLIFrameElement | undefined;
let ready: Promise<void> | undefined;
let n = 0;
/** Why a diagram did not draw, for the client log: a fixed word, never text from the fence. */
export type DiagramFailure = 'load' | 'timeout' | 'parse' | 'layout' | 'sanitize' | 'decode';
type Answer = { svg?: string; error?: DiagramFailure };
const waiting = new Map<number, (r: Answer) => void>();
let onReady: ((ok: boolean) => void) | undefined;

function listen(e: MessageEvent) {
  if (!frame || e.source !== frame.contentWindow) return;
  const d = e.data as { ready?: boolean; id?: number; svg?: unknown; error?: unknown };
  if (typeof d?.ready === 'boolean') return onReady?.(d.ready);
  const done = typeof d?.id === 'number' ? waiting.get(d.id) : undefined;
  if (!done) return;
  waiting.delete(d.id!);
  // the frame runs the fence's code: only a known word gets through
  done(typeof d.svg === 'string' ? { svg: d.svg } : { error: d.error === 'parse' ? 'parse' : 'layout' });
}

function reset() {
  removeEventListener('message', listen);
  frame?.remove();
  frame = undefined;
  ready = undefined;
  for (const done of waiting.values()) done({ error: 'load' });
  waiting.clear();
}

function start(): Promise<void> {
  const abs = (u: string) => new URL(u, location.href).href;
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', 'allow-scripts');
  f.setAttribute('aria-hidden', 'true');
  f.tabIndex = -1;
  f.title = 'Diagram renderer';
  // laid out (mermaid measures its text) but never seen; display:none would break the measuring
  f.style.cssText = 'position:fixed;left:-10000px;top:0;width:1000px;height:800px;border:0;visibility:hidden;pointer-events:none';
  f.srcdoc =
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${location.origin}; style-src 'unsafe-inline'; img-src data:; font-src data:">` +
    `<script src="${abs(mermaidUrl)}"></script><script src="${abs(`${import.meta.env.BASE_URL}mermaid-frame.js`)}"></script>`;
  frame = f;
  addEventListener('message', listen);
  const p = new Promise<void>((ok, fail) => {
    const t = setTimeout(() => fail(new Error('mermaid did not load')), LOAD_MS);
    onReady = (good) => {
      clearTimeout(t);
      if (good) ok();
      else fail(new Error('mermaid did not load'));
    };
  });
  document.body.appendChild(f);
  return p.catch((e: unknown) => {
    reset();
    throw e;
  });
}

/** Mermaid's SVG for [src], not yet sanitised; throws when mermaid cannot read it or the frame does not answer. */
export async function drawInFrame(src: string, dark: boolean, font: string): Promise<string> {
  ready ??= start();
  await ready.catch(() => {
    throw new Error('Could not draw this diagram', { cause: 'load' satisfies DiagramFailure });
  });
  const id = ++n;
  const r = await new Promise<Answer>((done) => {
    const t = setTimeout(() => {
      // stuck: the next diagram gets a fresh frame
      waiting.delete(id);
      reset();
      done({ error: 'timeout' });
    }, DRAW_MS);
    waiting.set(id, (x) => {
      clearTimeout(t);
      done(x);
    });
    frame!.contentWindow!.postMessage({ id, src, dark, font }, '*');
  });
  if (!r.svg) throw new Error('Could not draw this diagram', { cause: r.error ?? 'layout' });
  return r.svg;
}
