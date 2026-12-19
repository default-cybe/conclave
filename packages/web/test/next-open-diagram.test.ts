/**
 * features/next/panel/open.ts: a chat diagram opens in the full-screen viewer
 * (zoom, pan), never as a right-panel artifact, and a data: src is decoded
 * without fetch(), which the hub's CSP connect-src refuses.
 */
import { describe, expect, test } from 'bun:test';
import { openAsArtifact, srcBlob } from '../src/features/next/panel/open';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>';

describe('next/panel/open', () => {
  test('a chat diagram is left to the viewer', () => {
    expect(openAsArtifact({ key: 'diagram:abc', name: 'diagram.svg', mediaType: 'image/svg+xml', src: `data:image/svg+xml;base64,${btoa(svg)}` })).toBe(false);
  });

  test('a base64 data: src decodes without fetch', async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
    try {
      const b = await srcBlob(`data:image/svg+xml;base64,${btoa(svg)}`);
      expect(b.type).toBe('image/svg+xml');
      expect(await b.text()).toBe(svg);
    } finally {
      globalThis.fetch = real;
    }
  });

  test('a plain data: src decodes its percent escapes', async () => {
    const b = await srcBlob(`data:image/svg+xml,${encodeURIComponent(svg)}`);
    expect(await b.text()).toBe(svg);
  });
});
