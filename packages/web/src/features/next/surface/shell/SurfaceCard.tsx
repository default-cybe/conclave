import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { isObject, validId, type SurfaceState } from '@conclave/core/surface/spec';
import { Button } from '@/components/ui/Button';
import { useHub } from '@/store/store';
import type { SurfaceSession } from './session';

const SurfaceView = lazy(async () => ({ default: (await import('../kit/SurfaceView')).SurfaceView }));

/** Stable across unrelated edits. A run output has its own asset ID and revision. */
function useAssets(controls: SurfaceSession, { spec, dataModel, exports }: SurfaceState) {
  const [urls, set] = useState<Record<string, string>>({});
  const refs = Object.entries(spec.assets ?? {}).map(([id, ref]) => [id, JSON.stringify(ref)]);
  for (const [key, value] of Object.entries(dataModel)) {
    if (spec.fields[key]?.type === 'media' && isObject(value) && validId(value.asset)) refs.push([value.asset, String(value.revision)]);
  }
  for (const { asset, revision } of Object.values(exports ?? {})) {
    if (!refs.some(([id]) => id === asset)) refs.push([asset, String(revision)]);
  }
  const signature = JSON.stringify(refs);
  const key = spec.surfaceId;
  useEffect(() => {
    const urls: string[] = [];
    let closed = false;
    set({});
    for (const [asset] of JSON.parse(signature) as [string, string][]) {
      if (!validId(asset)) continue;
      void controls.asset(key, asset).then(blob => {
        if (closed) return;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        set(prev => ({ ...prev, [asset]: url }));
      }).catch(() => { if (!closed) set(prev => ({ ...prev, [asset]: '' })); });
    }
    return () => { closed = true; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [controls, key, signature]);
  return urls;
}

export function SurfaceCard({ controls, state }: { controls: SurfaceSession; state: SurfaceState }) {
  const { spec, dataModel, layout } = state;
  const { busy, invoking } = useStore(controls.store);
  const urls = useAssets(controls, state);
  const ref = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  const follows = spec.components?.some(c => c.component === 'Progress' && c.follow);
  const tools = useHub(s => follows ? s.tools : undefined);
  const messages = useHub(s => follows ? s.messages[controls.id] : undefined);
  const disabled = busy || !!invoking;
  const hidden = layout?.hidden ?? [];
  const inputs = spec.components?.filter(c => c.label && !c.action && c.id !== 'root');
  return <section ref={ref} aria-label={spec.title} className="my-3 min-w-0 rounded-[var(--r-2)] border border-rule bg-surface-2 p-3 text-sm break-words">
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <h3 className="min-w-0 flex-1 font-medium">{spec.title}</h3>
      {!spec.html && <Button disabled={disabled} size="sm" onClick={() => {
        const name = window.prompt('Pin these controls for reuse by the agent? Name this template:', spec.title)?.trim();
        if (name) void controls.pin(state, name);
      }}>Pin</Button>}
      <Button disabled={disabled} size="sm" variant="quiet" onClick={() => void controls.close(state)}>Close</Button>
    </div>
    {spec.need && <p className="mb-2 text-fg-2">{spec.need}</p>}
    {!!inputs?.length && <details className="mb-2 text-fg-2">
      <summary className="cursor-pointer py-1">Visible controls</summary>
      {inputs.map(c => <label key={c.id} className="flex items-center gap-2 py-1">
        <input type="checkbox" checked={!hidden.includes(c.id)} disabled={disabled} onChange={e => void controls.layout(state, { ...layout, hidden: e.target.checked ? hidden.filter(id => id !== c.id) : [...hidden, c.id] })} />
        {layout?.labels?.[c.id] ?? c.label}
      </label>)}
    </details>}
    {Object.values(urls).includes('') && <p role="alert">Media unavailable. Check the source file.</p>}
    <Suspense fallback={<p role="status">Loading controls…</p>}>
      <SurfaceView spec={spec} initialNumbers={state.initialNumbers} dataModel={dataModel} layout={layout} width={width} readOnly={!!invoking}
        assetUrl={id => urls[id] || undefined} follow={id => messages?.some(m => m.content.some(b => b.type === 'tool_use' && b.id === id)) ? tools?.[id]?.transfer : undefined}
        onCommit={changes => controls.commit(state, changes)} onInvoke={name => controls.invoke(state, name, message => window.confirm(message))} />
    </Suspense>
    {Object.entries(state.exports ?? {}).map(([field, result]) => <div key={field} className="mt-3 border-t border-rule pt-2">
      <p role="status">Exported {field} · revision {result.revision}</p>
      <p className="text-fg-2">{Object.entries(result.settings).map(([k,v]) => `${k}: ${JSON.stringify(v)}`).join(' · ')}</p>
      {urls[result.asset] && <a className="inline-block py-2 underline" href={urls[result.asset]} download={`${spec.surfaceId}-${field}${result.extension}`}>Download {field}{result.extension}</a>}
    </div>)}
    {invoking === spec.surfaceId && <p role="status" className="mt-2 text-fg-2">Applying… Check the chat for approval requests.</p>}
  </section>;
}
