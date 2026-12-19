/**
 * The progress row from the hub's parsed transfer (#571): rows, bars, the
 * stack, the hub capability gate, safe names, Stop turn and closed groups.
 *
 *   cd packages/web && bun test test/next-transfer.test.tsx
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { HubInfo } from '@conclave/core/client';
import { useHub } from '../src/store/store';
import { ProgressRow } from '../src/features/next/chat/ProgressRow';
import { estimates, fillOf, metersOf, shownTransfers, transferName } from '../src/features/next/chat/progress';
import { heldCalls } from '../src/features/chat/toolGroups';

const snap = (items: object[], label?: string) => ({ verb: 'Downloading', ...(label ? { label } : {}), startedAt: Date.now(), revision: 1, items: items as never });
// a server render reads the store's initial state, so the hub goes there (test only)
const hubWith = (features: string[]) => void (useHub.getInitialState().hub = { name: 'h', version: '1', startedAt: 0, devices: 1, defaultModel: 'm', features } as HubInfo);
const row = (p: Partial<Parameters<typeof ProgressRow>[0]>) => renderToStaticMarkup(<ProgressRow output="" status="running" sessionId="s" {...p} />);

afterEach(() => void (useHub.getInitialState().hub = undefined));

describe('meters', () => {
  test('a stated total fills the bar; a bare percent does not (it is printed); nothing measured is indeterminate', () => {
    const [curl, rsync, cp] = metersOf(snap([{ id: 'curl', verb: 'Downloading', unit: 'bytes', done: 318, total: 640, ratePerSec: 21, etaSec: 15 }, { id: 'rsync', verb: 'Copying', unit: 'bytes', done: 1_048_576, percent: 25 }, { id: 'cp', verb: 'Copying' }]));
    expect(curl).toMatchObject({ key: 'curl', unit: 'B', done: 318, total: 640, rate: 21, eta: 15 });
    expect(fillOf(curl)).toBeCloseTo(318 / 640);
    expect(rsync.total).toBeUndefined();
    expect(fillOf(rsync)).toBeUndefined();
    expect(fillOf(cp)).toBeUndefined();
  });

  test('git objects are a count with its unit; its bytes and byte rate are kept', () => {
    expect(metersOf(snap([{ id: 'git', verb: 'Cloning', unit: 'objects', phase: 'Receiving objects', done: 42, total: 100, bytes: 2048, ratePerSec: 512 }]))[0]).toMatchObject({ unit: '', count: 'objects', bytes: 2048, rate: 512 });
  });

  test('four transfers: unfinished first, three rows and +1 more; a row with no total is not finished', () => {
    const m = metersOf(snap([{ id: 'a', verb: 'D', done: 5, total: 5 }, { id: 'b', verb: 'D', done: 1, total: 5 }, { id: 'c', verb: 'D', done: 9 }, { id: 'd', verb: 'D' }]));
    const { shown, more } = shownTransfers(m);
    expect(shown.map((x) => x.key)).toEqual(['b', 'c', 'd']);
    expect(more).toBe(1);
  });

  test('rate and time left expire after 5 s without the amount moving', () => {
    const m = { key: 'k', unit: 'B' as const, done: 50, total: 100, rate: 10, eta: 5 };
    expect(estimates(m, [{ t: 0, done: 50 }], 4000)).toEqual({ eta: 5, rate: 10 });
    expect(estimates(m, [{ t: 0, done: 50 }], 5001)).toEqual({});
  });
});

describe('names', () => {
  test('a URL never gives its user, password or host', () => {
    expect(transferName('curl https://user:example@host.example/', '')).toBeUndefined();
    expect(transferName(undefined, 'Downloading https://user:example@host.example/')).toBeUndefined();
    expect(transferName('curl -O https://user:example@host.example/a/b.tar.gz', '')).toBe('b.tar.gz');
  });

  test('a hub snapshot with no label shows no name from the raw command', () => {
    hubWith(['transfer-progress']);
    const html = row({ command: 'curl https://user:example@host.example/x.bin', transfer: snap([{ id: 'curl', verb: 'Downloading', unit: 'bytes', done: 10, total: 20 }]) });
    expect(html).toContain('Downloading');
    expect(html).not.toContain('x.bin');
    expect(html).not.toContain('host.example');
  });
});

describe('the hub capability', () => {
  test('a hub that parses: no snapshot is no transfer, raw "12/40" is not read', () => {
    hubWith(['transfer-progress']);
    expect(row({ output: '12/40 done\n', command: 'curl -o x https://h/x' })).toBe('');
  });

  test('an older hub: its raw output is still read', () => {
    hubWith(['sessions']);
    expect(row({ output: '12/40 done\n', command: 'curl -o x https://h/x' })).toContain('data-nx-progress');
  });

  test('an older hub: no output yet (it may wait on approval) gives no indeterminate row', () => {
    hubWith(['sessions']);
    expect(row({ output: '', command: 'curl -o x https://h/x', since: Date.now() - 10_000 })).toBe('');
  });
});

describe('the rendered row', () => {
  test('Stop turn is labelled as such and sits outside the progressbar', () => {
    hubWith(['transfer-progress']);
    const html = row({ transfer: snap([{ id: 'curl', verb: 'Downloading', unit: 'bytes', done: 10, total: 20 }], 'a.bin') });
    expect(html).toContain('>Stop turn</button>');
    const bar = /<span role="progressbar"[^>]*>([\s\S]*?)<\/span><button/.exec(html);
    expect(bar).not.toBeNull();
    expect(bar![1]).not.toContain('<button');
  });

  test('a percent-only track prints the percent and stays indeterminate', () => {
    hubWith(['transfer-progress']);
    const html = row({ transfer: snap([{ id: 'rsync', verb: 'Copying', unit: 'bytes', done: 1_048_576, percent: 25 }]) });
    expect(html).toContain('25%');
    expect(html).toContain('data-state="indeterminate"');
    expect(html).not.toContain('progressbar');
  });

  test('git shows its count unit, received bytes and byte rate', () => {
    hubWith(['transfer-progress']);
    const html = row({ transfer: { ...snap([{ id: 'git', verb: 'Cloning', unit: 'objects', phase: 'Receiving objects', done: 42, total: 100, bytes: 2_097_152, ratePerSec: 1_048_576 }]), verb: 'Cloning' } });
    expect(html).toContain(' objects');
    expect(html).toMatch(/2(\.0)? MB/);
    expect(html).toMatch(/1(\.0)? MB\/s/);
  });

  test('more than three transfers: "+N more" is a button', () => {
    hubWith(['transfer-progress']);
    const items = ['a', 'b', 'c', 'd'].map((id) => ({ id, verb: 'Downloading', unit: 'bytes', done: 1, total: 5 }));
    expect(row({ transfer: snap(items) })).toContain('<button type="button" class="nx-prog-more">+1 more</button>');
  });
});

test('a closed group keeps a waiting call and up to three running transfers in view, and counts the rest', () => {
  const calls = ['w', 't1', 't2', 't3', 't4', 'plain'];
  const statuses = ['waiting', 'running', 'running', 'running', 'running', 'running'] as const;
  expect(heldCalls(calls, statuses, (c) => c.startsWith('t'))).toEqual({ held: ['w', 't1', 't2', 't3'], more: 1 });
  expect(heldCalls(calls, statuses, () => false)).toEqual({ held: ['w'], more: 0 });
});
