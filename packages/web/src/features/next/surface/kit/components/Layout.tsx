import { useEffect, useRef, useState } from 'react';
import { clamp, display, list, type Part } from '../bindings';

export function Layout({ component, children, label, p, narrow, disabled }: Part) {
  const [active, select] = useState<string>();
  const [ratio, resize] = useState<number>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (p.open) dialog.current?.showModal(); else dialog.current?.close(); }, [p.open]);
  const views = children.map(c => c.view);
  if (!views.length) return null;
  switch (component.component) {
    case 'Tabs': {
      const current = children.find(c => c.id === (active ?? p.activeId)) ?? children[0];
      return <><div className="sk-row" role="group" aria-label={label || 'Views'}>{children.map(c => <button key={c.id} type="button" aria-pressed={c === current} onClick={() => select(c.id)}>{c.label}</button>)}</div>{current.view}</>;
    }
    case 'Sheet':
      return <><button type="button" disabled={disabled} onClick={() => dialog.current?.showModal()}>{p.triggerLabel || label || 'Details'}</button>
        <dialog ref={dialog} onClose={e => {
          if (!p.returnFocusId) return;
          const parts = e.currentTarget.closest('.nx-kit')?.querySelectorAll<HTMLElement>('[data-part]');
          const target = Array.from(parts ?? []).find(el => el.dataset.part === p.returnFocusId);
          target?.querySelector<HTMLElement>('button,input,textarea,select')?.focus();
        }} aria-label={label || p.triggerLabel || 'Details'} data-edge={p.edge === 'right' ? 'right' : 'bottom'}>
          <button type="button" onClick={() => dialog.current?.close()}>Close</button>{views}
        </dialog></>;
    case 'Split': {
      const [first, second] = list(p.minSizes).map(n => typeof n === 'number' ? clamp(n, 0, 1500) : 0);
      const stacked = narrow || p.axis === 'vertical' || children.length < 2;
      const share = clamp(ratio ?? p.ratio ?? 0.5, 0.15, 0.85);
      if (stacked && p.stackOrder) return [...children].sort((a, b) => p.stackOrder.indexOf(a.id) - p.stackOrder.indexOf(b.id)).map(c => c.view);
      return <><div className="sk-split" style={{ gridTemplateColumns: stacked ? '1fr' : `minmax(min(${first || 0}px,45%),${share}fr) minmax(min(${second || 0}px,45%),${1 - share}fr)` }}>{views}</div>
        {!stacked && <label className="sk-row"><small>Pane width</small><input aria-label="Pane width" type="range" min={0.15} max={0.85} step={0.01} value={share} onChange={e => resize(e.target.valueAsNumber)} /></label>}</>;
    }
    default: {
      const body = <div className={p.direction === 'row' || component.component === 'Buttons' ? 'sk-row' : 'sk-stack'} style={{ flexWrap: p.wrap === false && !narrow ? 'nowrap' : 'wrap' }}>{views}</div>;
      return p.collapsible ? <details open={p.open}><summary>{label || 'More'}</summary>{body}</details> : <>{label && <strong>{label}</strong>}{body}</>;
    }
  }
}

export function Text({ label, p }: Part) {
  return <div style={{ whiteSpace: 'pre-wrap' }}>{label && <strong>{label} </strong>}{display(p.text)}</div>;
}
export function Button({ label, p, disabled, invoke }: Part) {
  return <button type="button" data-intent={p.intent} disabled={disabled} onClick={invoke}>{label}</button>;
}
