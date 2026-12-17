/**
 * Settings > Appearance, Next look (r5 DESIGN.md §10). Rendered only when
 * the hub opened the Next look to this person; nothing else on the page
 * changes. Off to on opens Go next gen; on to off (or the Classic swatch)
 * morphs back with no dialog.
 */
import { useState } from 'react';
import { NEXT_PALETTES, type NextPalette, type NextPet } from '@conclave/core/client/people';
import { toast } from '@/store/store';
import { OnOff, Segmented } from '@/components/ui/Field';
import { Group, SettingRow } from '@/features/settings/parts';
import { GoNextGenDialog, setPalette, switchLook, useNextAllowed, useNextPrefs } from '@/lib/next';

/** In NEXT_PALETTES order after Classic: the owner's two picks first, then Dusk (the default). */
const NAMES: Record<NextPalette | 'classic', string> = { classic: 'Classic', magenta: 'Purple Magenta', black: 'Classic Black', dusk: 'Dusk', orbit: 'Orbit', bindery: 'Bindery', cyanotype: 'Cyanotype', persimmon: 'Persimmon', lichen: 'Lichen' };

export function NextLookGroup({ size }: { size: 'touch' | 'sm' }) {
  const allowed = useNextAllowed();
  const { look, theme, adaptive, pet, petHidden, set } = useNextPrefs();
  const [asking, setAsking] = useState(false);
  if (!allowed) return null;
  const on = look === 'next';
  const toClassic = () => switchLook('classic').catch(() => toast({ title: 'Could not switch back. Try again.', level: 'error' }));
  const pick = (p: NextPalette | 'classic') => {
    if (p === 'classic') return void toClassic();
    void setPalette({ theme: p });
  };
  return (
    <Group title="Next look">
      <SettingRow label="Next look" help="The new side panel, chat folders, palettes and the pet. Off is Classic.">
        <OnOff label="Next look" size={size} checked={on} onChange={(v) => (v ? setAsking(true) : void toClassic())} />
      </SettingRow>
      {on && (
        <>
          <SettingRow stack label="Palette" help="Light or dark still follows Theme below.">
            <div role="radiogroup" aria-label="Palette" className="flex flex-wrap gap-x-3 gap-y-2">
              {(['classic', ...NEXT_PALETTES] as const).map((p) => {
                const checked = p === 'classic' ? false : theme === p;
                return (
                  <button key={p} type="button" role="radio" aria-checked={checked} onClick={() => pick(p)} className="nx-press flex flex-col items-center gap-1 rounded-[8px] p-1 text-[12px] text-fg-2 hov:text-fg">
                    <span className="nx-sw" data-p={p} />
                    <span className={checked ? 'font-medium text-fg' : undefined}>{NAMES[p]}</span>
                  </button>
                );
              })}
            </div>
          </SettingRow>
          <SettingRow label="Adaptive accent" help="The accent follows the mode: Chat, Assistant, Code, Security, Studio.">
            <OnOff label="Adaptive accent" size={size} checked={adaptive} onChange={(v) => void setPalette({ adaptive: v })} />
          </SettingRow>
          <SettingRow
            label="Pet"
            help={
              <span>
                Purl sits in the side panel. Quiet keeps the poses without animation. Each chat's menu can hide Purl there.
                {petHidden.length > 0 && (
                  <>
                    {' '}
                    Hidden in {petHidden.length} {petHidden.length === 1 ? 'chat' : 'chats'} ·{' '}
                    <button type="button" className="link" onClick={() => void set({ petHidden: [] })}>
                      Show everywhere
                    </button>
                  </>
                )}
              </span>
            }
          >
            <Segmented<NextPet>
              label="Pet"
              size={size}
              value={pet}
              onChange={(v) => void set({ pet: v })}
              options={[
                { value: 'on', label: 'On' },
                { value: 'quiet', label: 'Quiet' },
                { value: 'off', label: 'Off' },
              ]}
            />
          </SettingRow>
        </>
      )}
      <GoNextGenDialog open={asking} onClose={() => setAsking(false)} />
    </Group>
  );
}
