/**
 * Next Home's live line and device states (features/next/home/liveLine.ts):
 * one case per branch, the phone's one clause, and the greeting's name rule.
 */
import { describe, expect, test } from 'bun:test';
import type { Device } from '@conclave/core/types';
import { deviceStates, heroGreeting, liveLine } from '../src/features/next/home/liveLine';

const dev = (id: string, online = true, lastSeenAt = new Date(2026, 11, 16, 9, 4).getTime()): Device => ({ id, name: id, online, lastSeenAt, roots: [], createdAt: 0 }) as Device;
const sessions = {
  s1: { device: 'mac', status: 'running', archived: false },
  s2: { device: 'mac', status: 'running', archived: false },
  s3: { device: 'ipad', status: 'waiting_approval', archived: false },
  s4: { device: 'pixel', status: 'idle', archived: false },
  s5: { device: 'mac', status: 'running', archived: true },
} as const;

describe('deviceStates', () => {
  test('ranks needs-you, running, idle, offline; counts only live sessions', () => {
    const s = deviceStates([dev('web'), dev('pixel', false), dev('mac'), dev('ipad')], sessions, [{ sessionId: 's3', rootSessionId: 'root3' }]);
    expect(s.map((d) => [d.id, d.rank])).toEqual([['ipad', 0], ['mac', 1], ['web', 2], ['pixel', 3]]);
    expect(s[0].askSession).toBe('root3');
    expect(s[1].running).toBe(2);
  });
  test('an offline device with a queued message holds it', () => {
    const s = deviceStates([dev('pixel', false)], sessions, [], { s4: [{}] });
    expect(s[0].held).toBe(true);
  });
});

describe('liveLine', () => {
  test('one device needs you, then the busiest', () => {
    const s = deviceStates([dev('mac'), dev('ipad')], sessions, [{ sessionId: 's3' }]);
    expect(liveLine(s).text).toBe('ipad needs your OK. mac is running 2 agents.');
    expect(liveLine(s, { phone: true }).text).toBe('ipad needs your OK.');
  });
  test('several devices need you', () => {
    const s = deviceStates([dev('mac'), dev('ipad')], sessions, [{ sessionId: 's3' }, { sessionId: 's1' }]);
    expect(liveLine(s).text).toBe('2 devices need you.');
  });
  test('running only', () => {
    expect(liveLine(deviceStates([dev('mac')], sessions, [])).text).toBe('mac is running 2 agents.');
  });
  test('offline with a held message', () => {
    expect(liveLine(deviceStates([dev('pixel', false)], sessions, [], { s4: [{}] })).text).toBe('pixel is offline since 09:04.');
  });
  test('all quiet', () => {
    expect(liveLine(deviceStates([dev('web'), dev('tv')], {}, [])).text).toBe('All quiet. 2 devices online.');
  });
  test('no devices', () => {
    expect(liveLine([])).toEqual({ text: 'No devices yet.', link: { label: 'Connect a device', href: '/settings/devices' } });
  });
  test('a request on no known device still shows', () => {
    expect(liveLine([], { unplaced: 2 }).text).toBe('2 requests need your OK.');
  });
});

describe('heroGreeting', () => {
  test('by hour, first word, long names dropped', () => {
    expect(heroGreeting(3, 'Kai')).toBe('Good night, Kai');
    expect(heroGreeting(9, 'Kaivalya Ahir')).toBe('Good morning, Kaivalya');
    expect(heroGreeting(14)).toBe('Good afternoon');
    expect(heroGreeting(20, 'Bartholomewsonius')).toBe('Good evening');
  });
});

import { groupKind, hueOf } from '../src/lib/sidebar';
describe('side panel groups (Next)', () => {
  test('kind by key', () => {
    expect(['today', 'pinned', 'chats', 'p:1', 'f:conclave', 'd:mac'].map(groupKind)).toEqual(['date', 'date', 'date', 'project', 'project', 'device']);
  });
  test('hue is stable and in range', () => {
    expect(hueOf('p:abc')).toBe(hueOf('p:abc'));
    expect(hueOf('p:abc')).toBeGreaterThanOrEqual(0);
    expect(hueOf('p:abc')).toBeLessThan(360);
  });
});
