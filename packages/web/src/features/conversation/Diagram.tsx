/**
 * A ```mermaid or ```svg fence in a reply, drawn as a picture
 * (lib/diagram.ts, loaded on the first one). The header keeps the language
 * word, a Code toggle and Copy; a click on the picture opens it in the media
 * viewer. Until it is drawn, and when mermaid cannot read it, the fence shows
 * as its code; a broken diagram adds one quiet line under it.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/text';
import { useCopy } from '@/lib/hooks';
import { Swap } from '@/components/motion';
import { MediaButton } from '@/components/ui/ImageViewer';
import { useUi } from '@/store/ui';
import { clientLog } from '@/lib/clientLog';
import type { DiagramFailure } from '@/lib/mermaidFrame';

const FAILURES: readonly DiagramFailure[] = ['load', 'timeout', 'parse', 'layout', 'sanitize', 'decode'];

/** One diagram.failed line in the hub's client log: the kind and a fixed word, never the fence. */
function logFailure(kind: DiagramKind, cause: unknown) {
  clientLog('warn', 'diagram.failed', { kind, code: FAILURES.includes(cause as DiagramFailure) ? (cause as DiagramFailure) : 'layout' });
}

export type DiagramKind = 'mermaid' | 'svg';

/** mermaid, svg, or an xml fence whose first element is <svg>; anything else stays code. */
export function diagramKind(lang: string | undefined, code: string): DiagramKind | undefined {
  if (lang === 'mermaid') return 'mermaid';
  if (lang === 'svg') return 'svg';
  if (lang !== 'xml') return undefined;
  // skip the declaration and comments with indexOf: a regex here backtracks on many comments (CodeQL)
  const skip = (i: number) => {
    while (i < code.length && /\s/.test(code[i]!)) i++;
    return i;
  };
  let i = skip(0);
  if (code.startsWith('<?xml', i)) i = skip(code.indexOf('>', i) + 1);
  while (code.startsWith('<!--', i)) {
    const end = code.indexOf('-->', i + 4);
    if (end < 0) return undefined;
    i = skip(end + 3);
  }
  return /^<svg[\s>]/i.test(code.slice(i, i + 5)) ? 'svg' : undefined;
}

type Drawn = { key: string; svg?: string; failed?: boolean };

const lib = () => import('@/lib/diagram');
/** Drawn pictures by fence and theme: a transcript that scrolls back mounts them again without a redraw. */
const cache = new Map<string, Drawn>();

function useDrawn(kind: DiagramKind, code: string, dark: boolean): Drawn | undefined {
  const key = `${kind}:${dark ? 'd' : 'l'}:${code}`;
  const [got, setGot] = useState<Drawn | undefined>(() => cache.get(key));
  useEffect(() => {
    const hit = cache.get(key);
    if (hit) return setGot(hit);
    let alive = true;
    const done = (d: Drawn) => {
      if (cache.size > 64) cache.delete(cache.keys().next().value!);
      cache.set(key, d);
      if (alive) setGot(d);
    };
    lib()
      .then((d) => {
        if (kind === 'svg') {
          const svg = d.cleanSvg(code);
          return svg ?? Promise.reject(new Error('not an svg', { cause: 'sanitize' }));
        }
        return d.renderMermaid(code, dark);
      })
      .then(
        (svg) => done({ key, svg }),
        (e: unknown) => {
          logFailure(kind, (e as Error | undefined)?.cause);
          done({ key, failed: true });
        },
      );
    return () => {
      alive = false;
    };
  }, [key, kind, code, dark]);
  return got?.key === key ? got : undefined;
}

const rootTag = (svg: string) => /^\s*<svg\b[^>]*>/i.exec(svg)?.[0] ?? '';

/** The picture as a data: URL: an <img> runs no script and loads nothing. */
export function dataUrl(svg: string): string {
  // an image needs the SVG namespace; a hand-written fence often leaves it out
  const tag = rootTag(svg);
  if (tag && !/\sxmlns\s*=/.test(tag)) svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  let s = '';
  for (const b of new TextEncoder().encode(svg)) s += String.fromCharCode(b);
  return `data:image/svg+xml;base64,${btoa(s)}`;
}

/** The drawn width from the root's viewBox, so the <img> is never wider than drawn (mermaid's width is 100%). */
export function naturalWidth(svg: string): number | undefined {
  const vb = /\sviewBox\s*=\s*["']([^"']*)["']/i.exec(rootTag(svg))?.[1]!.trim().split(/[\s,]+/).map(Number);
  return vb?.length === 4 && vb[2]! > 0 ? vb[2] : undefined;
}

function CopyCode({ code }: { code: string }) {
  const [copied, copy] = useCopy();
  return (
    <button
      type="button"
      onClick={() => copy(code)}
      aria-label={copied ? 'Copied' : 'Copy code'}
      className="grid size-[26px] shrink-0 place-items-center rounded-[var(--r-1)] text-fg-3 transition-colors duration-[var(--dur-1)] hov:bg-hover hov:text-fg coarse:size-11"
    >
      <Swap on={copied} off={<Copy className="size-3.5" strokeWidth={1.75} />}>
        <Check className="size-3.5 text-ok" strokeWidth={1.75} />
      </Swap>
    </button>
  );
}

/** `code` is the fence's code block, shown until the picture is drawn, on Code, and when it cannot be drawn. */
export function Diagram({ kind, source, code }: { kind: DiagramKind; source: string; code: ReactNode }) {
  const dark = useUi((s) => s.resolved) === 'dark';
  const drawn = useDrawn(kind, source, dark);
  const [showCode, setShowCode] = useState(false);
  const src = useMemo(() => (drawn?.svg ? dataUrl(drawn.svg) : undefined), [drawn?.svg]);
  // an SVG the browser cannot decode (sanitised but malformed) gets the same fallback as a mermaid error
  const [broken, setBroken] = useState<string>();
  if (drawn?.failed || (src && broken === src))
    return (
      <div data-diagram="failed">
        {code}
        <p className="-mt-1.5 mb-3 text-[12.5px] text-fg-3">Could not draw this diagram</p>
      </div>
    );
  if (!drawn?.svg || !src) return <>{code}</>;
  const word = kind === 'mermaid' ? 'Diagram' : 'Picture';
  return (
    <div data-diagram={kind} className="cv-code my-3 min-w-0 rounded-[var(--r-2)] border border-rule bg-sunk">
      <div className="flex h-8 items-center gap-1 pr-1 pl-3 coarse:h-11">
        <span className="min-w-0 flex-1 truncate text-[12px] text-fg-3">{kind}</span>
        <button
          type="button"
          aria-pressed={showCode}
          onClick={() => setShowCode((v) => !v)}
          className={cn('h-[26px] rounded-[var(--r-1)] px-2 text-[12.5px] font-medium transition-colors duration-[var(--dur-1)] hov:bg-hover hov:text-fg coarse:h-11 coarse:px-3', showCode ? 'bg-hover text-fg' : 'text-fg-2')}
        >
          Code
        </button>
        <CopyCode code={source} />
      </div>
      {showCode ? (
        // the fence's own block without its box and header: this header already has Copy
        <div className="[&>*]:my-0 [&>*]:border-0 [&>*>div:first-child]:hidden [&_pre]:pt-0">{code}</div>
      ) : (
        <MediaButton item={{ key: `diagram:${drawn.key}`, name: kind === 'mermaid' ? 'diagram.svg' : 'picture.svg', mediaType: 'image/svg+xml', src }} label={`Open ${word.toLowerCase()} full size`} className="block w-full px-3 pb-3">
          {/* an <img>, not inline: the SVG's <style> and ids cannot reach the page (cleanSvg too, lib/diagram.ts) */}
          <img src={src} alt={word} onError={() => {
              logFailure(kind, 'decode');
              setBroken(src);
            }} className="mx-auto block h-auto w-full" style={{ maxWidth: naturalWidth(drawn.svg) ?? '100%' }} />
        </MediaButton>
      )}
    </div>
  );
}
