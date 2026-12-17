/**
 * Home's words under the greeting, from real data only (r7 DESIGN.md §1.3):
 * which device needs you, which one is busy, which one holds a message while
 * offline, else how quiet it is. Pure, so test/next-home-live.test.ts checks
 * every branch. The boats read the same device states, so the line and the
 * lake never disagree.
 */
import type { ApprovalRequest, Device, QuestionRequest, Session } from '@conclave/core/types';

export interface DeviceState {
  id: string;
  name: string;
  online: boolean;
  lastSeenAt?: number;
  os?: string;
  /** Approvals and questions waiting on a session on this device. */
  needs: number;
  /** Sessions running on it now. */
  running: number;
  /** A message waits for it while it is offline. */
  held: boolean;
  /** 0 needs you, 1 running, 2 online and idle, 3 offline. */
  rank: 0 | 1 | 2 | 3;
  /** The session to open for its request (the request's top session). */
  askSession?: string;
}

type Ask = Pick<ApprovalRequest | QuestionRequest, 'sessionId' | 'rootSessionId'>;

/** Every device with what it is doing, needs-you first, then running, idle, offline; by name inside a rank. */
export function deviceStates(devices: Device[], sessions: Record<string, Pick<Session, 'device' | 'status' | 'archived'>>, asks: Ask[], queued: Record<string, unknown[] | undefined> = {}): DeviceState[] {
  const out = devices.map((d): DeviceState => ({ id: d.id, name: d.name || d.id, online: d.online, lastSeenAt: d.lastSeenAt, os: d.info?.platform, needs: 0, running: 0, held: false, rank: 2 }));
  const byId = new Map(out.map((d) => [d.id, d]));
  for (const a of asks) {
    const d = byId.get(sessions[a.sessionId]?.device ?? '');
    if (!d) continue;
    d.needs++;
    d.askSession ??= a.rootSessionId ?? a.sessionId;
  }
  for (const [id, s] of Object.entries(sessions)) {
    const d = byId.get(s.device);
    if (!d || s.archived) continue;
    if (s.status === 'running') d.running++;
    if (!d.online && queued[id]?.length) d.held = true;
  }
  for (const d of out) d.rank = d.needs ? 0 : !d.online ? 3 : d.running ? 1 : 2;
  return out.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
}

const hhmm = (t: number) => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * The live line: who needs your OK, the busiest device, an offline device
 * holding a message, else "All quiet". Two clauses at most on a computer,
 * one on a phone. `link` is set only when there are no devices.
 */
export function liveLine(states: DeviceState[], o: { phone?: boolean; unplaced?: number } = {}): { text: string; link?: { label: string; href: string } } {
  if (!states.length && !o.unplaced) return { text: 'No devices yet.', link: { label: 'Connect a device', href: '/settings/devices' } };
  const clauses: string[] = [];
  const need = states.filter((d) => d.needs);
  if (need.length === 1) clauses.push(`${need[0].name} needs your OK.`);
  else if (need.length > 1) clauses.push(`${need.length} devices need you.`);
  else if (o.unplaced) clauses.push(o.unplaced === 1 ? 'A request needs your OK.' : `${o.unplaced} requests need your OK.`);
  const busy = states.filter((d) => d.running && !d.needs).sort((a, b) => b.running - a.running)[0];
  if (busy) clauses.push(`${busy.name} is running ${busy.running} ${busy.running === 1 ? 'agent' : 'agents'}.`);
  const held = states.find((d) => d.held && !d.online);
  if (held && held.lastSeenAt) clauses.push(`${held.name} is offline since ${hhmm(held.lastSeenAt)}.`);
  if (!clauses.length) {
    const on = states.filter((d) => d.online).length;
    clauses.push(on ? `All quiet. ${on} ${on === 1 ? 'device' : 'devices'} online.` : 'All quiet. Every device is offline.');
  }
  return { text: clauses.slice(0, o.phone ? 1 : 2).join(' ') };
}

/** "Good evening, Kai": by the local hour; the first word of the name, left out when longer than 14 letters. */
export function heroGreeting(hour: number, name?: string): string {
  const part = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = name?.trim().split(/\s+/)[0];
  return first && first.length <= 14 ? `${part}, ${first}` : part;
}
