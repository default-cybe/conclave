import { useEffect, useRef, useState } from 'react';
import { clamp, type Part } from '../bindings';
import { filter, processPixels, type Adjust } from '../live/photo';

function Pixels({ src, alt, adjust, cover }: { src: string; alt: string; adjust: Adjust; cover: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const paint = useRef<(a: Adjust) => void>(() => {});
  const [failed, fail] = useState(false);
  const [image, load] = useState<HTMLImageElement>();
  useEffect(() => {
    const node = canvas.current;
    if (!node || !image) return;
    const ctx = node.getContext('2d');
    if (!ctx) return fail(true);
    const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
    node.width = Math.max(1, Math.round(image.naturalWidth * scale));
    node.height = Math.max(1, Math.round(image.naturalHeight * scale));
    ctx.drawImage(image, 0, 0, node.width, node.height);
    const source = ctx.getImageData(0, 0, node.width, node.height);
    let worker: Worker | undefined;
    let pending: Adjust | undefined;
    let running = false;
    let sent = false;
    function draw(a: Adjust) {
      if (!worker) {
        ctx!.putImageData(processPixels(new ImageData(source.data.slice(), source.width), a), 0, 0);
      } else if (running) pending = a;
      else {
        running = true;
        worker.postMessage({ image: sent ? undefined : source, adjust: a });
        sent = true;
      }
    }
    if (typeof Worker !== 'undefined') {
      worker = new Worker(new URL('../live/photo.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = e => {
        running = false;
        if (pending) { const next = pending; pending = undefined; draw(next); }
        else ctx.putImageData(e.data, 0, 0);
      };
      worker.onerror = () => fail(true);
    }
    paint.current = draw;
    return () => { worker?.terminate(); paint.current = () => {}; };
  }, [image]);
  useEffect(() => {
    const id = requestAnimationFrame(() => paint.current(adjust));
    return () => cancelAnimationFrame(id);
  }, [image, adjust.exposure, adjust.highlights, adjust.shadows, adjust.temperature, adjust.tint, adjust.gamma, adjust.levels, adjust.curve]);
  if (failed) return <p role="alert">Cannot preview this image.</p>;
  return <><img hidden alt="" src={src} onLoad={e => load(e.currentTarget)} onError={() => fail(true)} />
    <canvas ref={canvas} role="img" aria-label={alt} style={{ filter: filter(adjust), objectFit: cover ? 'cover' : 'contain' }} /></>;
}

export function Photo({ component, label, p, asset, disabled }: Part) {
  const compare = component.component === 'Compare';
  const [divider, slide] = useState<number>();
  const [zoom, magnify] = useState(1);
  const [crop, move] = useState([50, 50]);
  const split = clamp(divider ?? p.divider ?? (p.mode === 'blink' ? 1 : 0.5), 0, 1);
  const { rotate = 0, flipX, flipY, ...adjust } = p.adjust ?? {};
  const factor = clamp((adjust.zoom ?? p.zoom ?? 1) * zoom, 0.1, 16);
  const side = p.mode === 'side';
  const blink = p.mode === 'blink';
  const names = p.labels ?? ['Before', 'After'];
  const picture = (prop: string, alt: string) => {
    const url = asset(prop);
    return url ? <Pixels key={url} src={url} alt={alt} adjust={prop === 'before' ? {} : adjust} cover={p.fit === 'cover' || p.cropEnabled} /> : <span>Waiting for {alt}</span>;
  };
  return <fieldset disabled={disabled}><legend>{label}</legend>
    <div className="sk-photo" style={{ aspectRatio: p.aspect > 0 ? clamp(p.aspect, 0.25, 4) : undefined }}>
      <div style={{ display: 'grid', gridTemplateColumns: side ? '1fr 1fr' : '1fr', transformOrigin: `${crop[0]}% ${crop[1]}%`, transform: `rotate(${rotate}deg) scale(${flipX ? -factor : factor},${flipY ? -factor : factor})` }}>
        {compare && <div style={{ gridArea: '1 / 1' }}>{picture('before', names[0] || 'Before')}</div>}
        <div style={{ gridArea: side ? '1 / 2' : '1 / 1', clipPath: compare && !side ? `inset(0 0 0 ${split * 100}%)` : undefined }}>
          {picture(compare ? 'after' : 'source', compare ? names[1] || 'After' : p.alt || label || 'Image')}
        </div>
      </div>
    </div>
    {compare && <div className="sk-row">{names[0]}
      {!side && (blink ? <button type="button" onClick={() => slide(split ? 0 : 1)}>Switch view</button> : <input aria-label="Compare divider" type="range" min={0} max={1} step={0.01} value={split} onChange={e => slide(e.target.valueAsNumber)} />)}{names[1]}
    </div>}
    {(p.cropEnabled || p.syncZoom) && <label>Preview zoom<input type="range" min={1} max={8} step={0.05} value={zoom} onChange={e => magnify(e.target.valueAsNumber)} /></label>}
    {p.cropEnabled && crop.map((v, i) => <label key={i}>Preview crop {i ? 'Y' : 'X'}<input type="range" min={0} max={100} value={v} onChange={e => move(crop.with(i, e.target.valueAsNumber))} /></label>)}
  </fieldset>;
}
