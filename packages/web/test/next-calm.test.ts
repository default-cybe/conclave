/**
 * r8 calm: the scope line's words, the side panel's open-collections store,
 * the device popover's state words, the Focus clock, and the type file's gate.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { scopeWords } from '../src/features/next/chat/CardChips';
import { parseOpen } from '../src/features/next/side/sideOpen';
import { deviceWords } from '../src/features/next/home/Header';
import { clockOf } from '../src/features/next/home/Widgets';

describe('scope line', () => {
  test('Chat, the default, shows no line', () => expect(scopeWords('chat')).toBeNull());
  test('other modes name themselves', () => {
    expect(scopeWords('code')).toBe('Starts a Code session');
    expect(scopeWords('security')).toBe('Starts a Security session');
    expect(scopeWords('assistant')).toBe('Asks your Assistant');
  });
});

describe('side panel collections', () => {
  test('closed by default and on broken data', () => {
    expect(parseOpen(null)).toEqual([]);
    expect(parseOpen('{not json')).toEqual([]);
    expect(parseOpen('{"a":1}')).toEqual([]);
  });
  test('keeps only known names', () => expect(parseOpen('["folders","x",3,"madeby"]')).toEqual(['folders', 'madeby']));
});

describe('device words', () => {
  test('requests first, then running, offline last', () => {
    expect(deviceWords({ needs: 2, running: 1, online: true })).toBe('2 requests · 1 running');
    expect(deviceWords({ needs: 1, running: 0, online: false })).toBe('1 request · Offline');
    expect(deviceWords({ needs: 0, running: 0, online: true })).toBe('Idle');
  });
});

describe('focus clock', () => {
  test('mm:ss, never negative', () => {
    expect(clockOf(25 * 60_000)).toBe('25:00');
    expect(clockOf(61_500)).toBe('01:01');
    expect(clockOf(-5)).toBe('00:00');
  });
});

describe('next-type.css', () => {
  const css = readFileSync(new URL('../src/styles/next-type.css', import.meta.url), 'utf8');
  test('every rule sits under the Next gate, so Classic keeps its fonts', () => {
    const selectors = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/^[^{}@\s][^{}]*(?=\{)/gm) ?? [];
    expect(selectors.length).toBeGreaterThan(3);
    for (const s of selectors) expect(s).toContain("[data-look='next']");
  });
  test('no CDN', () => expect(css).not.toMatch(/https?:\/\//));
});

describe('calm actions and slots', async () => {
  const { placeAll } = await import('@conclave/core/themes/slots');
  const { actionOf, useSlot } = await import('../src/lib/next/theme');
  void useSlot;
  await import('../src/features/next/chat/composer.actions');
  await import('../src/features/next/side/side.actions');
  await import('../src/features/next/home/home.actions');
  const known = (id: string) => !!actionOf(id) || id.startsWith('page:');

  test('every default id the calm surfaces render is a widget or a registered action', () => {
    const out = placeAll(undefined, { surface: 'code', phone: false }, known);
    expect(out['composer.live']).toEqual(['preview', 'canvas.open']);
    expect(out['sidepanel.nav']).toEqual(['new', 'search', 'home', 'agents', 'inbox', 'mode.pages', 'more']);
    expect(out['home.more']).toEqual(['pickup.open', 'home.customize', 'lake.toggle']);
    expect(out['composer.plus']).toContain('design.direction');
  });

  test("the owner's example: Preview and Open in Canvas move into +", () => {
    const pack = { 'composer.plus': ['attach.files', 'preview', 'canvas.open', 'design.direction'], 'composer.live': [] };
    const out = placeAll(pack, { surface: 'code', phone: false }, known);
    expect(out['composer.plus']).toEqual(['preview', 'canvas.open', 'design.direction']);
    expect(out['composer.live']).toEqual([]);
  });

  test('Options and Edits stay under the card; only the model sits in it beside + and send', () => {
    const out = placeAll(undefined, { surface: 'code', phone: true }, known);
    expect(out['composer.card.left']).toEqual(['plus', 'model']);
    expect(out['composer.card.right']).toEqual(['steer', 'mic', 'send']);
    expect(out['composer.bottom.left'][0]).toBe('edits');
    expect(out['composer.bottom.right'].slice(-2)).toEqual(['options', 'context']);
  });

  test('a pack that drops Send and Edits gets them back', () => {
    const out = placeAll({ 'composer.card.right': ['mic'], 'composer.bottom.left': ['usage'] }, { surface: 'code', phone: false }, known);
    expect(out['composer.card.right']).toEqual(['mic', 'send']);
    expect(out['composer.bottom.left']).toEqual(['edits', 'usage']);
  });

  test('a chat composer never shows Edits', () => {
    const out = placeAll(undefined, { surface: 'chat', phone: false }, known);
    expect(out['composer.bottom.left']).not.toContain('edits');
  });

  test('Design direction is Code only, Preview needs a session', () => {
    const dd = actionOf('design.direction')!;
    expect(dd.when!({ surface: 'code', phone: false })).toBe(false);
    expect(actionOf('preview')!.when!({ surface: 'chat', phone: false, sessionId: 's1' })).toBe(false);
    expect(actionOf('preview')!.when!({ surface: 'code', phone: false, sessionId: 's1' })).toBe(true);
  });
});
