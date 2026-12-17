/**
 * A theme pack's own panel (r8 DESIGN.md 4.9): its HTML in the artifact
 * sandbox (public/sandbox.html, sandbox allow-scripts, no same origin, no
 * network), fed read-only data after it says ready. The panel cannot reach
 * the hub, the token or the page; it only gets dataMessage.
 */
import { useEffect, useRef, useState } from 'react';
import type { Session } from '@conclave/core/types';
import type { PanelDef } from '@conclave/core/themes/types';
import { unqualify } from '@conclave/core/themes/resolve';
import { api } from '@/lib/api';
import { resolvedTheme, useUi } from '@/store/ui';
import { previewDocument, sandboxFor, SANDBOX_HOST } from '@/features/next/panel/render';
import { useChatFamilies } from '@/features/conversation/PlanChips';
import { usageUses } from '@/features/next/chat/Limits';
import { dataMessage, panelMessage, themeTokens, type PanelData } from './panel';

function useData(panel: PanelDef, pack: string, session: Session | undefined): PanelData {
  const fams = useChatFamilies(session, session?.model);
  useUi((s) => s.theme); // re-read the tokens when the polarity changes
  const polarity = resolvedTheme();
  const css = getComputedStyle(document.documentElement);
  return {
    panel: { id: panel.id, pack, place: panel.place },
    chat: session
      ? { id: session.id, title: session.title, kind: session.kind === 'chat' ? 'chat' : 'session', mode: String(session.mode), model: { id: session.model, label: session.model.split('/').pop() ?? session.model, ...(session.chat?.thinking ? { effort: String(session.chat.thinking) } : {}) }, running: session.status === 'running' }
      : null,
    usage: usageUses(fams).map((u) => ({ provider: u.vendor, label: u.vendorName, percentLeft: u.left ?? null, resetsAt: u.resetsAt ? new Date(u.resetsAt).toISOString() : null })),
    theme: { polarity, tokens: themeTokens((n) => css.getPropertyValue(n).trim()), font: { ui: css.getPropertyValue('--nx-font-ui').trim() || 'system-ui', size: 14 } },
    locale: navigator.language,
    now: new Date().toISOString().slice(0, 16),
  };
}

export function CustomPanel({ panel, pack, session }: { panel: PanelDef; pack: string; session?: Session }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [height, setHeight] = useState(panel.height ?? 160);
  const data = useData(panel, pack, session);
  const key = JSON.stringify(data);

  useEffect(() => {
    let live = true;
    const { pack: owner, path } = unqualify(panel.file);
    setReady(false);
    api()
      .themeFile(owner, path)
      .then((b) => b.text())
      .then((t) => live && setHtml(previewDocument({ lang: 'html', code: t }, true)), () => live && setFailed(true));
    return () => void (live = false);
  }, [panel.file]);

  useEffect(() => {
    const on = (e: MessageEvent) => {
      const w = ref.current?.contentWindow;
      if (!w || e.source !== w) return;
      if ((e.data as { conclaveSandbox?: string })?.conclaveSandbox === 'ready' && html) return void w.postMessage({ conclaveDoc: html }, '*');
      const m = panelMessage(e.data);
      if (m?.type === 'ready') setReady(true);
      else if (m?.type === 'size' && panel.place === 'home') setHeight(m.height);
    };
    addEventListener('message', on);
    return () => removeEventListener('message', on);
  }, [html, panel.place]);

  // after ready, then on change, at most every 250 ms
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => ref.current?.contentWindow?.postMessage(dataMessage(JSON.parse(key) as PanelData), '*'), 250);
    return () => clearTimeout(t);
  }, [ready, key]);

  if (failed) return <p className="px-3 py-2 text-[13px] text-fg-3">{panel.title} could not load.</p>;
  if (!html) return null;
  return (
    <iframe
      ref={ref}
      title={panel.title}
      sandbox={sandboxFor(true)}
      src={SANDBOX_HOST}
      referrerPolicy="no-referrer"
      className="nx-pack-panel nx-panel-open"
      style={panel.place === 'home' ? { height } : undefined}
    />
  );
}
