import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { Dialog } from '@/components/ui/Overlay';
import { Input } from '@/components/ui/Field';
import { isObject, pinStructure, validId, type SurfaceState } from '@conclave/core/surface/spec';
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

function PinReview({ controls, state, close }: { controls: SurfaceSession; state: SurfaceState; close(): void }) {
  const [name, setName] = useState(state.spec.title);
  const [changes, setChanges] = useState<Record<string,string>>({});
  const { body, labels } = pinStructure(state, name.trim(), changes);
  const { busy, error } = useStore(controls.store);
  return <Dialog open title="Pin controls" onClose={close} footerRule footer={<>
    <Button onClick={close} disabled={busy}>Cancel</Button>
    <Button variant="solid" disabled={busy || !name.trim() || Object.values(changes).some(v => !v.trim())} onClick={async () => {
      await controls.pin(state, name.trim(), changes);
      if (!controls.store.getState().error) close();
    }}>Save and pin</Button>
  </>}>
    <p className="text-sm">The agent can reuse this structure across eligible sessions without asking again until you unpin it. This does not authorize actions.</p>
    <p className="my-3 text-sm text-fg-2">Remove task details from labels before saving. Current values, files and commands are not saved.</p>
    <label className="block text-sm">Template name<Input className="mt-1 w-full" value={name} maxLength={80} onChange={e => setName(e.target.value)} /></label>
    {Object.entries(labels).map(([key, value]) => <label key={key} className="mt-3 block break-all text-sm text-fg-2">{key}
      <Input className="mt-1 w-full" value={changes[key] ?? value} onChange={e => setChanges({ ...changes, [key]: e.target.value })} />
    </label>)}
    <details className="mt-3 text-sm"><summary className="cursor-pointer py-2">Full saved structure</summary>
      <pre className="whitespace-pre-wrap break-all text-xs">{JSON.stringify(body, null, 2)}</pre>
    </details>
    {error && <p role="alert" className="text-sm text-fault">{error}</p>}
  </Dialog>;
}

export function SurfaceCard({ controls, state }: { controls: SurfaceSession; state: SurfaceState }) {
  const { spec, dataModel, layout } = state;
  const { busy, invoking } = useStore(controls.store);
  const urls = useAssets(controls, state);
  const [review, setReview] = useState<SurfaceState>();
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
      {!spec.html && <Button disabled={disabled} size="sm" onClick={() => setReview(state)}>Pin</Button>}
      {review && <PinReview controls={controls} state={review} close={() => setReview(undefined)} />}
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
