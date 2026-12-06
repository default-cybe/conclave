/**
 * Files pasted into a message box, the same for every composer.
 *
 * Browsers put a pasted picture in clipboardData.files. WKWebView (the macOS
 * desktop app) often does not: a picture copied in Preview or Photos comes
 * only as an item, often as TIFF, and a screenshot or a file copied in Finder
 * comes with no file at all. So: files, else file items, else (desktop app,
 * and the paste is not plain text) the app reads the clipboard (desktop
 * main.rs paste_files). A copied file comes back as its path and is read
 * through read_dropped like a drop. TIFF (and any picture no model reads)
 * becomes PNG, which every model takes.
 *
 * Chromium on Windows lists a picture only when the clipboard has a DIB
 * (clipboard_win.cc), so a picture copied as "PNG" alone comes empty too: the
 * Windows app asks paste_files. A Chromium browser with a paste that came
 * without file or text reads navigator.clipboard once more (a file item
 * whose getAsFile gave nothing); it sees the same formats, so it cannot
 * rescue a "PNG"-only copy. A copied web picture that left only <img src> in
 * the HTML (Google's "Copy image" at times, any browser): a data: picture is
 * decoded here, an http(s) one is fetched by the page without cookies, which
 * works only when its site allows it (CORS), else a toast says so. The hub
 * does not fetch it for the page: that would let a pasted link make the hub
 * request any address on its own network.
 */
import { desktop, type Desktop } from '@/overlay/desktop';
import { toast } from '@/store/store';
import { droppedFiles, readDropped } from './fileDrop';
import { isModelImage, SNIFF_BYTES, sniffImageType } from '@conclave/core/attachments/image';
import { ATTACHMENTS_MAX_TOTAL_BYTES } from '@conclave/core/attachments/limits';

type Clip = Pick<DataTransfer, 'types' | 'files' | 'items' | 'getData'>;

/** Worth asking the app: no plain text, or the paste names files (Finder adds the names as text). */
export function mayHoldFiles(dt: Clip): boolean {
  const types = Array.from(dt.types ?? []);
  return !types.includes('text/plain') || types.includes('Files') || types.includes('text/uri-list');
}

/** A file's picture type: by its first bytes (core attachments/image.ts), else the type it declares; undefined for no picture. */
export async function pictureType(f: File): Promise<string | undefined> {
  const head = await f.slice(0, SNIFF_BYTES).arrayBuffer().then((b) => new Uint8Array(b), () => new Uint8Array());
  return sniffImageType(head) ?? (f.type.startsWith('image/') ? f.type : undefined);
}

/**
 * A picture no model reads (TIFF from a Mac paste, BMP, HEIC, AVIF, SVG) as
 * PNG, drawn through a canvas; a JPEG, PNG, GIF or WebP, any other file, or a
 * picture the page cannot draw, as it was (the hub then refuses it by name).
 */
export async function asPng(f: File): Promise<File> {
  const type = await pictureType(f);
  if (!type || isModelImage(type)) return f;
  try {
    const bmp = await createImageBitmap(f);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext('2d')?.drawImage(bmp, 0, 0);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    if (!blob) return f;
    return new File([blob], f.name.replace(/\.[^./\\]+$/, '') + '.png', { type: 'image/png' });
  } catch {
    return f;
  }
}

/**
 * The desktop app, whose webview can hand over a picture paste with no file:
 * WKWebView and WebKitGTK for a screenshot, WebView2 for a picture copied
 * only as "PNG". Not Android, whose app has its own box.
 */
export const pasteApp = (ua = navigator.userAgent) => (/Mac OS X|Macintosh|Linux|Windows/.test(ua) && !/Android/.test(ua) ? desktop() : undefined);

type AppPaste = { paths?: string[]; image?: string | null; mime?: string | null };

/** What the app finds on the clipboard: copied files read through read_dropped, or the picture. */
export async function clipboardFiles(app: Desktop): Promise<File[]> {
  const got = await app.invoke<AppPaste>('paste_files').catch(() => undefined);
  if (got?.paths?.length) return readDropped(got.paths, app);
  if (!got?.image || !got.mime) return [];
  const bytes = Uint8Array.from(atob(got.image), (c) => c.charCodeAt(0));
  return [new File([bytes], `pasted.${got.mime.split('/')[1]}`, { type: got.mime })];
}

type Board = Pick<Clipboard, 'read'>;

/** The pictures on the clipboard, through the async Clipboard API (a browser); none when it refuses. */
export async function clipboardImages(board: Board): Promise<File[]> {
  try {
    const out: File[] = [];
    for (const item of await board.read()) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (type) out.push(new File([await item.getType(type)], `pasted.${type.split('/')[1].split('+')[0]}`, { type }));
    }
    return out;
  } catch {
    return [];
  }
}

/** The src of each <img> in pasted HTML, entities in it undone (&amp;), at most 10. */
export function imgSources(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const src = (m[1] ?? m[2] ?? m[3] ?? '').trim().replace(/&amp;/g, '&');
    if (src && out.length < 10) out.push(src);
  }
  return out;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * The pictures behind pasted <img> sources: data: decoded, http(s) fetched
 * without cookies; one the site does not share (CORS), that is no picture or
 * that is too big is left out.
 */
export async function htmlPictures(srcs: string[], get: Fetch = (u, i) => fetch(u, i)): Promise<File[]> {
  const out: File[] = [];
  for (const src of srcs) {
    try {
      const data = /^data:(image\/[\w.+-]+)(;[^,]*)?,(.*)$/is.exec(src);
      if (data) {
        const [, type, params = '', body] = data;
        const bytes = /;base64/i.test(params) ? Uint8Array.from(atob(body.replace(/\s/g, '')), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(body));
        if (bytes.length <= ATTACHMENTS_MAX_TOTAL_BYTES) out.push(new File([bytes], `pasted.${type.split('/')[1].split('+')[0]}`, { type }));
        continue;
      }
      if (!/^https?:\/\//i.test(src)) continue;
      const r = await get(src, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok || Number(r.headers.get('content-length') ?? 0) > ATTACHMENTS_MAX_TOTAL_BYTES) continue;
      const blob = await r.blob();
      const name = decodeURIComponent(new URL(src).pathname.split('/').pop() || '') || 'pasted';
      const type = await pictureType(new File([blob], name, { type: blob.type }));
      if (!type || blob.size > ATTACHMENTS_MAX_TOTAL_BYTES) continue;
      // a name with no extension (a thumbnail URL) gets the picture's, so the box shows it as a picture
      out.push(new File([blob], /\.\w{3,4}$/.test(name) ? name : `${name}.${type.split('/')[1].split('+')[0]}`, { type }));
    } catch {
      // a refused fetch (CORS, offline) or a bad data: URL: that picture is left out
    }
  }
  return out;
}

/**
 * onPaste for a message box: attaches what the paste carries and keeps text
 * pasting as text.
 */
export function onPasteFiles(
  e: { clipboardData: Clip; preventDefault(): void; currentTarget: EventTarget },
  add: (files: File[]) => void,
  app: Desktop | undefined = pasteApp(),
  // Chromium only: Firefox and Safari show their own Paste popup for read()
  board: Board | undefined = /Chrome\//.test(globalThis.navigator?.userAgent ?? '') ? globalThis.navigator?.clipboard : undefined,
  get?: Fetch,
): void {
  const dt = e.clipboardData;
  // the paste's own files: dataTransfer.files, or its file items
  const own = droppedFiles(dt);
  if (own.length) {
    e.preventDefault();
    void Promise.all(own.map(asPng)).then(add);
    return;
  }
  const plain = Array.from(dt.types ?? []).includes('text/plain');
  // the text and HTML are read now: the event's clipboard is gone after the await
  const text = dt.getData('text/plain');
  // a picture copied alone (no text with it): its <img> sources are the last way to it
  const srcs = plain ? [] : imgSources(dt.getData('text/html') ?? '');
  const canRead = typeof board?.read === 'function';
  // a browser asks only when the paste has no text at all: Chromium hands over copied files itself
  const ask = app ? mayHoldFiles(dt) : (canRead && !plain) || srcs.length > 0;
  if (!ask) return;
  const read = (): Promise<File[]> => (app ? clipboardFiles(app) : canRead ? clipboardImages(board!) : Promise.resolve([]));
  const box = e.currentTarget as HTMLTextAreaElement;
  e.preventDefault();
  void read()
    .then((files) => (files.length || !srcs.length ? files : htmlPictures(srcs, get)))
    .then((files) => Promise.all(files.map(asPng)))
    .then((files) => {
      if (files.length) return add(files);
      // nothing to attach: paste the text after all, undoable like a normal paste
      if (text) {
        box.focus?.();
        document.execCommand('insertText', false, text);
      } else if (srcs.length) {
        toast({ title: 'Could not read the copied picture. Save it, then attach it with +.', level: 'error' });
      }
    });
}
