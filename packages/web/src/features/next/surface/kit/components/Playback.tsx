import { useEffect, useRef, useState } from 'react';
import { writable } from '@conclave/core/surface/spec';
import { clamp, display, list, records, type Part, type Row } from '../bindings';
import { Handles } from './Inputs';

export function Playback(props: Part) {
  const url = props.asset('source');
  return url ? <Player key={url} {...props} url={url} /> : <span>Waiting for {props.label || 'media'}</span>;
}

function Player({ url, component, label, p, field, change, disabled, clocks }: Part & { url: string }) {
  const audio = component.component === 'Waveform';
  const media = useRef<HTMLVideoElement>(null);
  const wave = useRef<HTMLCanvasElement>(null);
  const [duration, loaded] = useState(0);
  const [problem, warn] = useState('');
  const [mix, connect] = useState<{ ctx: AudioContext; gain: GainNode; pan: StereoPannerNode; analyser: AnalyserNode }>();
  const a = p.adjust ?? {};
  const prop = audio ? 'selection' : 'trim';
  const range = a[prop] ?? p[prop];
  const f = field(prop);
  const low = clamp(range?.[0] ?? 0, 0, duration);
  const high = clamp(range?.[1] ?? duration, low, duration);
  const loop = a.loop ?? p.loop ?? !!range;
  const blocked = disabled || !!duration && high <= low;
  const peers = () => clocks.get(p.clock) ?? [];
  const playing = useRef(a.playing);
  useEffect(() => {
    const el = media.current!;
    const sync = () => loaded(Number.isFinite(el.duration) ? el.duration : 0);
    // Suspense can commit the element after metadata has already loaded.
    sync();
    el.addEventListener('durationchange', sync);
    return () => el.removeEventListener('durationchange', sync);
  }, [audio]);
  useEffect(() => {
    const el = media.current!;
    if (!p.clock) return;
    const set = clocks.get(p.clock) ?? new Set<HTMLMediaElement>();
    clocks.set(p.clock, set);
    set.add(el);
    return () => { set.delete(el); };
  }, [p.clock, clocks]);
  useEffect(() => {
    const el = media.current!;
    el.volume = clamp(a.volume ?? 1, 0, 1);
    el.playbackRate = clamp(a.speed ?? 1, 0.25, 4);
    el.muted = !!(a.mute ?? a.muted);
    if (mix) {
      mix.gain.gain.value = 10 ** (clamp(a.gain ?? 0, -90, 24) / 20);
      mix.pan.pan.value = clamp(a.pan ?? 0, -1, 1);
    }
  }, [a.volume, a.speed, a.mute, a.muted, a.gain, a.pan, mix]);
  useEffect(() => {
    if (duration) media.current!.currentTime = clamp(a.time ?? low, low, high);
  }, [duration, a.time, low, high]);
  useEffect(() => {
    const el = media.current!;
    if (blocked || a.playing === false) el.pause();
    else if (a.playing && !playing.current && navigator.userActivation?.isActive) void el.play().catch(() => warn('Press Play to start.'));
    playing.current = a.playing;
  }, [a.playing, blocked]);
  useEffect(() => () => { void mix?.ctx.close(); }, [mix]);
  useEffect(() => {
    const canvas = wave.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const peaks = list(p.peaks).map(v => typeof v === 'number' ? v : Number((v as Row | null)?.peak)).filter(Number.isFinite);
    const channels = peaks.length ? clamp(Math.floor(p.channels ?? 1), 1, 8) : 1;
    const samples = new Float32Array(512);
    let id = 0;
    function draw() {
      if (!peaks.length && mix) mix.analyser.getFloatTimeDomainData(samples);
      const data = peaks.length ? peaks : samples;
      ctx!.clearRect(0, 0, 512, 100);
      ctx!.fillStyle = getComputedStyle(canvas!).color;
      for (let channel = 0; channel < channels; channel++) {
        const height = 50 / channels;
        for (let i = 0; i < 512; i++) {
          const index = Math.floor(i * data.length / channels / 512) * channels + channel;
          const h = Math.min(1, Math.abs(data[index] ?? 0)) * height;
          ctx!.fillRect(i, (channel * 2 + 1) * height - h, 1, h * 2 + 1);
        }
      }
      if (duration) {
        ctx!.globalAlpha = 0.15;
        ctx!.fillRect(low / duration * 512, 0, (high - low) / duration * 512, 100);
        ctx!.globalAlpha = 1;
      }
      cancelAnimationFrame(id);
      if (!peaks.length && mix && media.current && !media.current.paused) id = requestAnimationFrame(draw);
    }
    draw();
    const el = media.current!;
    el.addEventListener('playing', draw);
    return () => { cancelAnimationFrame(id); el.removeEventListener('playing', draw); };
  }, [mix, p.peaks, p.channels, duration, low, high]);
  function play() {
    const el = media.current!;
    if (blocked) return el.pause();
    if (audio && !mix) {
      try {
        const ctx = new AudioContext();
        const gain = ctx.createGain(), pan = ctx.createStereoPanner(), analyser = ctx.createAnalyser();
        ctx.createMediaElementSource(el).connect(gain).connect(pan).connect(analyser).connect(ctx.destination);
        connect({ ctx, gain, pan, analyser });
      } catch { warn('Audio effects unavailable.'); }
    }
    if (el.currentTime < low || el.currentTime >= high) el.currentTime = low;
    for (const peer of peers()) if (peer !== el && peer.paused) {
      peer.currentTime = el.currentTime;
      void peer.play().catch(() => warn('Start the other track to sync playback.'));
    }
  }
  const Tag = audio ? 'audio' : 'video';
  return <fieldset disabled={disabled}><legend>{label}</legend>
    {audio && <canvas ref={wave} width="512" height="100" aria-label="Audio waveform" />}
    {range && duration > 0 && high <= low && <p role="alert">Selection outside media duration.</p>}
    <Tag ref={media} src={url} aria-label={label || component.component} controls={!blocked} playsInline preload="metadata"
      onError={() => warn('This media cannot be played.')} onPlay={play}
      onPause={() => { for (const peer of peers()) if (peer !== media.current) peer.pause(); }}
      onSeeked={e => { for (const peer of peers()) if (Math.abs(peer.currentTime - e.currentTarget.currentTime) > 0.3) peer.currentTime = e.currentTarget.currentTime; }}
      onTimeUpdate={e => {
        const el = e.currentTarget;
        if (blocked || el.paused || !duration) return;
        if (el.currentTime >= high) { if (loop) el.currentTime = low; else el.pause(); }
        else if (el.currentTime < low) el.currentTime = low;
      }} loop={loop && low === 0 && high === duration} />
    {problem && <p role="alert">{problem}</p>}
    {duration > 0 && p.timeline !== false && <>
      {range && <span>{low.toFixed(2)} – {high.toFixed(2)} s</span>}
      {f?.type === 'range' && writable(f) && <Handles label={audio ? 'Selection' : 'Trim'} min={f.min} max={Math.min(duration, f.max)} step={f.step ?? p.snap} unit="s" disabled={disabled} value={range} gap={f.minGap} set={v => change(prop, v)} />}
      <div className="sk-row">{records(p.markers).filter(m => typeof m.time === 'number' && m.time >= low && m.time <= high).map((m, i) => <button type="button" key={i} onClick={() => { media.current!.currentTime = Number(m.time); }}>{display(m.label ?? m.time)}</button>)}</div>
    </>}
  </fieldset>;
}
