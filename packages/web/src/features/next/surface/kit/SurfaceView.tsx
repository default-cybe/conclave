import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isObject, validId, validateSurface, type SurfaceSpec } from '@conclave/core/surface/spec';
import { changesFor, display, keyOf, records, resolve, type Part, type SurfaceViewProps } from './bindings';
import { registry } from './registry';
import { HtmlSurface } from './HtmlSurface';
import './kit.css';

export type { SurfaceViewProps } from './bindings';

export function SurfaceView(props: SurfaceViewProps) {
  const result = useMemo(() => validateSurface({ ...props.spec, dataModel: props.dataModel }), [props.spec, props.dataModel]);
  if (!result.ok) return <p role="alert">Cannot display controls: invalid surface at {result.errors[0].path}.</p>;
  return <Draft key={result.spec.surfaceId} {...props} spec={result.spec} />;
}

type Model = SurfaceSpec['dataModel'];
function Draft({ spec, dataModel, initialNumbers, readOnly, onCommit, onInvoke, width, layout, assetUrl, follow }: SurfaceViewProps) {
  const [local, setLocal] = useState<Model>({});
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<Model>({});
  const original = useRef<Model>({});
  const history = useRef<Model[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const drag = useRef(false);
  // Keep the shell closure (and revision) from pointer down or the first keystroke.
  const started = useRef<typeof onCommit | undefined>(undefined);
  const sending = useRef(Promise.resolve(true));
  const clocks = useMemo(() => new Map<string, Set<HTMLMediaElement>>(), []);
  const alive = useRef(false);
  const disabled = !!readOnly || busy;
  const model = { ...dataModel, ...local };
  const latest = useRef({ spec, readOnly, flush });
  useLayoutEffect(() => {
    latest.current = { spec, readOnly, flush };
    alive.current = true;
    return () => { alive.current = false; };
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  // A snapshot supersedes echoed values, not a gesture still in progress.
  useLayoutEffect(() => {
    if (readOnly || (Object.keys(pending.current).length && !changesFor(spec.fields, pending.current))) {
      clearTimeout(timer.current);
      pending.current = {};
      original.current = {};
      started.current = undefined;
      drag.current = false;
    }
    setLocal(pending.current);
  }, [dataModel, readOnly, spec]);

  function edit(values: Model) {
    if (disabled || !alive.current) return;
    const patch = { ...pending.current, ...values };
    if (!changesFor(spec.fields, patch)) return setError('Check the value or size of this edit.');
    setError('');
    for (const key of Object.keys(values)) if (!Object.hasOwn(original.current, key)) original.current[key] = model[key];
    started.current ??= onCommit;
    pending.current = patch;
    setLocal(prev => ({ ...prev, ...patch }));
    clearTimeout(timer.current);
    if (!drag.current) timer.current = setTimeout(() => latest.current.flush(), 150);
  }
  function flush(undo = false) {
    clearTimeout(timer.current);
    const patch = pending.current;
    const commit = started.current ?? onCommit;
    started.current = undefined;
    if (!Object.keys(patch).length) return sending.current;
    const changes = changesFor(spec.fields, patch);
    if (disabled || !changes || !validateSurface({ ...spec, dataModel: { ...model, ...patch } }).ok) {
      setError('Edit rejected. Check the current controls.');
      return Promise.resolve(false);
    }
    pending.current = {};
    if (!undo) {
      history.current = [...history.current.slice(-19), original.current];
    }
    original.current = {};
    setNotice(`${undo ? 'Undid' : 'Changed'} ${Object.keys(patch).join(', ')}`);
    sending.current = sending.current.then(async () => {
      if (!alive.current || latest.current.readOnly || !changesFor(latest.current.spec.fields, patch)) return false;
      await commit(changes);
      return true;
    }).catch(() => { if (alive.current) setError('Could not save changes. Refresh before applying.'); return false; });
    return sending.current;
  }
  async function invoke(name: string) {
    if (disabled || error || !validId(name) || !spec.actions?.[name]) return;
    setBusy(true);
    try {
      if (await flush() && alive.current && !latest.current.readOnly && latest.current.spec.actions?.[name]) await onInvoke(name);
    } catch { setError('Action failed. Check the surface before trying again.'); }
    finally { if (alive.current) setBusy(false); }
  }

  const byId = new Map(spec.components?.map(c => [c.id, c]));
  const order = new Map(layout?.order?.map((id, i) => [id, i]));
  const rank = (id: string) => order.get(id) ?? Infinity;
  const labelOf = (id: string) => layout?.labels?.[id] || display(resolve(byId.get(id)!, model).label);
  let budget = 2000; // Nested record templates can otherwise multiply the catalog limits.
  function render(id: string, locked: boolean, primary = false): ReactNode {
    if (--budget < 0 || layout?.hidden?.includes(id)) return null;
    const c = byId.get(id)!;
    if (c.visibleWhen && model[keyOf(c.visibleWhen)!] !== c.visibleWhen.equals) return null;
    const p: Part['p'] = resolve(c, model);
    const label = labelOf(id);
    const off = locked || !!p.disabled;
    const binding = (prop: string) => keyOf((isObject(c.adjust) ? c.adjust[prop] : undefined) ?? c[prop]);
    const field = (prop: string) => spec.fields[binding(prop) ?? ''];
    p.neutral ??= initialNumbers?.[binding('value') ?? ''];
    const children: Part['children'] = [];
    if (Array.isArray(c.children)) {
      for (const child of [...c.children].sort((a, b) => rank(a) - rank(b))) {
        const view = render(child, off, child === p.primaryId);
        if (view) children.push({ id: child, label: p.labels?.[c.children.indexOf(child)] || labelOf(child) || child, view });
      }
    } else if (c.children) {
      const { path, componentId } = c.children;
      const f = spec.fields[path.slice(1)];
      if (f.type === 'records') for (const row of records(model[path.slice(1)])) {
        if (budget < 1) break;
        const key = display(row[f.key]);
        const view = render(componentId, off);
        if (view) children.push({ id: key, label: key, view: <div key={key}><strong>{display(row.label ?? row.title ?? key)}</strong>{view}</div> });
      }
    }
    const action = c.action?.event.name;
    p.intent = (action && spec.actions?.[action]?.intent) || (primary ? 'primary' : undefined);
    const View = registry[c.component];
    return <div key={id} data-kit={c.component} data-part={id}>
      <View component={c} p={p} label={label} narrow={(width ?? 360) < 540} disabled={off} field={field} follow={follow} clocks={clocks}
        change={(prop, value) => { const field = binding(prop); if (!off && field) edit({ [field]: value }); }}
        asset={prop => {
          const source = p[prop];
          const key = isObject(source) ? source.asset : source;
          const url = validId(key) ? assetUrl(key) : undefined;
          return url?.startsWith('blob:') ? url : undefined;
        }} invoke={() => { if (action && !off) void invoke(action); }} children={children} />
      {p.help && <small>{p.help}</small>}
    </div>;
  }
  const content = spec.html ? <>
    <HtmlSurface key={spec.html} spec={spec} model={model} width={width} disabled={disabled} edit={edit} />
    <div className="sk-row">{Object.entries(spec.actions ?? {}).map(([name, a]) => <button key={name} type="button" disabled={disabled} data-intent={a.intent} onClick={() => invoke(name)}>{a.label}</button>)}</div>
  </> : render('root', disabled);
  function release() {
    if (!drag.current) return;
    drag.current = false;
    void flush();
  }
  return <div className="nx-kit" onPointerDownCapture={e => {
    if ((e.target as Element).closest('input[type=range],[role=slider]')) { started.current ??= onCommit; drag.current = true; clearTimeout(timer.current); }
  }} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
    onKeyDown={e => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) void flush(); }}>
    {content}
    {budget < 1 && <p role="alert">Too many repeated controls. Narrow the records.</p>}
    {error && <p role="alert">{error} <button type="button" disabled={disabled} onClick={() => {
      clearTimeout(timer.current);
      pending.current = {};
      original.current = {};
      started.current = undefined;
      setLocal({});
      setError('');
    }}>Discard edits</button></p>}
    <span className="sr-only" aria-live="polite">{notice}</span>
    {history.current.length > 0 && !readOnly && <button type="button" disabled={busy} onClick={() => {
      void flush();
      const previous = history.current.pop();
      if (previous && changesFor(spec.fields, previous)) { edit(previous); void flush(true); }
    }}>Undo edit</button>}
  </div>;
}
