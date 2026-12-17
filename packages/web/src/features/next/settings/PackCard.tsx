/**
 * One pack in Settings > Themes (r8 DESIGN.md §4.10): its name, four
 * swatches (page, rail, accent, ink) for light and dark, and "Aa 0123" in
 * its UI face. Click uses it; ⋯ has the rest.
 */
import { useEffect, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { Menu, type MenuItem } from '@/components/ui';
import { detailOf, type PackDetail, type PackSummary } from './packs';

const KEYS = ['page', 'rail', 'base', 'ink'] as const;

export function PackCard({ pack, active, items, onUse }: { pack: PackSummary; active: boolean; items: MenuItem[]; onUse: () => void }) {
  const [d, setD] = useState<PackDetail>();
  // rev 'css': the offline list (no theme routes); the palette's own swatch from next.css stands in
  const offline = pack.rev === 'css';
  useEffect(() => {
    if (offline) return;
    let live = true;
    detailOf(pack).then((x) => live && setD(x), () => undefined);
    return () => void (live = false);
  }, [pack, offline]);
  const r = d?.resolved;
  const ui = r?.fonts?.roles?.ui;
  return (
    <div className="nx-pack" data-active={active || undefined}>
      <button type="button" role="radio" aria-checked={active} onClick={onUse} className="nx-pack-use" aria-label={`Use ${pack.name}`}>
        <span className="nx-pack-sw" aria-hidden>
          {offline && <span className="nx-sw" data-p={pack.id} />}
          {!offline && (['light', 'dark'] as const).map((pol) => (
            <span key={pol} className="nx-pack-half">
              {KEYS.map((k) => (
                <span key={k} style={{ background: r?.colors?.[pol]?.[k] ?? 'var(--rule)' }} />
              ))}
            </span>
          ))}
        </span>
        <span className="nx-pack-name">{pack.name}</span>
        <span className="nx-pack-meta">
          {/* the pack's UI face; until it loads, the app's own (a bare system-ui can land on a mono face) */}
          <span style={ui?.family ? { fontFamily: `"${ui.family}", var(--sans)` } : undefined}>Aa 0123</span>
          {!pack.builtin && <span data-bad={!pack.valid || undefined}>{pack.valid ? 'Yours' : 'Has errors'}</span>}
        </span>
      </button>
      {items.length > 0 && <Menu
        label={`${pack.name} options`}
        items={items}
        width={200}
        trigger={({ ref, props }) => (
          <button ref={ref} type="button" {...props} className="nx-pack-more" aria-label={`${pack.name} options`}>
            <MoreHorizontal className="size-4" strokeWidth={1.75} aria-hidden />
          </button>
        )}
      />}
    </div>
  );
}
