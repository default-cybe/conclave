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

/** True when it took the file. */
export function openAsArtifact(it: MediaItem | undefined): boolean {
  const lang = it && nextOnNow() && previewHosted() ? artifactLang(it.name, it.mediaType) : undefined;
  if (!it || !lang || (!it.src && !it.load)) return false;
  void (async () => {
    try {
      const blob = it.src ? await (await fetch(it.src)).blob() : (await it.load!()).blob;
      // past the render limit the panel shows the source only; read no more than a bit past it
      const code = await (blob.size > RENDER_MAX ? blob.slice(0, RENDER_MAX + 1) : blob).text();
      openPreview({ key: it.key, lang, code, name: it.name });
    } catch (e) {
      toast({ title: `Could not open ${it.name}. ${e instanceof Error ? e.message : String(e)}`, level: 'error' });
    }
  })();
  return true;
}
