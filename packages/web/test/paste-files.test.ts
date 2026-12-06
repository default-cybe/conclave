/**
 * Files pasted into a message box (src/lib/pasteFiles.ts): files, file items
 * only, a TIFF turned into a PNG, and in the macOS desktop app a paste the
 * webview handed over empty, read through paste_files (a picture, or a file
 * copied in Finder read through read_dropped), on Windows too. A browser
 * reads navigator.clipboard for a paste with no text. Plain text still pastes.
 *
 *   bun test packages/web/test/paste-files.test.ts
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { asPng, clipboardImages, htmlPictures, imgSources, mayHoldFiles, onPasteFiles, pasteApp } from '../src/lib/pasteFiles';
import type { Desktop } from '../src/overlay/desktop';

const png = new File(['png'], 'image.png', { type: 'image/png' });
const tiff = new File(['tiff'], 'image.tiff', { type: 'image/tiff' });
const item = (f: File | null, kind = 'file') => ({ kind, type: f?.type ?? 'text/plain', getAsFile: () => f }) as unknown as DataTransferItem;
const clip = (o: { types?: string[]; files?: File[]; items?: DataTransferItem[]; text?: string; html?: string }) =>
  ({ types: o.types ?? [], files: o.files ?? [], items: o.items ?? [], getData: (t: string) => (t === 'text/plain' ? (o.text ?? '') : t === 'text/html' ? (o.html ?? '') : '') }) as unknown as DataTransfer;

const g = globalThis as Record<string, unknown>;
const saved = { createImageBitmap: g.createImageBitmap, document: g.document };
afterEach(() => Object.assign(g, saved));

/** A canvas that "encodes" to a PNG blob, and records insertText. */
function fakeDom() {
  const inserted: string[] = [];
  Object.assign(g, {
    createImageBitmap: async () => ({ width: 2, height: 3 }),
    document: {
      createElement: () => ({ getContext: () => ({ drawImage: () => undefined }), toBlob: (cb: (b: Blob) => void, type: string) => cb(new Blob(['PNG'], { type })) }),
      execCommand: (_: string, __: boolean, text: string) => void inserted.push(text),
    },
  });
  return inserted;
}

/** navigator.clipboard: what read() gives, and how often it was read. */
function board(items: Array<Record<string, Blob>> | Error) {
  const b = {
    reads: 0,
    read: async () => {
      b.reads++;
      if (items instanceof Error) throw items;
      return items.map((m) => ({ types: Object.keys(m), getType: async (t: string) => m[t] }));
    },
  };
  return b as typeof b & Pick<Clipboard, 'read'>;
}

/** fetch for pasted <img> URLs: answers per URL, an Error for a refused one (CORS); records each call. */
function net(answers: Record<string, Response | Error> = {}) {
  const calls: Array<[string, RequestInit]> = [];
  const get = async (url: string, init: RequestInit) => {
    calls.push([url, init]);
    const a = answers[url] ?? new TypeError('Failed to fetch');
    if (a instanceof Error) throw a;
    return a;
  };
  return Object.assign(get, { calls });
}

/** A real PNG signature, so the picture sniffing sees a PNG. */
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1]);
const PNG_B64 = btoa(String.fromCharCode(...PNG_BYTES));

function paste(dt: DataTransfer, app?: Desktop, b?: Pick<Clipboard, 'read'>, get: ReturnType<typeof net> = net()) {
  let prevented = false;
  const got: File[][] = [];
  onPasteFiles({ clipboardData: dt, preventDefault: () => void (prevented = true), currentTarget: { focus: () => undefined } as unknown as EventTarget }, (f) => void got.push(f), app, b, get);
  return { prevented: () => prevented, got, settle: () => new Promise((r) => setTimeout(r, 0)) };
}

function app(answer: unknown, files: Record<string, string> = {}): Desktop & { asked: unknown[] } {
  const asked: unknown[] = [];
  return {
    asked,
    invoke: (async (cmd: string, args?: Record<string, unknown>) => {
      asked.push(cmd);
      if (cmd === 'paste_files') return answer;
      return new TextEncoder().encode(files[String(args?.path)]).buffer;
    }) as Desktop['invoke'],
    listen: (async () => () => undefined) as Desktop['listen'],
  };
}

describe('the paste carries the file', () => {
  test('clipboardData.files', async () => {
    const p = paste(clip({ types: ['Files'], files: [png] }));
    expect(p.prevented()).toBe(true);
    await p.settle();
    expect(p.got).toEqual([[png]]);
  });

  test('items only, with files empty (WKWebView)', async () => {
    const p = paste(clip({ types: ['image/png'], items: [item(png)] }));
    expect(p.prevented()).toBe(true);
    await p.settle();
    expect(p.got[0].map((f) => f.name)).toEqual(['image.png']);
  });

  test('a TIFF (Preview, Photos) becomes a PNG', async () => {
    fakeDom();
    const p = paste(clip({ types: ['image/tiff'], items: [item(tiff)] }));
    await p.settle();
    expect(p.got[0].map((f) => [f.name, f.type])).toEqual([['image.png', 'image/png']]);
  });

  test('a TIFF the page cannot draw stays a TIFF', async () => {
    Object.assign(g, { createImageBitmap: async () => Promise.reject(new Error('no')) });
    expect(await asPng(tiff)).toBe(tiff);
    expect(await asPng(png)).toBe(png);
  });

  test('plain text pastes as text and asks the app nothing', () => {
    const a = app({});
    const p = paste(clip({ types: ['text/plain'], items: [item(null, 'string')], text: 'hi' }), a);
    expect(p.prevented()).toBe(false);
    expect(a.asked).toEqual([]);
    expect(mayHoldFiles(clip({ types: ['text/plain', 'text/uri-list'] }))).toBe(true);
  });

  test('no desktop app: an empty paste is left alone', () => {
    const p = paste(clip({ types: [] }));
    expect(p.prevented()).toBe(false);
  });
});

describe('the paste came empty: the macOS app reads the clipboard', () => {
  test('a screenshot comes back as a picture', async () => {
    const a = app({ paths: [], image: btoa('PNGDATA'), mime: 'image/png' });
    const p = paste(clip({ types: [] }), a);
    expect(p.prevented()).toBe(true);
    await p.settle();
    await p.settle();
    expect(a.asked).toEqual(['paste_files']);
    expect(p.got[0].map((f) => [f.name, f.type, f.size])).toEqual([['pasted.png', 'image/png', 7]]);
  });

  test('a file copied in Finder is read through read_dropped, and its name is not pasted as text', async () => {
    const inserted = fakeDom();
    const a = app({ paths: ['/Users/me/report.pdf'], image: null, mime: null }, { '/Users/me/report.pdf': '%PDF' });
    const p = paste(clip({ types: ['text/plain', 'Files'], text: 'report.pdf' }), a);
    expect(p.prevented()).toBe(true);
    await p.settle();
    await p.settle();
    expect(a.asked).toEqual(['paste_files', 'read_dropped']);
    expect(p.got[0].map((f) => [f.name, f.type])).toEqual([['report.pdf', 'application/pdf']]);
    expect(inserted).toEqual([]);
  });

  test('nothing on the clipboard to attach: the text is pasted after all', async () => {
    const inserted = fakeDom();
    const p = paste(clip({ types: ['text/plain', 'text/uri-list'], text: 'https://x.dev' }), app({ paths: [], image: null, mime: null }));
    await p.settle();
    await p.settle();
    expect(p.got).toEqual([]);
    expect(inserted).toEqual(['https://x.dev']);
  });

  test('the Linux and Windows apps are asked too; Android is not', () => {
    const invoke = (async () => undefined) as Desktop['invoke'];
    const before = g.window;
    g.window = { __TAURI_INTERNALS__: { invoke } };
    try {
      expect(pasteApp('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15')?.invoke).toBe(invoke);
      expect(pasteApp('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15')?.invoke).toBe(invoke);
      expect(pasteApp('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/130.0')?.invoke).toBe(invoke);
      expect(pasteApp('Mozilla/5.0 (Linux; Android 15; Pixel 8a) Chrome/130.0')).toBeUndefined();
    } finally {
      g.window = before;
    }
  });

  test('Windows: a picture copied only as "PNG" (WebView2 lists no file) or as a DIB, made a BMP', async () => {
    const a = app({ paths: [], image: btoa('BMDATA'), mime: 'image/bmp' });
    const b = board([]);
    const p = paste(clip({ types: [] }), a, b);
    expect(p.prevented()).toBe(true);
    await p.settle();
    await p.settle();
    expect(a.asked).toEqual(['paste_files']);
    // the app reads it, not navigator.clipboard (a WebView2 prompt)
    expect(b.reads).toBe(0);
    expect(p.got[0].map((f) => [f.name, f.type])).toEqual([['pasted.bmp', 'image/bmp']]);
  });

  test('an older app without paste_files: the text is pasted', async () => {
    const inserted = fakeDom();
    const old = { invoke: (async () => Promise.reject('unknown command')) as Desktop['invoke'], listen: (async () => () => undefined) as Desktop['listen'] };
    const p = paste(clip({ types: ['text/plain', 'Files'], text: 'a.txt' }), old);
    await p.settle();
    await p.settle();
    expect(inserted).toEqual(['a.txt']);
  });
});

describe('the paste came empty in a browser: navigator.clipboard', () => {
  const pic = new Blob(['PNG'], { type: 'image/png' });

  test('a picture the event did not carry is attached', async () => {
    const b = board([{ 'text/html': new Blob(['<img>']), 'image/png': pic }]);
    const p = paste(clip({ types: ['text/html'], html: '<img src="https://x.dev/a.png">' }), undefined, b);
    expect(p.prevented()).toBe(true);
    // read inside the paste event, before any await: Chromium grants clipboard-read only there
    expect(b.reads).toBe(1);
    await p.settle();
    await p.settle();
    expect(p.got[0].map((f) => [f.name, f.type, f.size])).toEqual([['pasted.png', 'image/png', 3]]);
  });

  test('only <img src> in the HTML and the site refuses the fetch (CORS): nothing pasted', async () => {
    const inserted = fakeDom();
    const get = net();
    const p = paste(clip({ types: ['text/html'], html: '<img src="https://x.dev/a.png">' }), undefined, board([{ 'text/html': new Blob(['<img>']) }]), get);
    expect(p.prevented()).toBe(true);
    for (let i = 0; i < 4; i++) await p.settle();
    expect(get.calls.map(([u]) => u)).toEqual(['https://x.dev/a.png']);
    expect(p.got).toEqual([]);
    expect(inserted).toEqual([]);
  });

  test('read() gave nothing, the site shares the picture: it is fetched without cookies', async () => {
    const url = 'https://encrypted-tbn0.gstatic.com/images?q=tbn:abc&amp;s=10';
    const real = 'https://encrypted-tbn0.gstatic.com/images?q=tbn:abc&s=10';
    const get = net({ [real]: new Response(PNG_BYTES, { headers: { 'content-type': 'image/png' } }) });
    const p = paste(clip({ types: ['text/html'], html: `<meta charset="utf-8"><img src="${url}" alt="cat">` }), undefined, board([]), get);
    for (let i = 0; i < 6; i++) await p.settle();
    expect(get.calls).toEqual([[real, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' }]]);
    expect(p.got[0].map((f) => [f.name, f.type])).toEqual([['images.png', 'image/png']]);
  });

  test('read() refused: no picture, no throw', async () => {
    expect(await clipboardImages(board(new Error('NotAllowedError')))).toEqual([]);
  });

  test('text, or text with HTML (a snippet), pastes as text and reads no clipboard', () => {
    const b = board([{ 'image/png': pic }]);
    for (const dt of [clip({ types: ['text/plain'], text: 'hi' }), clip({ types: ['text/plain', 'text/html'], text: 'hi', html: '<p>hi <img src="x"></p>' }), clip({ types: ['text/plain', 'text/uri-list'], text: 'https://x.dev' })]) {
      expect(paste(dt, undefined, b).prevented()).toBe(false);
    }
    expect(b.reads).toBe(0);
  });
});

/** What each browser's "Copy image" and a screenshot paste hand the page. */
describe('browser paste shapes', () => {
  test('Chrome and Edge "Copy image": the PNG file with HTML beside it, attached without a fetch or a clipboard read', async () => {
    const b = board([{ 'image/png': new Blob(['x']) }]);
    const get = net();
    const p = paste(clip({ types: ['text/html', 'Files'], files: [png], items: [item(png)], html: '<img src="https://x.dev/a.png">' }), undefined, b, get);
    expect(p.prevented()).toBe(true);
    await p.settle();
    expect(p.got).toEqual([[png]]);
    expect(b.reads).toBe(0);
    expect(get.calls).toEqual([]);
  });

  test('Firefox "Copy Image": file plus text/x-moz-url and HTML', async () => {
    const p = paste(clip({ types: ['text/x-moz-url', 'text/html', 'Files'], files: [png], html: '<img src="https://x.dev/a.png">' }), undefined, undefined);
    await p.settle();
    expect(p.got).toEqual([[png]]);
  });

  test('Safari, a screenshot or a Snipping Tool snip: image/png as an item only', async () => {
    const p = paste(clip({ types: ['image/png'], items: [item(png)] }), undefined, undefined);
    await p.settle();
    expect(p.got[0]).toEqual([png]);
  });

  test('several files at once (Finder or Explorer copy in a browser)', async () => {
    const jpg = new File(['j'], 'b.jpg', { type: 'image/jpeg' });
    const p = paste(clip({ types: ['Files'], files: [png, jpg] }));
    await p.settle();
    expect(p.got[0].map((f) => f.name)).toEqual(['image.png', 'b.jpg']);
  });

  test('Firefox or Safari, HTML only with a data: picture: decoded here, nothing fetched', async () => {
    const get = net();
    const p = paste(clip({ types: ['text/html'], html: `<img alt=x src='data:image/png;base64,${PNG_B64}'>` }), undefined, undefined, get);
    expect(p.prevented()).toBe(true);
    for (let i = 0; i < 4; i++) await p.settle();
    expect(get.calls).toEqual([]);
    expect(p.got[0].map((f) => [f.name, f.type, f.size])).toEqual([['pasted.png', 'image/png', PNG_BYTES.length]]);
  });

  test('Firefox or Safari, HTML only with an http picture: fetched (no clipboard read there)', async () => {
    const get = net({ 'https://x.dev/cat.jpg': new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]), { headers: { 'content-type': 'image/jpeg' } }) });
    const p = paste(clip({ types: ['text/html'], html: '<img src=https://x.dev/cat.jpg>' }), undefined, undefined, get);
    for (let i = 0; i < 6; i++) await p.settle();
    expect(p.got[0].map((f) => [f.name, f.type])).toEqual([['cat.jpg', 'image/jpeg']]);
  });

  test('desktop app found nothing on the clipboard: the HTML picture is the fallback', async () => {
    const a = app({ paths: [], image: null, mime: null });
    const p = paste(clip({ types: ['text/html'], html: `<img src="data:image/png;base64,${PNG_B64}">` }), a);
    for (let i = 0; i < 6; i++) await p.settle();
    expect(a.asked).toEqual(['paste_files']);
    expect(p.got[0].map((f) => f.name)).toEqual(['pasted.png']);
  });
});

describe('pasted <img> sources', () => {
  test('quotes, no quotes, entities, at most 10, none in text', () => {
    expect(imgSources(`<p><img class=a src="https://a/x.png?a=1&amp;b=2"> <IMG SRC='data:image/gif;base64,R0lG'> <img data-src="n" src=https://b/y.webp></p>`)).toEqual(['https://a/x.png?a=1&b=2', 'data:image/gif;base64,R0lG', 'https://b/y.webp']);
    expect(imgSources('<img data-src="only-lazy">')).toEqual([]);
    expect(imgSources('img src="x"')).toEqual([]);
    expect(imgSources('<img src=a>'.repeat(12))).toHaveLength(10);
  });

  test('no picture behind it, a non-http scheme, a bad data: URL, an error status: left out', async () => {
    const get = net({ 'https://x.dev/page': new Response('<html>', { headers: { 'content-type': 'text/html' } }), 'https://x.dev/404.png': new Response('no', { status: 404 }) });
    expect(await htmlPictures(['https://x.dev/page', 'https://x.dev/404.png', 'file:///etc/passwd', 'javascript:alert(1)', 'data:image/png;base64,%%%'], get)).toEqual([]);
    expect(get.calls.map(([u]) => u)).toEqual(['https://x.dev/page', 'https://x.dev/404.png']);
  });
});
