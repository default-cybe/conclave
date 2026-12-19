import { useId, useRef, useState } from 'react';
import { validValue } from '@conclave/core/surface/spec';
import { clamp, list, type Part } from '../bindings';

type Scalar = { label: string; value: number; min: number; max: number; step?: number; unit?: string; disabled: boolean; set(n: number): void };
export function Exact({ label, value, min, max, step, unit, disabled, set }: Scalar) {
  const [text, draft] = useState<string>();
  return <label className="sk-row"><input aria-label={`${label} exact${unit ? ` (${unit})` : ''}`} type="number" value={text ?? value} min={min} max={max} step={step ?? 'any'} disabled={disabled}
    onChange={e => { draft(e.target.value); if (e.target.validity.valid && Number.isFinite(e.target.valueAsNumber)) set(e.target.valueAsNumber); }}
    onBlur={() => draft(undefined)} onKeyDown={e => { if (e.key === 'Enter') draft(undefined); }} />{unit}</label>;
}

export function Handles({ label, value, min, max, step, unit, disabled, set, names, gap = 0 }: Omit<Scalar, 'value' | 'set'> & {
  value: number[]; set(pair: number[]): void; names?: string[]; gap?: number;
}) {
  return <fieldset disabled={disabled}><legend>{label}</legend>{value.map((v, i) => {
    const name = names?.[i] || (i ? 'End' : 'Start');
    const update = (n: number) => { if (i ? n >= value[0] + gap : n <= value[1] - gap) set(i ? [value[0], n] : [n, value[1]]); };
    const title = `${label} ${name}`;
    return <div className="sk-row" key={i}><span>{name}</span>
      <input aria-label={title} type="range" min={min} max={max} step={step ?? 'any'} value={v} onChange={e => update(e.target.valueAsNumber)} />
      <Exact {...{ value: v, label: title, min, max, step, unit, disabled, set: update }} />
    </div>;
  })}</fieldset>;
}

export function Numeric({ component, p, label, disabled, field, change }: Part) {
  const ticks = useId();
  const start = useRef({ y: 0, value: 0 });
  const f = field('value');
  const initial = useRef(p.value);
  const set = (value: unknown) => change('value', value);
  if (f?.type === 'range') return <Handles {...f} {...{ label, disabled, set }} names={p.handleLabels} gap={f.minGap} value={p.value} />;
  if (f?.type !== 'number') return null;
  const { min, max, step, unit } = f;
  const { value } = p;
  const reset = f.resetTo ?? (validValue(f, p.neutral) ? p.neutral : initial.current);
  const span = max - min;
  const update = (n: number) => {
    if (p.wrap && span && (n < min || n > max)) n = min + ((n - min) % span + span) % span;
    if (step) n = min + Math.round((n - min) / step) * step;
    if (Number.isInteger(p.precision)) n = +n.toFixed(clamp(p.precision, 0, 15));
    set(clamp(+n.toPrecision(14), min, max));
  };
  return <fieldset disabled={disabled}><legend>{label}</legend><div className="sk-row">
    {component.component === 'Slider' && <><input type="range" aria-label={label} min={min} max={max} step={step ?? 'any'} value={value} list={ticks} onChange={e => update(e.target.valueAsNumber)} />
      <datalist id={ticks}>{list(p.ticks).filter(Number.isFinite).map((n, i) => <option key={i} value={Number(n)} />)}</datalist></>}
    {component.component === 'Dial' && <button type="button" role="slider" className="sk-dial" aria-label={label} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max} aria-valuetext={`${value} ${unit ?? ''}`}
      onPointerDown={e => { start.current = { value, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) update(start.current.value + (start.current.y - e.clientY) * span * (p.sensitivity ?? 1) / 160); }}
      onKeyDown={e => {
        const delta = step ?? span / 100;
        const next: Record<string, number> = { Home: min, End: max, ArrowDown: value - delta, ArrowLeft: value - delta, ArrowUp: value + delta, ArrowRight: value + delta };
        if (Object.hasOwn(next, e.key)) { e.preventDefault(); update(next[e.key]); }
      }}><span style={{ transform: `rotate(${span ? 270 * (value - min) / span - 135 : 0}deg)` }} /></button>}
    <Exact {...{ label, value, min, max, step, unit, disabled }} set={update} />
    <button type="button" aria-label={`Reset ${label}`} disabled={reset === value} onClick={() => set(reset)}>Reset</button>
  </div></fieldset>;
}

export function Choice({ component, label, p, change, field, disabled }: Part) {
  const [query, search] = useState('');
  const f = field('value');
  const { value } = p;
  const set = (v: unknown) => change('value', v);
  if (f?.type === 'boolean') return <button type="button" role="switch" aria-checked={value} disabled={disabled} onClick={() => set(!value)}>{label}: {value ? p.onLabel || 'On' : p.offLabel || 'Off'}</button>;
  if (f?.type === 'string') {
    const Input = f.multiline ? 'textarea' : 'input';
    return <label>{label}<Input disabled={disabled} placeholder={p.placeholder} value={value} maxLength={f.maxLength} onChange={e => set(e.target.value)} /></label>;
  }
  if (f?.type === 'color') return <fieldset disabled={disabled}><legend>{label}</legend><div className="sk-row">
    <input type="color" aria-label={label} value={value.slice(0, 7)} onChange={e => set(e.target.value + value.slice(7))} />{value}
    {f.alpha && <input aria-label={`${label} alpha`} type="range" min={0} max={255} value={parseInt(value.slice(7) || 'ff', 16)} onChange={e => set(value.slice(0, 7) + e.target.valueAsNumber.toString(16).padStart(2, '0'))} />}
    {list(p.swatches).filter(c => validValue(f, c)).map((color, i) => <button type="button" key={i} aria-label={String(color)} style={{ backgroundColor: String(color) }} onClick={() => set(color)} />)}
  </div></fieldset>;
  if (f?.type !== 'enum') return null;
  const selected = (id: string) => f.multiple ? value.includes(id) : id === value;
  return <fieldset disabled={disabled}><legend>{label}</legend>
    {p.searchable && <input type="search" aria-label={`Search ${label}`} value={query} onChange={e => search(e.target.value)} />}
    {component.component === 'Segmented' ? <div className="sk-row">{f.options.map(o => <button key={o.id} type="button" aria-pressed={selected(o.id)} onClick={() => set(!f.multiple ? o.id : selected(o.id) ? value.filter((v: string) => v !== o.id) : [...value, o.id])}>{o.label}</button>)}</div>
      : <select aria-label={label} multiple={f.multiple} value={value} onChange={e => set(f.multiple ? Array.from(e.target.selectedOptions, o => o.value) : e.target.value)}>
        {f.options.filter(o => selected(o.id) || o.label.toLowerCase().includes(query.toLowerCase())).map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>}
  </fieldset>;
}

export function Curve({ label, p, change, field, disabled }: Part) {
  const f = field('value');
  if (f?.type !== 'points') return null;
  const points: { x: number; y: number }[] = p.value;
  const scale = (n: number, [lo, hi]: number[]) => (n - lo) / (hi - lo || 1);
  const plot = points.map(({ x, y }) => `${300 * scale(x, f.x)},${100 - 100 * scale(y, f.y)}`);
  const set = (v: typeof points) => change('value', v);
  return <fieldset disabled={disabled}><legend>{label}</legend>
    <svg role="img" aria-label={label} viewBox="0 0 300 100"><polyline points={plot.join(' ')} stroke="var(--p-base)" fill="none" /></svg>
    {points.map((point, i) => {
      const locked = p.lockEnds && (!i || i === points.length - 1);
      return <div className="sk-row" key={i}>{(['x', 'y'] as const).map((axis, j) => <Exact key={axis} label={`${label} ${i + 1} ${axis}`} unit={p.axisLabels?.[j] ?? axis} value={point[axis]} min={f[axis][0]} max={f[axis][1]} disabled={disabled || locked}
        set={n => set(points.with(i, { ...point, [axis]: n }))} />)}<button type="button" disabled={locked} onClick={() => set(points.filter((_, j) => i !== j))}>Remove</button></div>;
    })}
    <button type="button" disabled={points.length >= f.maxPoints} onClick={() => {
      const xs = [f.x[0], ...points.map(t => t.x), f.x[1]];
      const gaps = xs.slice(1).map((x, i) => x - xs[i]);
      const i = gaps.indexOf(Math.max(...gaps));
      set([...points.slice(0, i), { x: xs[i] + gaps[i] / 2, y: (f.y[0] + f.y[1]) / 2 }, ...points.slice(i)]);
    }}>Add point</button>
  </fieldset>;
}
