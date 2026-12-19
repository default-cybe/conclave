/**
 * Under the Next look an html, svg or markdown file the media viewer would
 * open goes to the right panel's artifact tab instead (r7 DESIGN.md 4.2),
 * when a page that shows it is mounted. ImageViewer.tsx openMedia asks here.
 */
import type { MediaItem } from '@/components/ui/ImageViewer';
import { nextOnNow } from '@/lib/next/prefs';
import { toast } from '@/store/store';
import { openPreview, previewHosted } from '@/features/conversation/state';
import { artifactLang, RENDER_MAX } from './render';

/** A src as a Blob. A data: URL is decoded here: fetch() of it is a connect-src request, which the hub's CSP refuses ("Failed to fetch"). */
export async function srcBlob(src: string): Promise<Blob> {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(src);
  if (!m) return (await fetch(src)).blob();
  const body = m[2] ? Uint8Array.from(atob(m[3]!), (c) => c.charCodeAt(0)) : decodeURIComponent(m[3]!);
  return new Blob([body], { type: m[1] || 'text/plain' });
}

/** True when it took the file. A chat diagram is not a file: it opens full screen in the viewer, which zooms and pans. */
export function openAsArtifact(it: MediaItem | undefined): boolean {
  if (!it || it.key.startsWith('diagram:')) return false;
  const lang = nextOnNow() && previewHosted() ? artifactLang(it.name, it.mediaType) : undefined;
  if (!lang || (!it.src && !it.load)) return false;
  void (async () => {
    try {
      const blob = it.src ? await srcBlob(it.src) : (await it.load!()).blob;
      // past the render limit the panel shows the source only; read no more than a bit past it
      const code = await (blob.size > RENDER_MAX ? blob.slice(0, RENDER_MAX + 1) : blob).text();
      openPreview({ key: it.key, lang, code, name: it.name });
    } catch (e) {
      toast({ title: `Could not open ${it.name}. ${e instanceof Error ? e.message : String(e)}`, level: 'error' });
    }
  })();
  return true;
}
