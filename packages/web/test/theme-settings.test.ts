/**
 * Settings > Themes (r8 DESIGN.md §4.10): JSON Pointer to line for the
 * editor's problem list, a picked folder to a PUT body, a copy of a pack,
 * and what Save sends (the unsaved-changes guard).
 *
 *   bun test packages/web/test/theme-settings.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { lineOf, parseDraft, pointerLines } from '../src/features/next/settings/pointer';
import { copyId, duplicateTheme, folderToBody, isDirty, packPatch, placeFile, textBase64 } from '../src/features/next/settings/packfiles';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('pointer to line', () => {
  const text = ['{', '  "schema": 1,', '  "colors": {', '    "dark": {', '      "ink": "#zzz"', '    }', '  },', '  "slots": {', '    "composer.plus": [', '      "preview",', '      "canvas.open"', '    ]', '  },', '  "a/b": { "~x": 2 }', '}'].join('\n');
  const lines = pointerLines(text);

  test('keys map to the line they sit on', () => {
    expect(lines.get('')).toBe(1);
    expect(lines.get('/schema')).toBe(2);
    expect(lines.get('/colors/dark/ink')).toBe(5);
    expect(lines.get('/slots/composer.plus/1')).toBe(11);
  });

  test('~ and / in keys are escaped as RFC 6901 says', () => {
    expect(lines.get('/a~1b/~0x')).toBe(14);
  });

  test('a missing key points at its nearest parent', () => {
    expect(lineOf(lines, '/colors/dark/page')).toBe(4);
    expect(lineOf(lines, '/fonts/roles/ui')).toBe(1);
  });

  test('a syntax error comes back with its line', () => {
    const r = parseDraft('{\n  "a": 1,\n  "b": 2,\n}');
    expect('error' in r && r.error.line).toBe(4);
    const s = parseDraft('{\n  "a": "x\n"}');
    expect('error' in s && s.error.message).toMatch(/Line break/);
    const t = parseDraft('{ "a": tru }');
    expect('error' in t).toBe(true);
  });

  test('a good draft parses to the same value JSON.parse gives', () => {
    const r = parseDraft(text);
    expect('value' in r && r.value).toEqual(JSON.parse(text));
  });
});

describe('folder to body', () => {
  test('strips the picked folder, skips dotfiles, base64s the rest', () => {
    const b = folderToBody([
      { path: 'kai-night/theme.json', bytes: bytes('{"schema":1,"id":"kai-night","name":"Kai night"}') },
      { path: 'kai-night/fonts/A.woff2', bytes: new Uint8Array([0, 1, 2, 255]) },
      { path: 'kai-night/.DS_Store', bytes: bytes('x') },
      { path: 'kai-night/__MACOSX/fonts/._A.woff2', bytes: bytes('x') },
    ]);
    expect(b.theme.id).toBe('kai-night');
    expect(Object.keys(b.files)).toEqual(['fonts/A.woff2']);
    expect(b.files['fonts/A.woff2']).toBe(btoa(String.fromCharCode(0, 1, 2, 255)));
  });

  test('theme.json at the top is kept as is', () => {
    const b = folderToBody([{ path: 'theme.json', bytes: bytes('{"id":"x"}') }, { path: 'custom.css', bytes: bytes('a{}') }]);
    expect(Object.keys(b.files)).toEqual(['custom.css']);
  });

  test('says what is wrong', () => {
    expect(() => folderToBody([{ path: 'p/readme.txt', bytes: bytes('') }])).toThrow(/No theme.json/);
    expect(() => folderToBody([{ path: 'p/theme.json', bytes: bytes('{') }])).toThrow(/not valid JSON/);
    expect(() => folderToBody([{ path: 'p/theme.json', bytes: bytes('[]') }])).toThrow(/object/);
    expect(() => folderToBody([{ path: 'theme.json', bytes: bytes('{}') }, { path: 'big.woff2', bytes: new Uint8Array(4 * 1024 * 1024 + 1) }])).toThrow(/over 4 MB/);
    expect(() => folderToBody(Array.from({ length: 201 }, (_, i) => ({ path: `p/f${i}.svg`, bytes: bytes('') })))).toThrow(/at most 200/);
  });
});

describe('copies', () => {
  test('a free -copy id within 40 characters', () => {
    expect(copyId('dusk', ['dusk'])).toBe('dusk-copy');
    expect(copyId('dusk', ['dusk-copy', 'dusk-copy-2'])).toBe('dusk-copy-3');
    expect(copyId('a'.repeat(40), []).length).toBeLessThanOrEqual(40);
  });

  test('a built-in copy is an empty override; a custom copy keeps its blocks', () => {
    expect(duplicateTheme({ id: 'dusk', name: 'Dusk', builtin: true }, ['dusk'])).toEqual({ schema: 1, id: 'dusk-copy', name: 'Dusk copy', version: '1.0.0', extends: 'dusk' });
    const mine = duplicateTheme({ id: 'kai', name: 'Kai', builtin: false, theme: { schema: 1, id: 'kai', name: 'Kai', extends: 'black', colors: { dark: { ink: '#fff' } } } }, ['kai']);
    expect(mine).toMatchObject({ id: 'kai-copy', name: 'Kai copy', extends: 'black', colors: { dark: { ink: '#fff' } } });
  });
});

describe('save and the unsaved guard', () => {
  const saved = { 'theme.json': '{"id":"k"}', 'custom.css': 'a{}', 'fonts/A.woff2': 'sha:abc', 'icons/old.svg': '<svg/>' };

  test('nothing changed: nothing to save, nothing to guard', () => {
    expect(isDirty(saved, { ...saved })).toBe(false);
    expect(packPatch(saved, { ...saved })).toEqual({});
  });

  test('sends only what changed; a deleted file is null; a kept font is not resent', () => {
    const draft = { 'theme.json': '{"id":"k","name":"K"}', 'custom.css': 'b{}', 'fonts/A.woff2': 'sha:abc', 'fonts/B.woff2': 'b64:AAEC' };
    expect(isDirty(saved, draft)).toBe(true);
    expect(packPatch(saved, draft)).toEqual({ theme: { id: 'k', name: 'K' }, files: { 'custom.css': textBase64('b{}'), 'fonts/B.woff2': 'AAEC', 'icons/old.svg': null } });
  });

  test('a removed file alone is a change', () => {
    const { ['icons/old.svg']: _, ...draft } = saved;
    expect(isDirty(saved, draft)).toBe(true);
  });
});

test('a dropped file lands in its folder', () => {
  expect(placeFile('Inter.woff2')).toBe('fonts/Inter.woff2');
  expect(placeFile('folder.svg')).toBe('icons/folder.svg');
  expect(placeFile('sky.JPG')).toBe('images/sky.JPG');
  expect(placeFile('notes.html')).toBe('panels/notes.html');
  expect(placeFile('custom.css')).toBe('custom.css');
  expect(placeFile('run.exe')).toBeUndefined();
  expect(placeFile('bad name.svg')).toBeUndefined();
});
