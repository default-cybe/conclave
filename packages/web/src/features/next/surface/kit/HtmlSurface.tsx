import { useLayoutEffect, useRef, useState } from 'react';
import type { SurfaceSpec } from '@conclave/core/surface/spec';
import { SANDBOX_HOST, previewDocument, sandboxFor } from '../../panel/render';
import { themeTokens } from '../../../../lib/next/theme/panel';
import { bridgeMessage } from './mcpBridge';

export function HtmlSurface({ spec, model, width, disabled, edit }: {
  spec: SurfaceSpec; model: SurfaceSpec['dataModel']; width?: number; disabled: boolean; edit(patch: Record<string, unknown>): void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, resize] = useState(240);
  const [ready, start] = useState(false);
  const current = useRef({ spec, disabled, edit });
  useLayoutEffect(() => { current.current = { spec, disabled, edit }; });
  function post(message: object) {
    frame.current?.contentWindow?.postMessage({ conclaveSurface: { jsonrpc: '2.0', ...message } }, '*');
  }
  useLayoutEffect(() => {
    let phase: 'loading' | 'sent' | 'initialized' | 'active' = 'loading';
    function receive(e: MessageEvent) {
      if (!frame.current?.contentWindow || e.source !== frame.current.contentWindow || e.origin !== 'null') return;
      if (phase === 'loading' && e.data?.conclaveSandbox === 'ready') {
        phase = 'sent';
        const doc = previewDocument({ lang: 'html', code: current.current.spec.html! }, true);
        frame.current.contentWindow.postMessage({ conclaveDoc: doc, surface: true }, '*');
        return;
      }
      const { spec, edit, disabled } = current.current;
      const m = bridgeMessage(e.data?.conclaveSurface, spec.fields);
      if (!m) return;
      if (phase === 'sent' && m.type === 'initialize') {
        phase = 'initialized';
        post({ id: m.id, result: { hostInfo: { name: 'Conclave', version: '1' }, hostCapabilities: {} } });
      } else if (phase === 'initialized' && m.type === 'ready') {
        phase = 'active';
        start(true);
      } else if (phase === 'active' && m.type === 'size') resize(m.height);
      else if (phase === 'active' && m.type === 'edit' && !disabled) {
        edit(Object.fromEntries(m.changes.map(c => [c.field, c.value])));
        if (m.id !== undefined) post({ id: m.id, result: {} });
      }
    }
    window.addEventListener('message', receive);
    return () => {
      window.removeEventListener('message', receive);
      if (phase === 'active') post({ method: 'ui/resource-teardown' });
    };
  }, []);
  const last = useRef('');
  useLayoutEffect(() => {
    if (!ready) return;
    const data = JSON.stringify(model);
    if (last.current !== data) {
      post({ method: last.current ? 'ui/notifications/tool-result' : 'ui/notifications/tool-input', params: { dataModel: model } });
      last.current = data;
    }
  }, [ready, model]);
  useLayoutEffect(() => {
    if (!ready) return;
    const theme = () => {
      const style = getComputedStyle(frame.current!);
      post({ method: 'ui/notifications/host-context-changed', params: { width: width ?? frame.current!.clientWidth, theme: themeTokens(name => style.getPropertyValue(name)) } });
    };
    theme();
    const observer = new MutationObserver(theme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-next-theme'] });
    return () => observer.disconnect();
  }, [ready, width]);
  return <iframe ref={frame} src={SANDBOX_HOST} title={spec.title} sandbox={sandboxFor(true)} referrerPolicy="no-referrer" width="100%" height={height} inert={disabled} />;
}
