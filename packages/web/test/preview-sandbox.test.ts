/**
 * The artifact renderer (features/next/panel/render.ts): generated html and
 * svg render only in an opaque sandbox with a CSP first, markdown never in
 * a frame, and the new-window page wraps the same sandbox.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { artifactLang, CSP, previewDocument, sandboxFor, windowDocument } from '../src/features/next/panel/render';

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const firstTag = (doc: string) => /<(?!!doctype)[a-z][^>]*>/i.exec(doc)?.[0] ?? '';

describe('artifact sandbox', () => {
  test('the sandbox never allows same origin, top navigation, popups or forms', () => {
    for (const s of [sandboxFor(false), sandboxFor(true)]) expect(s).not.toMatch(/same-origin|top-navigation|popups|forms/);
    expect(sandboxFor(false)).toBe('');
    expect(sandboxFor(true)).toBe('allow-scripts');
  });

  test('the CSP is the first tag, whatever the page starts with', () => {
    const pages = ['<p>hi</p>', '\uFEFF<!doctype html><html><head><script>x()</script></head></html>', '<!-- c --><!DOCTYPE html><html><head><title>t</title></head><body></body></html>', '<html><head><base href="https://evil.test/"></head></html>', '<script>fetch("https://evil.test")</script>'];
    for (const p of pages)
      for (const scripts of [false, true]) {
        const d = previewDocument({ lang: 'html', code: p }, scripts);
        expect(firstTag(d)).toContain('http-equiv="Content-Security-Policy"');
        expect(d).toContain(CSP);
        expect(d.includes("script-src 'unsafe-inline'")).toBe(scripts);
      }
    expect(firstTag(previewDocument({ lang: 'svg', code: '<svg onload="alert(1)"/>' }, false))).toBe('<html>');
    // many comments before the doctype stay fast (no regex backtracking) and still go
    const many = `${'<!-- a -->\n'.repeat(5000)}<!doctype html><p>x</p>`;
    const t0 = performance.now();
    expect(previewDocument({ lang: 'html', code: many }, false).startsWith('<!doctype html><meta http-equiv')).toBe(true);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(previewDocument({ lang: 'html', code: `<!--${'--><!--'.repeat(20000)}` }, false)).toContain(CSP);
    expect(CSP).toContain("default-src 'none'");
    expect(CSP).toContain("base-uri 'none'");
    expect(CSP).toContain("form-action 'none'");
    expect(CSP).not.toMatch(/connect-src|https?:/);
  });

  test('a meta refresh cannot navigate the frame away', () => {
    expect(previewDocument({ lang: 'html', code: '<meta http-equiv="refresh" content="0;url=https://evil.test">' }, false)).not.toMatch(/refresh/i);
    for (const v of ['"&#114;efresh"', '&#x52;EFRESH', "'re&#102;resh'"]) expect(previewDocument({ lang: 'html', code: `<meta http-equiv=${v} content="0;url=https://evil.test">` }, true)).not.toContain('evil.test');
    expect(previewDocument({ lang: 'html', code: '<meta http-equiv="content-type" content="text/html">' }, false)).toContain('content-type');
  });

  test('scripts on load the page in sandbox.html, which the hub serves with its own policy', async () => {
    const v = src('features/next/panel/ArtifactView.tsx');
    expect(v).toMatch(/scripts \? \(\s*<ScriptFrame/);
    expect(v).toContain('src={SANDBOX_HOST}');
    // Classic too: its srcdoc frame inherited the app's CSP, so Allow scripts ran nothing
    const classic = src('features/conversation/Preview.tsx');
    expect(classic).toMatch(/view === 'preview' && scripts \? \(\s*(\/\/[^\n]*\s*)?<ScriptFrame doc=\{srcdoc\}/);
    expect(classic).not.toMatch(/srcDoc=\{srcdoc\}[^>]*allow-scripts|allow-scripts[^>]*srcDoc=\{srcdoc\}/);
    const host = readFileSync(new URL('../public/sandbox.html', import.meta.url), 'utf8');
    expect(host).toContain("e.source !== parent");
    expect(host).toContain("setAttribute('sandbox', 'allow-scripts')");
    const { SANDBOX_CSP, serveStatic } = await import('../../server/src/static');
    expect(SANDBOX_CSP).toMatch(/^sandbox allow-scripts;/);
    expect(SANDBOX_CSP).toContain("default-src 'none'");
    expect(SANDBOX_CSP).toContain("frame-ancestors 'self'");
    expect(SANDBOX_CSP).not.toMatch(/same-origin|connect-src|https?:/);
    const res = await serveStatic(new URL('../public', import.meta.url).pathname.replace(/\/$/, ''), '/sandbox.html', 'GET');
    expect(res?.headers.get('content-security-policy')).toBe(SANDBOX_CSP);
    expect(res?.headers.get('x-frame-options')).toBe('SAMEORIGIN');
  });

  test('the new window holds the page escaped in a sandboxed srcdoc, with no script of its own', () => {
    const w = windowDocument({ lang: 'html', code: '<script>alert(document.cookie)</script>"x"' }, false);
    expect(w).toMatch(/<iframe sandbox="" referrerpolicy="no-referrer"/);
    expect(w).not.toContain('<script>');
    expect(firstTag(w)).toContain('Content-Security-Policy');
    expect(windowDocument({ lang: 'svg', code: '<svg/>' }, true)).toContain('<iframe sandbox="allow-scripts"');
  });

  test('html, svg and markdown files render; other files do not', () => {
    expect(artifactLang('a.html')).toBe('html');
    expect(artifactLang('x', 'image/svg+xml')).toBe('svg');
    expect(artifactLang('README.md')).toBe('markdown');
    expect(artifactLang('a.ts')).toBeUndefined();
  });

  test('markdown renders with the app Markdown, never in a frame', () => {
    const v = src('features/next/panel/ArtifactView.tsx');
    expect(v).toContain("const framed = doc.lang !== 'markdown';");
    expect(v).toMatch(/view === 'preview' && framed \? \(\s*<StaticFrame/);
    expect(v).toMatch(/view === 'preview' \? \(\s*<div className="nx-art-md">\s*<Markdown/);
    expect(v).not.toMatch(/allow-same-origin/);
  });
});
