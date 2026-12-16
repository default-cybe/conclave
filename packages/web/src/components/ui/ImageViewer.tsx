/**
 * The media viewer: one full-screen layer for every picture, video, PDF and
 * text file the app shows (your attached pictures, file cards, generated
 * pictures, pictures from tools, the Files tab). A black backdrop, content
 * first; a quiet bar at the top with the name, type and size, then small
 * icons: Download, Copy (pictures), a More menu (Open in new tab, or Open in
 * app in the desktop app; Jump to message) and Close. Escape and a click on the backdrop close it; Left and Right
 * (or a swipe) move between the media of the same conversation. A picture
 * zooms with the wheel or a pinch, a double-click toggles fit and 100%, and a
 * drag pans it when zoomed. Video and audio use the browser's own controls, a
 * PDF its built-in viewer, a text or code file the code highlighter.
 *
 * Every thumbnail is a MediaButton: it keeps its item on its element, so a
 * click gathers the items of the buttons in the same transcript (role=log, or a
 * [data-media-scope]) in page order, without any list kept by hand. Motion follows
 * the app's reduced-motion rule (index.css), focus stays inside while it is
 * open and goes back to the thumbnail after.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { ChevronLeft, ChevronRight, Copy, Download, MoreHorizontal, X } from 'lucide-react';
import { cn } from '@/lib/text';
import { isDesktopApp } from '@/lib/notify';
import { openInApp, saveFile } from '@/lib/saveFile';
import { toast } from '@/store/store';
import { kindWord, opensInTab, sizeWords } from '@/features/files/words';
import { FileView, viewerFor } from './FileView';
import { openAsArtifact } from '@/features/next/panel/open';
import { useEscape, useFocusTrap, useLockScroll } from './Overlay';

export interface MediaItem {
  /** Same media, same key: a picture shown twice on the page is one stop in the viewer. */
  key: string;
  name: string;
  mediaType: string;
  size?: number;
  /** A shared file's title when it says more than its name: under its thumbnail, and first in the viewer's subtitle. */
  caption?: string;
  /** A URL to show it from (data:, blob: or the hub's). */
  src?: string;
  /** Or the bytes, fetched when the viewer needs them (a file card's). */
  load?: () => Promise<{ url: string; blob: Blob }>;
  /** Scrolls the transcript to where it came from (the Files tab); the viewer closes first. */
  jump?: () => void;
}

export type MediaKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'other';

export function mediaKind(mediaType: string, name = ''): MediaKind {
  const v = viewerFor(mediaType, name);
  // markdown, JSON, CSV and code are text the file view draws for its type (FileView.tsx)
  return v === 'image' || v === 'video' || v === 'audio' || v === 'pdf' || v === 'other' ? v : 'text';
}

/** The most of a text file the viewer reads; past it the view says it is cut. */
const TEXT_MAX = 512 * 1024;
/** Past this the text shows plain: highlighting it would freeze the page. */
const HIGHLIGHT_MAX = 160 * 1024;
const ZOOM_MAX = 8;

// ---------------------------------------------------------------------------
// Thumbnails
// ---------------------------------------------------------------------------

const items = new WeakMap<Element, MediaItem>();

/** The media of the buttons in the same scope as `el`, in page order, each once, and where `item` is among them. */
export function galleryOf(el: Element, item: MediaItem): { list: MediaItem[]; at: number } {
  const scope = el.closest('[data-media-scope],[role="log"]') ?? el.ownerDocument.body;
  const list: MediaItem[] = [];
  const seen = new Set<string>();
  let at = -1;
  for (const e of scope.querySelectorAll('[data-media]')) {
    const it = items.get(e);
    if (!it || seen.has(it.key)) continue;
    seen.add(it.key);
    if (it.key === item.key) at = list.length;
    list.push(it);
  }
  return at < 0 ? { list: [item], at: 0 } : { list, at };
}

/** A thumbnail or a View button that opens `item` in the viewer, with the scope's other media a swipe away. */
export function MediaButton({ item, label, className, children }: { item: MediaItem; label: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (ref.current) items.set(ref.current, item);
  });
  return (
    <button ref={ref} type="button" data-media="" aria-label={label} aria-haspopup="dialog" onClick={() => ref.current && openMedia(galleryOf(ref.current, item))} className={cn('tap cursor-zoom-in', className)}>
      {children}
    </button>
  );
}

/** One viewer for the page, in a root of its own: it stays open when the thumbnail that opened it unmounts (a windowed transcript). */
let host: Root | undefined;
let opened = 0;
export function openMedia({ list, at }: { list: MediaItem[]; at: number }) {
  // the Next look renders html, svg and markdown in the right panel
  if (openAsArtifact(list[at])) return;
  if (!host) {
    const el = document.createElement('div');
    document.body.appendChild(el);
    host = createRoot(el);
  }
  const root = host;
  root.render(<MediaViewer key={++opened} items={list} start={at} onClose={() => root.render(null)} />);
}

/** A picture you attached (or any picture by URL), as a thumbnail that opens in the viewer. */
export function ImageThumb({ src, alt = 'Attached image', className, name = 'image' }: { src: string; alt?: string; className?: string; name?: string }) {
  const mediaType = /^data:([^;,]+)/.exec(src)?.[1] ?? 'image/png';
  return (
    <MediaButton item={{ key: src.length > 200 ? `${src.length}:${src.slice(-64)}` : src, name, mediaType, src }} label={`Open ${alt.toLowerCase()} full size`} className="block rounded-[var(--r-2)] p-0">
      <img src={src} alt={alt} className={className} loading="lazy" decoding="async" draggable={false} />
    </MediaButton>
  );
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function blobOf(item: MediaItem): Promise<Blob> {
  if (item.load) return (await item.load()).blob;
  if (!item.src) throw new Error('Nothing to save.');
  return (await fetch(item.src)).blob();
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** The browser's download, or the desktop app saves it to Downloads (lib/saveFile.ts). */
export async function downloadMedia(item: MediaItem) {
  await saveFile(item.name, item.src && !isDesktopApp() ? item.src : await blobOf(item));
}

/** PNG bytes of a picture: the clipboard takes PNG everywhere. */
async function pngOf(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d')!.drawImage(img, 0, 0);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not read the picture.'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

function copyImage(item: MediaItem) {
  const clip = navigator.clipboard;
  if (!clip?.write || typeof ClipboardItem === 'undefined') {
    toast({ title: 'This browser cannot copy pictures. Use Download.', level: 'error' });
    return;
  }
  // the promise goes into the item at once, inside the click, as Safari asks
  clip
    .write([new ClipboardItem({ 'image/png': blobOf(item).then(pngOf) })])
    .then(() => toast({ title: 'Copied the picture', level: 'success' }))
    .catch((e: unknown) => toast({ title: `Could not copy the picture. ${message(e)}`, level: 'error' }));
}

/** Types a new tab shows as themselves and never as a page of the app's origin (no SVG, no HTML). */
function tabSafe(mediaType: string): boolean {
  return opensInTab(mediaType) || /^(video|audio)\//.test(mediaType) || mediaType === 'text/plain';
}

/** A new tab in a browser; in the desktop app, which has no tabs, the default app (desktop open_download). */
async function openOutside(item: MediaItem) {
  // a blob typed as the card says, so it opens as nothing else; a data: URL would be blocked as a top frame
  const blob = new Blob([await blobOf(item)], { type: item.mediaType });
  if (await openInApp(item.name, blob)) return;
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** WebKitGTK, the Linux desktop app's webview, has no PDF viewer: the viewer offers the PDF app instead. */
function noPdfViewer(): boolean {
  return isDesktopApp() && /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
}

// ---------------------------------------------------------------------------
// The viewer
// ---------------------------------------------------------------------------

type Loaded = { key?: string; url?: string; text?: string; cut?: boolean; error?: string };

function useLoaded(item: MediaItem, kind: MediaKind): Loaded {
  const direct = !!item.src && kind !== 'text';
  const [got, setGot] = useState<Loaded>({});
  // tagged with the item, so a step to the next one never draws the last one's bytes for a frame
  const setState = (s: Loaded) => setGot({ ...s, key: item.key });
  useEffect(() => {
    if (direct) return;
    setState({});
    if (direct || kind === 'other') return;
    let alive = true;
    let typed: string | undefined;
    const p = item.load ? item.load() : blobOf(item).then((blob) => ({ url: item.src!, blob }));
    p.then(async ({ url, blob }) => {
      // a PDF known by its name only (shared as octet-stream) would download in the frame: typed, it shows
      if (kind === 'pdf' && blob.type !== 'application/pdf') {
        if (!alive) return;
        typed = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
        return setState({ url: typed });
      }
      if (kind !== 'text') return alive && setState({ url });
      const text = await blob.slice(0, TEXT_MAX).text();
      if (alive) setState({ url, text, cut: blob.size > TEXT_MAX });
    }).catch((e: unknown) => alive && setState({ error: message(e) }));
    return () => {
      alive = false;
      // the typed copy is this view's own URL; the item's URL belongs to its card
      if (typed) URL.revokeObjectURL(typed);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item, kind, direct]);
  if (direct) return { url: item.src };
  return got.key === item.key ? got : {};
}

const BAR_BTN = 'inline-flex size-9 shrink-0 items-center justify-center rounded-full text-white/70 transition-colors duration-[var(--dur-1)] hov:bg-white/10 hov:text-white focus-visible:outline-2 focus-visible:outline-white/70 phone:size-11 [&_svg]:size-[18px] [&_svg]:stroke-[1.75]';

function BarButton({ label, onClick, children, close }: { label: string; onClick: () => void; children: ReactNode; close?: boolean }) {
  return (
    <button type="button" title={label} onClick={onClick} className={BAR_BTN} data-close={close ? '' : undefined}>
      {children}
      <span className="sr-only">{label}</span>
    </button>
  );
}

const SIDE_BTN = 'absolute top-1/2 z-10 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/[0.06] text-white/70 transition-colors duration-[var(--dur-1)] hov:bg-white/15 hov:text-white disabled:opacity-0 focus-visible:outline-2 focus-visible:outline-white/70 phone:hidden [&_svg]:size-5';

export function MediaViewer({ items: list, start, onClose }: { items: MediaItem[]; start: number; onClose: () => void }) {
  const [at, setAt] = useState(start);
  const [more, setMore] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const item = list[at] ?? list[0];
  const kind = mediaKind(item.mediaType, item.name);
  const loaded = useLoaded(item, kind);
  const n = list.length;
  const go = (d: number) => setAt((i) => Math.min(n - 1, Math.max(0, i + d)));
  const goRef = useRef(go);
  goRef.current = go;
  useEscape(true, onClose);
  useFocusTrap(ref, true, { initial: ref });
  useLockScroll(true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      // a focused video, audio or text field keeps its own arrows
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('video,audio,input,textarea,iframe')) return;
      e.preventDefault();
      goRef.current(e.key === 'ArrowRight' ? 1 : -1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const facts = [item.caption ?? '', kindWord(item.mediaType), item.size !== undefined ? sizeWords(item.size) : '', n > 1 ? `${at + 1} of ${n}` : ''].filter(Boolean).join(', ');
  const act = (f: () => Promise<void>) => () => void f().catch((e: unknown) => toast({ title: message(e), level: 'error' }));
  const desktopApp = isDesktopApp();
  // quiet extras behind More: the main bar keeps Download, Copy and Close
  const extras: Array<{ label: string; run: () => void }> = [
    ...(tabSafe(item.mediaType) ? [{ label: desktopApp ? 'Open in app' : 'Open in new tab', run: act(() => openOutside(item)) }] : []),
    ...(item.jump ? [{ label: 'Jump to message', run: () => (onClose(), item.jump!()) }] : []),
  ];

  let body: ReactNode;
  if (loaded.error) body = <p className="text-[14px] text-white/75">Could not load {item.name}. {loaded.error}</p>;
  else if (kind === 'other') body = <p className="text-[14px] text-white/75">No preview for this type of file. Download it to open it.</p>;
  else if (!loaded.url && loaded.text === undefined) body = <p className="text-[14px] text-white/60">Loading</p>;
  else if (kind === 'image') body = <ZoomImage key={item.key} src={loaded.url!} alt={item.name} onSwipe={go} onBackdrop={onClose} />;
  else if (kind === 'video') body = <video key={item.key} src={loaded.url} controls playsInline aria-label={item.name} className="max-h-full max-w-full rounded-[var(--r-2)] bg-black" />;
  else if (kind === 'audio') body = <audio key={item.key} src={loaded.url} controls aria-label={item.name} className="w-[min(520px,100%)]" />;
  else if (kind === 'pdf' && noPdfViewer())
    body = (
      <div className="flex flex-col items-center gap-3 text-center text-[14px] text-white/70">
        <p>This window cannot show PDFs.</p>
        <button type="button" onClick={act(() => openOutside(item))} className="rounded-[var(--r-2)] bg-white/10 px-4 py-2 text-white hov:bg-white/20">
          Open in your PDF app
        </button>
      </div>
    );
  else if (kind === 'pdf') body = <iframe key={item.key} src={loaded.url} title={item.name} className="size-full max-w-[1100px] rounded-[var(--r-2)] border-0 bg-white" />;
  else
    body = (
      <div className="h-full w-full max-w-[1100px] overflow-auto rounded-[var(--r-2)]" data-file-view={viewerFor(item.mediaType, item.name)}>
        <FileView text={loaded.text ?? ''} name={item.name} mediaType={item.mediaType} highlight={(loaded.text?.length ?? 0) <= HIGHLIGHT_MAX} />
        {loaded.cut && <p className="mt-2 text-[12.5px] text-white/60">Showing the first {sizeWords(TEXT_MAX)}. Download it for the rest.</p>}
      </div>
    );

  return createPortal(
    <div ref={ref} role="dialog" aria-modal="true" aria-label={item.name} aria-describedby="media-viewer-facts" tabIndex={-1} data-media-viewer={kind} className="fixed inset-0 z-[80] flex flex-col outline-none">
      {/* the fade sits on each layer, not the root, so the bar and the picture come in together */}
      <div aria-hidden onClick={onClose} className="absolute inset-0 bg-black anim-fade" />
      <div className="relative z-10 flex h-14 anim-fade shrink-0 items-center gap-0.5 bg-black pr-2 pl-4 text-white pt-safe phone:h-auto phone:min-h-14 phone:pr-1">
        <div className="min-w-0 flex-1 pr-2">
          <h2 className="truncate text-[14px] leading-5 font-normal text-white/90">{item.name}</h2>
          <p id="media-viewer-facts" className="truncate text-[12px] leading-4 text-white/45" aria-live="polite">
            {facts}
          </p>
        </div>
        {item.src && !desktopApp ? (
          // a plain anchor: a data: or hub URL downloads where a router Link would navigate; the desktop app saves through lib/saveFile.ts
          <a href={item.src} download={item.name} title="Download" className={BAR_BTN}>
            <Download aria-hidden />
            <span className="sr-only">Download</span>
          </a>
        ) : (
          <BarButton label="Download" onClick={act(() => downloadMedia(item))}>
            <Download aria-hidden />
          </BarButton>
        )}
        {kind === 'image' && (
          <BarButton label="Copy picture" onClick={() => copyImage(item)}>
            <Copy aria-hidden />
          </BarButton>
        )}
        {extras.length > 0 && (
          <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setMore(false)}>
            <button type="button" title="More" aria-haspopup="menu" aria-expanded={more} onClick={() => setMore((x) => !x)} className={BAR_BTN}>
              <MoreHorizontal aria-hidden />
              <span className="sr-only">More</span>
            </button>
            {more && (
              <div role="menu" className="absolute top-full right-0 mt-1 min-w-44 overflow-hidden rounded-[var(--r-2)] border border-white/15 bg-black py-1 anim-pop">
                {extras.map((x) => (
                  <button
                    key={x.label}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMore(false);
                      x.run();
                    }}
                    className="block w-full px-3.5 py-2 text-left text-[13.5px] text-white/85 hov:bg-white/10 phone:py-3 phone:text-[15px]"
                  >
                    {x.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <BarButton label="Close" onClick={onClose} close>
          <X aria-hidden />
        </BarButton>
      </div>
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center p-4 anim-fade phone:p-2"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {body}
        {n > 1 && (
          <>
            <button type="button" aria-label="Previous" title="Previous" disabled={at === 0} onClick={() => go(-1)} className={cn(SIDE_BTN, 'left-3')}>
              <ChevronLeft aria-hidden />
            </button>
            <button type="button" aria-label="Next" title="Next" disabled={at === n - 1} onClick={() => go(1)} className={cn(SIDE_BTN, 'right-3')}>
              <ChevronRight aria-hidden />
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Zoom and pan
// ---------------------------------------------------------------------------

type View = { s: number; x: number; y: number };

/**
 * A picture fitted to the stage. The wheel or a pinch zooms around the
 * pointer, a double-click toggles fit and 100% (twice the fit for a picture
 * smaller than the stage), a drag pans when zoomed. At fit, a sideways swipe
 * moves to the next or previous item and a click beside the picture closes.
 */
function ZoomImage({ src, alt, onSwipe, onBackdrop }: { src: string; alt: string; onSwipe: (d: number) => void; onBackdrop: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [view, setView] = useState<View>({ s: 1, x: 0, y: 0 });
  const [moving, setMoving] = useState(false);
  const cur = useRef(view);
  cur.current = view;
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ x: number; y: number; v: View; dist: number; moved: boolean; bg: boolean } | null>(null);

  const zoomAt = (s: number, cx: number, cy: number) => {
    const r = box.current!.getBoundingClientRect();
    const px = cx - r.left - r.width / 2;
    const py = cy - r.top - r.height / 2;
    const o = cur.current;
    const n = Math.min(ZOOM_MAX, Math.max(1, s));
    setView(n === 1 ? { s: 1, x: 0, y: 0 } : { s: n, x: px - (px - o.x) * (n / o.s), y: py - (py - o.y) * (n / o.s) });
  };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // not passive, so the page under the layer does not zoom or scroll
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(cur.current.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const spread = () => {
    const [a, b] = [...pts.current.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };

  return (
    <div
      ref={box}
      className={cn('absolute inset-0 flex touch-none items-center justify-center overflow-hidden p-4 select-none phone:p-2', view.s > 1 ? (moving ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in')}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        box.current!.setPointerCapture?.(e.pointerId);
        pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const p = pts.current.size === 2 ? spread() : { dist: 0, x: e.clientX, y: e.clientY };
        // where the press began: after capture, pointerup always targets the box
        gesture.current = { x: p.x, y: p.y, v: cur.current, dist: p.dist, moved: pts.current.size > 1, bg: e.target === e.currentTarget };
      }}
      onPointerMove={(e) => {
        const g = gesture.current;
        if (!g || !pts.current.has(e.pointerId)) return;
        pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.current.size === 2) {
          const p = spread();
          setMoving(true);
          zoomAt((g.v.s * p.dist) / (g.dist || 1), p.x, p.y);
          return;
        }
        const dx = e.clientX - g.x;
        const dy = e.clientY - g.y;
        if (Math.hypot(dx, dy) > 4) g.moved = true;
        if (g.v.s > 1 && g.moved) {
          setMoving(true);
          setView({ s: g.v.s, x: g.v.x + dx, y: g.v.y + dy });
        }
      }}
      onPointerUp={(e) => {
        const g = gesture.current;
        pts.current.delete(e.pointerId);
        if (pts.current.size) {
          // one finger left after a pinch: carry on from where the pinch is now
          const [rest] = [...pts.current.values()];
          gesture.current = { x: rest.x, y: rest.y, v: cur.current, dist: 0, moved: true, bg: false };
          return;
        }
        gesture.current = null;
        setMoving(false);
        if (!g) return;
        const dx = e.clientX - g.x;
        const dy = e.clientY - g.y;
        if (g.v.s === 1 && cur.current.s === 1 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) onSwipe(dx < 0 ? 1 : -1);
        // a plain click beside the picture closes, as on the rest of the backdrop
        else if (!g.moved && g.bg && cur.current.s === 1) onBackdrop();
      }}
      onPointerCancel={(e) => {
        pts.current.delete(e.pointerId);
        gesture.current = null;
        setMoving(false);
      }}
      onDoubleClick={(e) => {
        if (cur.current.s > 1) return setView({ s: 1, x: 0, y: 0 });
        const el = img.current;
        const full = el && el.clientWidth ? el.naturalWidth / el.clientWidth : 1;
        zoomAt(full > 1.05 ? full : 2, e.clientX, e.clientY);
      }}
    >
      <img
        ref={img}
        src={src}
        alt={alt}
        draggable={false}
        decoding="async"
        className={cn('max-h-full max-w-full object-contain will-change-transform', !moving && 'transition-transform duration-[var(--dur-2)] ease-[var(--ease)]')}
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }}
      />
    </div>
  );
}
