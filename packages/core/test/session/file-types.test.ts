import { describe, expect, test } from 'bun:test';
import { fileType, fileTypeCounts } from '../../src/session/files';

describe('fileType', () => {
  test('by extension', () => {
    expect(fileType('shot.PNG', 'application/octet-stream')).toBe('image');
    expect(fileType('report.pdf', '')).toBe('document');
    expect(fileType('notes.md', '')).toBe('document');
    expect(fileType('letter.docx', '')).toBe('document');
    expect(fileType('readme.txt', '')).toBe('document');
    expect(fileType('app.tsx', '')).toBe('code');
    expect(fileType('page.html', 'text/html')).toBe('code');
    expect(fileType('rows.csv', 'text/plain')).toBe('data');
    expect(fileType('cfg.json', '')).toBe('data');
    expect(fileType('sheet.xlsx', '')).toBe('data');
    expect(fileType('song.mp3', '')).toBe('media');
    expect(fileType('clip.mov', '')).toBe('media');
    expect(fileType('src.tar.gz', '')).toBe('archive');
    expect(fileType('bundle.zip', '')).toBe('archive');
  });

  test('extension wins over media type', () => {
    expect(fileType('main.py', 'text/plain')).toBe('code');
    expect(fileType('data.json', 'text/plain')).toBe('data');
  });

  test('by media type when the extension is unknown or missing', () => {
    expect(fileType('picture', 'image/heic')).toBe('image');
    expect(fileType('voice', 'audio/webm;codecs=opus')).toBe('media');
    expect(fileType('film', 'video/mp4')).toBe('media');
    expect(fileType('doc', 'application/pdf')).toBe('document');
    expect(fileType('x', 'text/markdown; charset=utf-8')).toBe('document');
    expect(fileType('x', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('document');
    expect(fileType('x', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe('data');
    expect(fileType('x', 'text/csv')).toBe('data');
    expect(fileType('x', 'application/zip')).toBe('archive');
    expect(fileType('x', 'application/x-7z-compressed')).toBe('archive');
    expect(fileType('x', 'text/javascript')).toBe('code');
    expect(fileType('x', 'text/x-rust')).toBe('code');
  });

  test('other', () => {
    expect(fileType('blob.bin', 'application/octet-stream')).toBe('other');
    expect(fileType('noext', '')).toBe('other');
    expect(fileType('.env', '')).toBe('other');
    // not an Object.prototype key
    expect(fileType('a.constructor', '')).toBe('other');
  });
});

describe('fileTypeCounts', () => {
  test('only types the list has, in order, with counts', () => {
    const files = [
      { name: 'a.png', mediaType: 'image/png' },
      { name: 'b.zip', mediaType: 'application/zip' },
      { name: 'c.jpg', mediaType: 'image/jpeg' },
      { name: 'd.pdf', mediaType: 'application/pdf' },
    ];
    expect(fileTypeCounts(files)).toEqual([
      { id: 'image', label: 'Images', count: 2 },
      { id: 'document', label: 'Documents', count: 1 },
      { id: 'archive', label: 'Archives', count: 1 },
    ]);
    expect(fileTypeCounts([])).toEqual([]);
  });
});
