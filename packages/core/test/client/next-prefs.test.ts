/**
 * The Next look prefs (people.ts mergeNextPrefs): palettes in picker order,
 * Dusk as the default for an owner with nothing saved, and Home pins.
 */
import { describe, expect, test } from 'bun:test';
import { mergeNextPrefs, NEXT_DEFAULTS, NEXT_HOME_PINS_MAX, NEXT_PALETTES } from '../../src/client/people';

describe('Next prefs', () => {
  test('Purple Magenta and Classic Black come first, Dusk is the default', () => {
    expect(NEXT_PALETTES.slice(0, 3)).toEqual(['magenta', 'black', 'dusk']);
    expect(NEXT_DEFAULTS.theme).toBe('magenta');
    expect(mergeNextPrefs(undefined, { theme: 'magenta' }).theme).toBe('magenta');
    expect(mergeNextPrefs(undefined, { theme: 'black' }).theme).toBe('black');
  });

  test('a saved theme stays when the default changes', () => {
    expect(mergeNextPrefs({ theme: 'lichen' }, { pet: 'quiet' }).theme).toBe('lichen');
  });

  test('an unknown theme is refused', () => {
    expect(() => mergeNextPrefs(undefined, { theme: 'sea' })).toThrow('next.theme');
  });

  test('home pins: fixed tiles and routines, deduplicated, at most six', () => {
    expect(mergeNextPrefs(undefined, { homePins: ['focus', 'routine:rt_ab-1', 'focus', 'usage'] }).homePins).toEqual(['focus', 'routine:rt_ab-1', 'usage']);
    expect(mergeNextPrefs({ homePins: ['today'] }, {}).homePins).toEqual(['today']);
    expect(NEXT_DEFAULTS.homePins).toEqual([]);
    expect(() => mergeNextPrefs(undefined, { homePins: ['weather'] })).toThrow('next.homePins');
    expect(() => mergeNextPrefs(undefined, { homePins: ['routine:'] })).toThrow('next.homePins');
    expect(() => mergeNextPrefs(undefined, { homePins: 'focus' })).toThrow('next.homePins');
    expect(() => mergeNextPrefs(undefined, { homePins: Array(NEXT_HOME_PINS_MAX + 1).fill('focus') })).toThrow('next.homePins');
  });
});
