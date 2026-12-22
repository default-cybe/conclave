/**
 * An artifact in the Next look's right panel (r7 DESIGN.md 4.3): an html,
 * svg or markdown file or block, rendered, with its source a click away.
 * Html and svg render in render.ts's sandboxed frame; markdown renders here
 * with the app's Markdown (no raw HTML), never in a frame. Toolbar: Preview
 * or Source, Reload, Open in new window, and a menu with Allow scripts,
 * Copy and Download. Scripts are off each time an artifact opens.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, FileCode2, FileText, MoreHorizontal, PenTool, RotateCw, X } from 'lucide-react';
import { useCopy } from '@/lib/hooks';
import { cn } from '@/lib/text';
import { saveFile } from '@/lib/saveFile';
import { sizeWords } from '@/features/files/words';
import { Markdown } from '@/features/chat/Markdown';
import { CodeBlock } from '@/components/ui/Code';
import { Button, IconButton } from '@/components/ui/Button';
import { Segmented } from '@/components/ui/Field';
import { Menu } from '@/components/ui/Overlay';
import type { PreviewDoc } from '@/features/conversation/state';
import { openInWindow, pageScripts, previewDocument, RENDER_MAX, SANDBOX_HOST, sandboxFor, scriptsNote } from './render';
import './panel.css';

const WORD = { html: 'HTML', svg: 'SVG', markdown: 'Markdown' } as const;
const SOURCE_LANG = { html: 'html', svg: 'xml', markdown: 'markdown' } as const;
const TYPE = { html: 'text/html', svg: 'image/svg+xml', markdown: 'text/markdown' } as const;
/** Past this the source shows plain: highlighting would freeze the page (as the media viewer). */
const HIGHLIGHT_MAX = 160 * 1024;

export function artifactTitle(doc: Pick<PreviewDoc, 'name' | 'lang' | 'code'>): string {
  if (doc.name) return doc.name;
  const t = doc.lang === 'html' ? /<title>([^<]{1,80})<\/title>/i.exec(doc.code)?.[1]?.trim() : doc.lang === 'markdown' ? /^#\s+(.{1,80})$/m.exec(doc.code)?.[1]?.trim() : undefined;
  return t || (doc.lang === 'svg' ? 'SVG drawing' : doc.lang === 'markdown' ? 'Markdown' : 'HTML page');
}

export function ArtifactIcon({ lang, className }: { lang: PreviewDoc['lang']; className?: string }) {
  const I = lang === 'svg' ? PenTool : lang === 'markdown' ? FileText : FileCode2;
  return <I aria-hidden strokeWidth={1.75} className={className} />;
}

/**
 * A page with scripts on: public/sandbox.html (its own CSP from the hub) says
 * ready, then gets the document. A srcdoc frame would inherit the app's CSP
 * and refuse every inline script.
 */
export function ScriptFrame({ doc, title }: { doc: string; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const w = ref.current?.contentWindow;
      if (!w || e.source !== w || (e.data as { conclaveSandbox?: string })?.conclaveSandbox !== 'ready') return;
      w.postMessage({ conclaveDoc: doc }, '*');
    };
    addEventListener('message', on);
    return () => removeEventListener('message', on);
  }, [doc]);
  return <iframe ref={ref} title={title} sandbox={sandboxFor(true)} src={SANDBOX_HOST} referrerPolicy="no-referrer" className="absolute inset-0 size-full border-0 bg-white" />;
}

/**
 * A page with scripts off. A link click can still navigate the frame (CSP does not cover navigation):
 * the first load is ours, a second one is somewhere else, so the frame is dropped.
 */
function StaticFrame({ doc, title, sandbox }: { doc: string; title: string; sandbox: string }) {
  const loads = useRef(0);
  const [left, setLeft] = useState(false);
  if (left) return <p className="nx-art-note">This page tried to open another address, so the preview was closed. Reload to show it again.</p>;
  return <iframe title={title} sandbox={sandbox} srcDoc={doc} referrerPolicy="no-referrer" onLoad={() => ++loads.current > 1 && setLeft(true)} className="absolute inset-0 size-full border-0 bg-white" />;
}

export function ArtifactView({ doc, onClose, phone = false }: { doc: PreviewDoc; onClose: () => void; phone?: boolean }) {
  const big = doc.code.length > RENDER_MAX;
  const empty = !doc.code.trim();
  const [view, setView] = useState<'preview' | 'source'>(big || empty ? 'source' : 'preview');
  // scripts belong to one artifact: the next one opens with them off, even on its first render
  const [scriptsFor, setScriptsFor] = useState<string>();
  const [shown, setShown] = useState(doc.key);
  // any switch clears them, so going back to a page does not turn them on again (reset during render: no frame with them on)
  if (shown !== doc.key) {
    setShown(doc.key);
    setScriptsFor(undefined);
  }
  const scripts = scriptsFor === doc.key;
  const setScripts = (on: boolean) => setScriptsFor(on ? doc.key : undefined);
  const [reload, setReload] = useState(0);
  const [copied, copy] = useCopy();
  // a new artifact starts at Preview
  useEffect(() => {
    setView(big || empty ? 'source' : 'preview');
  }, [doc.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const framed = doc.lang !== 'markdown';
  const js = useMemo(() => (doc.lang === 'html' && !big ? pageScripts(doc.code) : { inline: false, external: false }), [doc.lang, doc.code, big]);
  const note = view === 'preview' || scripts ? scriptsNote(js, scripts) : undefined;
  const srcdoc = useMemo(() => (framed && view === 'preview' ? previewDocument(doc, scripts) : ''), [doc, scripts, view, framed]);
  const title = artifactTitle(doc);
  const bytes = useMemo(() => new Blob([doc.code]).size, [doc.code]);
  const btn = phone ? 'touch' : 'md';
  const download = () => void saveFile(doc.name ?? `${title.replace(/[^\w.-]+/g, '-').slice(0, 60) || 'artifact'}.${doc.lang === 'markdown' ? 'md' : doc.lang}`, new Blob([doc.code], { type: TYPE[doc.lang] }));

  return (
    <div className="nx-art flex h-full min-h-0 flex-col" data-artifact={doc.lang}>
      <div className="nx-art-head">
        <span className="nx-art-tile" aria-hidden>
          <ArtifactIcon lang={doc.lang} className="size-[17px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="nx-art-title" title={doc.path ?? title}>
            {title}
          </span>
          <span className="nx-art-sub num">{[WORD[doc.lang], sizeWords(bytes)].join(' · ')}</span>
        </span>
        <Segmented
          size={phone ? 'touch' : 'sm'}
          label="View"
          value={view}
          onChange={setView}
          options={[
            { value: 'preview', label: 'Preview', disabled: big || empty },
            { value: 'source', label: 'Source' },
          ]}
        />
        <span className="nx-art-tools">
          {framed && (
            <>
              <IconButton label="Reload" size={btn} disabled={view !== 'preview'} onClick={() => setReload((n) => n + 1)}>
                <RotateCw />
              </IconButton>
              <IconButton label="Open in new window" size={btn} disabled={big || empty} onClick={() => openInWindow({ ...doc, name: title }, scripts)}>
                <ExternalLink />
              </IconButton>
            </>
          )}
          <Menu
            label="Artifact actions"
            placement="bottom-end"
            width={230}
            trigger={({ ref, props }) => (
              <IconButton ref={ref} label="More" size={btn} {...props}>
                <MoreHorizontal />
              </IconButton>
            )}
            items={[
              ...(doc.lang === 'html' ? [{ label: 'Allow scripts', detail: 'In the sandbox only', checked: scripts, onSelect: () => setScripts(!scripts) }] : []),
              { label: copied ? 'Copied' : 'Copy source', onSelect: () => copy(doc.code) },
              { label: 'Download', onSelect: download },
            ]}
          />
          <IconButton label="Close artifact" size={btn} onClick={onClose}>
            <X />
          </IconButton>
        </span>
      </div>
      {note && (
        <p className="nx-art-note flex items-center gap-3" data-scripts-note>
          <span className="min-w-0 flex-1">{note}</span>
          {/* the same switch as the menu's Allow scripts; it goes once scripts are on */}
          {!scripts && js.inline && (
            <Button variant="outline" size={phone ? 'touch' : 'xs'} onClick={() => setScripts(true)}>
              Allow scripts
            </Button>
          )}
        </p>
      )}
      {(big || empty) && <p className="nx-art-note">{big ? 'Too large to preview. The source is below.' : 'Nothing to preview.'}</p>}
      <div className={cn('nx-art-body', view === 'preview' && framed && 'is-frame')}>
        {view === 'preview' && framed && scripts ? (
          <ScriptFrame key={`${doc.key}:${reload}`} doc={srcdoc} title={`${title}, preview`} />
        ) : view === 'preview' && framed ? (
          <StaticFrame key={`${doc.key}:${scripts ? 's' : 'n'}:${reload}`} title={`${title}, preview`} sandbox={sandboxFor(scripts)} doc={srcdoc} />
        ) : view === 'preview' ? (
          <div className="nx-art-md">
            <Markdown text={doc.code} />
          </div>
        ) : (
          <div className="absolute inset-0 overflow-auto p-3">
            <CodeBlock code={doc.code} lang={doc.code.length > HIGHLIGHT_MAX ? undefined : SOURCE_LANG[doc.lang]} title={title} lineNumbers />
          </div>
        )}
      </div>
      {/* copy feedback for screen readers; the menu closes on select */}
      <span className="sr-only" aria-live="polite">
        {copied ? 'Copied' : ''}
      </span>
      {copied && (
        <span className="nx-art-toast" aria-hidden>
          <Check className="size-3.5" /> Copied
        </span>
      )}
    </div>
  );
}
