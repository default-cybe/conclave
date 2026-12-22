/** Zoom, fit and full screen in the corner of a map (EvidenceGraph.tsx, WeaknessMap.tsx). Needs a ReactFlowProvider above it. */
import type { RefObject } from 'react';
import { Maximize2, Minus, Plus, Scan } from 'lucide-react';
import { useReactFlow, useStore } from '@xyflow/react';
import { IconButton } from '@/components/ui/Button';

/** `home` puts the view back; `onFit` shows everything when that is something else. */
export function MapControls({ box, home, onFit }: { box: RefObject<HTMLDivElement | null>; home: () => void; onFit?: () => void }) {
  const flow = useReactFlow();
  const zoomPercent = useStore((s) => Math.round(s.transform[2] * 100));
  const fullScreen = () => {
    // the frame around the map holds the open detail too
    const frame = box.current?.closest('[data-graph-frame]') ?? box.current;
    void (document.fullscreenElement ? document.exitFullscreen() : frame?.requestFullscreen());
  };
  return (
    <div role="toolbar" aria-label="Map controls" className="absolute right-2 bottom-2 flex items-center gap-0.5 rounded-[var(--r-2)] border border-rule-2 bg-raise p-0.5">
      <IconButton label="Zoom out" size="sm" tooltip={false} onClick={() => void flow.zoomOut({ duration: 150 })}><Minus aria-hidden /></IconButton>
      <button type="button" className="num w-11 text-center text-[12px] text-fg-2 hov:text-fg" aria-label={`Reset view, now ${zoomPercent}%`} title="Reset view" onClick={home}>{zoomPercent}%</button>
      <IconButton label="Zoom in" size="sm" tooltip={false} onClick={() => void flow.zoomIn({ duration: 150 })}><Plus aria-hidden /></IconButton>
      {onFit && <IconButton label="Fit all" title="Fit all" size="sm" tooltip={false} onClick={onFit}><Scan aria-hidden /></IconButton>}
      {document.fullscreenEnabled && <IconButton label="Full screen" title="Full screen" size="sm" tooltip={false} onClick={fullScreen}><Maximize2 aria-hidden /></IconButton>}
    </div>
  );
}
