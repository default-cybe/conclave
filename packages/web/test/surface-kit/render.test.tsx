import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { KIT, SURFACE_CATALOG, type SurfaceSpec, type Component } from '@conclave/core/surface/spec';
import { SurfaceView } from '../../src/features/next/surface/kit/SurfaceView';
import { registry } from '../../src/features/next/surface/kit/registry';
import { changesFor, resolve } from '../../src/features/next/surface/kit/bindings';
import { bridgeMessage } from '../../src/features/next/surface/kit/mcpBridge';
import { filter, lookup } from '../../src/features/next/surface/kit/live/photo';

const path = (name: string) => ({ '@path': `/${name}` });
const spec: SurfaceSpec = {
  v: 1, catalogId: SURFACE_CATALOG, placement: 'inline', title: 'Controls', surfaceId: 'test',
  fields: {
    number: { type: 'number', min: -1, max: 1, step: 0.1, writable: true },
    range: { type: 'range', min: 0, max: 3, minGap: 1, writable: true },
    boolean: { type: 'boolean', writable: true }, string: { type: 'string', maxLength: 5, writable: true },
    enum: { type: 'enum', options: [{ id: 'a', label: 'A' }], writable: true },
    points: { type: 'points', maxPoints: 10, x: [0, 1], y: [0, 1], writable: true },
    color: { type: 'color', writable: true }, rows: { type: 'records', key: 'uuid' },
  },
  dataModel: { number: 0, range: [0, 2], boolean: false, string: 'hello', enum: 'a', points: [{ x: 0, y: 1 }], color: '#00ccff', rows: [{ uuid: 'x1', title: 'Proof', x: 1, y: 2 }] },
  actions: { apply: { label: 'Apply', submit: true } }, assets: { photo: { path: '/local/photo.jpg' } },
};
function render(...components: Component[]) {
  return renderToStaticMarkup(<SurfaceView spec={{ ...spec, components }} dataModel={spec.dataModel} assetUrl={() => 'blob:preview'} onInvoke={() => { throw Error(); }} onCommit={() => { throw Error(); }} />);
}
const props = { Image: { source: 'photo' }, Compare: { before: 'photo', after: 'photo' }, Waveform: { source: 'photo' }, Video: { source: 'photo' },
  Table: { rows: path('rows') }, Chart: { rows: path('rows') }, Timeline: { items: path('rows') }, Graph: { nodes: path('rows') }, Board: { cards: path('rows') }, Log: { stream: path('rows') },
  Metric: { value: path('number') }, Progress: { done: 1, total: 2 }, Text: { text: path('string') }, Button: { action: { event: { name: 'apply' } } } };

test('render every entry in the live catalog without effects', () => {
  expect(Object.keys(registry).sort()).toEqual(Object.keys(KIT).sort());
  for (const [name, kit] of Object.entries(KIT)) {
    const children = kit.children ? ['first', 'second'] : undefined;
    const html = render({ id: 'root', component: name as Component['component'], label: name, ...(children && { children }), ...(kit.binds ? { value: path(kit.binds[0]) } : props[name as keyof typeof props]) },
      ...(children ?? []).map(id => ({ id, component: 'Text' as const, text: id })));
    expect(html).toContain(`data-kit="${name}"`);
    expect(html).not.toContain('/local/photo.jpg');
  }
});
test('rejects invalid trees and wrong writable bindings; escapes plain text', () => {
  expect(render({ id: 'root', component: 'Group', children: ['root'] })).toContain('invalid surface');
  expect(render({ id: 'root', component: 'Slider', label: 'Bad', value: path('rows') })).toContain('invalid surface');
  expect(render({ id: 'root', component: 'Text', text: '<script>bad()</script>' })).toContain('&lt;script&gt;');
  expect(render({ id: 'root', component: 'Group', children: { path: '/rows', componentId: 't' } }, { id: 't', component: 'Text', text: 'Test' })).toContain('Proof');
});
test('changes are atomic and obey ranges, steps, bounds and schema writability', () => {
  for (const patch of [{ number: Infinity }, { boolean: 1 }, { number: 0.05 }, { number: 2 }, { range: [1, 1] }, { number: 0, rows: [] }, { extra: 1 }, { string: 'longer' }, { constructor: 1 }]) expect(changesFor(spec.fields, patch)).toBeNull();
  expect(changesFor(spec.fields, { number: -0.5 })).toEqual([{ field: 'number', value: -0.5 }]);
});
test('surface channel rejects action methods even with declared names and valid values', () => {
  const message = (method: string, params: unknown) => bridgeMessage({ jsonrpc: '2.0', method, params }, spec.fields);
  for (const method of ['tools/call', 'ui/message', 'ui/open-link', 'invoke', 'unknown']) expect(message(method, { name: 'apply' })).toBeNull();
  expect(message('ui/update-model-context', { number: 0, rows: [] })).toBeNull();
  expect(message('ui/update-model-context', { number: 1 })?.type).toBe('edit');
  expect(message('ui/notifications/size-changed', { height: 9999 })).toEqual({ type: 'size', height: 640 });
});
test('photo ops consume bound values; curves and tone operations change pixels', () => {
  const c: Component = { id: 'root', component: 'Image', adjust: { exposure: path('number') } };
  expect(resolve(c, { number: 1 }).adjust).toEqual({ exposure: 1 });
  expect(filter({ hue: 30, contrast: 70, blur: 2 })).toBe('contrast(70%) hue-rotate(30deg) blur(2px)');
  expect(lookup({ exposure: 1 })[0][100]).toBe(200);
  expect(lookup({ curve: [{ x: 0, y: 1 }, { x: 1, y: 0 }] })[0][0]).toBe(255);
  for (const key of ['temperature', 'tint', 'shadows', 'highlights', 'gamma', 'levels']) expect(lookup({ [key]: 50 })[0][100]).not.toBe(100);
  expect(lookup({ curve: [{ x: 0, y: 1 }, { x: 1, y: 0 }] })[0][100]).toBe(155);
});
