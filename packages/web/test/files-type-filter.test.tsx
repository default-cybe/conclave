/**
 * The Files tab's type filter (src/features/chat/FilesTab.tsx TypeChips):
 * All, then only the types the list has, each with its count; a tap on the
 * type already on goes back to All.
 *
 *   bun test packages/web/test/files-type-filter.test.tsx
 */
import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SessionFile } from '@conclave/core/session/files';
import { TypeChips, nextType } from '../src/features/chat/FilesTab';

const f = (name: string, mediaType: string): SessionFile => ({ key: name, group: 'generated', name, mediaType, at: 1, messageId: 'm', index: 0 });
const text = (html: string) => html.replace(/<[^>]+>/g, '|').split('|').map((s) => s.trim()).filter(Boolean);

describe('Files type filter', () => {
  test('All, then only the types present, each with its count', () => {
    const files = [f('a.png', 'image/png'), f('b.png', 'image/png'), f('r.pdf', 'application/pdf')];
    const html = renderToStaticMarkup(<TypeChips files={files} value="image" onChange={() => {}} />);
    expect(text(html)).toEqual(['All', '3', 'Images', '2', 'Documents', '1']);
    expect(html).toContain('aria-pressed="true"');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  });

  test('one type still shows its count; no row only for an empty list', () => {
    const pdfs = [f('a.pdf', 'application/pdf'), f('b.pdf', 'application/pdf')];
    expect(text(renderToStaticMarkup(<TypeChips files={pdfs} value="all" onChange={() => {}} />))).toEqual(['All', '2', 'Documents', '2']);
    expect(renderToStaticMarkup(<TypeChips files={[]} value="all" onChange={() => {}} />)).toBe('');
  });

  test('one tap filters, a tap again shows All', () => {
    expect(nextType('all', 'image')).toBe('image');
    expect(nextType('image', 'data')).toBe('data');
    expect(nextType('image', 'image')).toBe('all');
    expect(nextType('image', 'all')).toBe('all');
  });
});
