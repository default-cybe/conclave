/**
 * hydrateNext (src/lib/next/prefs.ts) runs on every change of `me`. Only a
 * new answer from the hub may change the Next prefs on screen: pinning a
 * model (ModelPicker togglePin) copies `me` with the old preferences.next
 * and must not put back the look the hub sent at boot.
 *
 *   bun test packages/web/test/next-hydrate.test.ts
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { NEXT_DEFAULTS, type MeDto } from '@conclave/core/client/people';
import { hydrateNext } from '../src/lib/next/prefs';
import { useHub } from '../src/store/store';
import { useUi } from '../src/store/ui';

const boot = { id: 'acc_owner', name: 'kai', role: 'owner', next: true, preferences: { next: { ...NEXT_DEFAULTS } } } as unknown as MeDto;

// the store is shared with the other test files: a pin left here shows in their model lists
afterAll(() => useHub.setState({ me: undefined }));

describe('hydrateNext', () => {
  test('pinning a model after switching to Next keeps Next', () => {
    useHub.setState({ me: boot });
    hydrateNext(useHub.getState().me);
    expect(useUi.getState().next.look).toBe('classic');
    // the owner switches the look (setNext: on screen, then PATCH /api/me next; me keeps the boot copy)
    useUi.setState((s) => ({ next: { ...s.next, look: 'next' } }));
    // togglePin's optimistic copy of me
    const me = useHub.getState().me!;
    useHub.setState({ me: { ...me, preferences: { ...me.preferences, pinnedModels: ['anthropic/claude-opus-5-5'] } } });
    hydrateNext(useHub.getState().me);
    expect(useUi.getState().next.look).toBe('next');
  });

  test("a fresh /api/me sets the hub's prefs; one without the grant drops them", () => {
    hydrateNext({ ...boot, preferences: { next: { ...NEXT_DEFAULTS, look: 'next', theme: 'lichen' } } });
    expect(useUi.getState().next).toMatchObject({ look: 'next', theme: 'lichen' });
    hydrateNext({ ...boot, next: undefined, preferences: {} });
    expect(useUi.getState().next).toEqual(NEXT_DEFAULTS);
  });
});
