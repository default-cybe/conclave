/**
 * Settings > Appearance, Next look (r5 DESIGN.md §10). Rendered only when
 * the hub opened the Next look to this person; nothing else on the page
 * changes. Off to on opens Go next gen; on to off morphs back with no
 * dialog. The palettes are theme packs now, in ThemesGroup under it (r8 §4.10).
 */
import { useState } from 'react';
import type { NextPet } from '@conclave/core/client/people';
import { toast, useHub } from '@/store/store';
import { api } from '@/lib/api';
import { OnOff, Segmented } from '@/components/ui/Field';
import { Group, SettingRow } from '@/features/settings/parts';
import { GoNextGenDialog, setPalette, switchLook, useNextAllowed, useNextPrefs } from '@/lib/next';
import { ThemesGroup } from './ThemesGroup';

export function NextLookGroup({ size }: { size: 'touch' | 'sm' }) {
  const allowed = useNextAllowed();
  const { look, adaptive, adaptiveUi, pet, petHidden, set } = useNextPrefs();
  const supports = useHub((s) => s.me?.role === 'owner' && s.hub?.features?.includes('generative-ui'));
  const [saving, setSaving] = useState(false);
  async function setControls(value: boolean) {
    if (saving) return;
    setSaving(true);
    try {
      const client = api();
      await client.updateMe({ next: { adaptiveUi: value } });
      const me = await client.me();
      if (client === api()) useHub.setState({ me });
    } catch {
      toast({ title: 'Could not save Adaptive UI. Try again.', level: 'error' });
    } finally { setSaving(false); }
  }
  const [asking, setAsking] = useState(false);
  if (!allowed) return null;
  const on = look === 'next';
  const toClassic = () => switchLook('classic').catch(() => toast({ title: 'Could not switch back. Try again.', level: 'error' }));
  return (
    <>
    <Group title="Next look">
      <SettingRow label="Next look" help="The new side panel, chat folders, themes and the pet. Off is Classic.">
        <OnOff label="Next look" size={size} checked={on} onChange={(v) => (v ? setAsking(true) : void toClassic())} />
      </SettingRow>
      {on && (
        <>
          {supports && (
            <SettingRow label="Adaptive UI" help="Let the agent offer task controls in private chats. You choose when to apply changes. Each chat can override this default.">
              <OnOff label="Adaptive UI" disabled={saving} size={size} checked={!!adaptiveUi} onChange={setControls} />
            </SettingRow>
          )}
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
    {on && <ThemesGroup />}
    </>
  );
}
