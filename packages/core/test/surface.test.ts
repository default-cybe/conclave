import { expect, test } from 'bun:test';
import { applyPatch, FIELD_EXAMPLES, KIT, renderRun, surfaceContract, validateSurface, type SurfaceSpec } from '../src/surface/spec';

const spec: SurfaceSpec = {
  v: 1, catalogId: 'conclave:kit/1', surfaceId: 'mix', title: 'Mix', placement: 'panel',
  fields: { gain: { type: 'number', min: -2, max: 2, step: 0.1, writable: true } }, dataModel: { gain: 0 },
  components: [{ id: 'root', component: 'Slider', label: 'Gain', value: { '@path': '/gain' } }],
};

test('surface schema checks tree, caps, bindings, actions and field values', () => {
  expect(validateSurface(spec).ok).toBe(true);
  for (const change of [
    { html: 'not both' }, { surfaceId: '__proto__' }, { v: 2 }, { placement: 'modal' }, { fields: {} },
    { dataModel: { gain: 3 } }, { dataModel: { gain: '1' } }, { dataModel: { gain: 0.06 } },
    { dataModel: { gain: Infinity } }, { dataModel: { gain: 0, extra: 1 } }, { actions: { apply: { label: 'Apply', run: 'missing' } } },
    { fields: { gain: { type: 'number', min: -2, max: 2, writable: false } } },
    { components: [{ id: 'root', component: 'Group', children: ['root'] }] },
    { components: [{ id: 'root', component: 'Group', children: ['missing'] }] },
    { components: [{ id: 'root', component: 'Text', text: 'x', onclick: 'alert()' }] },
    { components: [{ id: 'root', component: 'iframe' }] }, { components: Array(201).fill(spec.components![0]) },
    { components: [{ ...spec.components![0], value: { '@path': '/constructor' } }] },
    { components: [{ ...spec.components![0], component: 'Toggle' }] },
  ]) expect(validateSurface({ ...spec, ...change }).ok).toBe(false);
  for (const path of ['/__proto__','/gain/constructor','/gain/0/x']) expect(() => applyPatch(spec.dataModel,[{op:'remove',path}])).toThrow();
});

test('the rules the model reads are the ones the validator applies, and a refusal says what it expected', () => {
  for (const { field, value } of Object.values(FIELD_EXAMPLES)) {
    expect(validateSurface({ ...spec, fields: { ...spec.fields, extra: field }, dataModel: { gain: 0, extra: value } }).ok).toBe(true);
  }
  for (const name of Object.keys(KIT)) expect(surfaceContract()).toContain(`\n${name}: `);
  const refusal = (change: object) => {
    const r = validateSurface({ ...spec, ...change });
    return r.ok ? '' : `${r.errors[0]!.path}: ${r.errors[0]!.message}`;
  };
  // the mistake models make most: the limits on the control
  expect(refusal({ components: [{ ...spec.components![0], min: 0 }] })).toMatch(/^\/components\/0\/min: expected Slider: value bound to a writable number field.*go on the field/);
  expect(refusal({ components: [{ id: 'root', component: 'Knob' }] })).toContain('a component from: Slider, Dial');
  expect(refusal({ components: [{ id: 'root', component: 'Group', children: ['missing'] }] })).toContain('one tree from id "root"');
  expect(refusal({ fields: { gain: { type: 'number' } } })).toContain('"type":"number","min":0,"max":10');
  expect(refusal({ dataModel: {} })).toContain('/dataModel/gain: the value must fit the field {"type":"number","min":-2');
  expect(refusal({ extra: 1 })).toContain('no other keys');
});

test('run interpolation accepts typed values only, never arbitrary shell syntax or free text', () => {
  const run = (command: string) => ({ tool: 'Bash' as const, on: 'action' as const, input: { command } });
  const s: SurfaceSpec = { ...spec, fields: { ...spec.fields, name: { type: 'string', maxLength: 40 } }, dataModel: { gain: 1, name: 'valid' } };
  expect(renderRun(s, run('echo {{gain|pow2}}')).command).toBe('echo 2');
  for (const command of ['echo {{name}}', 'echo {{gain|eval}}', 'echo {{unknown}}', '{{gain}} x', 'echo x;echo y', 'echo $(id)', 'echo {{asset:no}}', 'echo {{out:sh}}']) {
    expect(validateSurface({ ...s, runs: { export: run(command) } }).ok).toBe(false);
  }
  expect(() => renderRun({...s,dataModel:{gain:'1; echo bad'}},run('echo {{gain}}'))).toThrow();
  expect(() => renderRun({...s,assets:{pic:{path:'x'}}},run('echo {{asset:pic}}'),{pic:"/tmp/a'b"})).toThrow();
});
