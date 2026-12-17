/**
 * /api/ws fan-out cost (ws/clients.ts broadcast): a socket whose filter skips
 * the event builds no frame, and one dispatch stringifies each account's view
 * once, while every account still gets its own exact view.
 */
import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';
import type { ServerWebSocket } from 'bun';
import type { EngineEventEnvelope } from '@conclave/core/types.ts';
import { sharedChatEventView } from '@conclave/core/people/shared-chats.ts';
import { ClientHub, type ClientSocketData } from '../src/ws/clients';
import { startHub, type TestHub } from './helpers';

let hub: TestHub;
let alice: string;
let bob: string;
let chat: { id: string };

beforeAll(async () => {
  hub = startHub();
  alice = hub.engine.people.create({ name: 'alice-bc', displayName: 'Alice' }).id;
  bob = hub.engine.people.create({ name: 'bob-bc', displayName: 'Bob' }).id;
  const aliceToken = hub.running.conclave.ctx.auth.clients.create({ name: 'alice phone', accountId: alice }).token;
  chat = await hub.engine.createSession({ kind: 'chat', title: 'Broadcast' }, 'owner');
  expect((await hub.api(`/api/sessions/${chat.id}/participants`, { method: 'POST', json: { party: `account:${alice}` } })).status).toBe(200);
  expect((await hub.api(`/api/chats/invites/${chat.id}/accept`, { method: 'POST', token: aliceToken, json: {} })).status).toBe(200);
});
afterAll(() => hub.stop());

function fakeSocket(accountId: string | undefined, filter: Set<string> | null) {
  const sent: string[] = [];
  const ws = {
    data: { kind: 'client', clientId: accountId ?? 'owner', accountId, filter } as ClientSocketData,
    send: (f: string) => void sent.push(f),
    getBufferedAmount: () => 0,
    close: () => undefined,
  };
  return { ws: ws as unknown as ServerWebSocket<ClientSocketData>, sent };
}

/** The envelope the bus stamps for an event, caught from the bus itself. */
function capture(emit: () => void, match: (e: EngineEventEnvelope) => boolean): EngineEventEnvelope {
  let got: EngineEventEnvelope | undefined;
  const off = hub.engine.bus.on((e) => {
    if (!got && match(e)) got = e;
  });
  emit();
  off();
  if (!got) throw new Error('no event');
  return got;
}

test('sockets whose filter skips a live delta cost no stringify', () => {
  const clients = new ClientHub(hub.engine);
  try {
    const socks = Array.from({ length: 8 }, () => fakeSocket(undefined, new Set(['some-other-session'])));
    for (const s of socks) clients.open(s.ws);
    const e = capture(
      () => hub.engine.bus.emit({ type: 'message.delta', sessionId: chat.id, messageId: 'm1', index: 0, kind: 'text', text: 'x'.repeat(10_000) }),
      (x) => x.type === 'message.delta',
    );
    const stringify = spyOn(JSON, 'stringify');
    try {
      clients.broadcast(e);
      expect(stringify).toHaveBeenCalledTimes(0);
    } finally {
      stringify.mockRestore();
    }
    for (const s of socks) expect(s.sent.filter((f) => f.includes('message.delta'))).toEqual([]);
  } finally {
    clients.dispose();
  }
});

test('one stringify per account view; owner and member sockets get their own exact frames, others none', () => {
  const clients = new ClientHub(hub.engine);
  try {
    const owners = [fakeSocket(undefined, null), fakeSocket('owner', null), fakeSocket(undefined, null)];
    const alices = [fakeSocket(alice, null), fakeSocket(alice, null)];
    const bobs = [fakeSocket(bob, null)];
    const all = [...owners, ...alices, ...bobs];
    for (const s of all) clients.open(s.ws);
    const e = capture(
      () =>
        hub.engine.addMessage(chat.id, {
          role: 'assistant',
          kind: 'normal',
          model: 'm',
          content: [
            { type: 'text', text: 'broadcast text' },
            { type: 'tool_result', toolUseId: 'tb', content: 'broadcast-secret-output' },
          ],
        }),
      (x) => x.type === 'message.created',
    );
    for (const s of all) s.sent.length = 0;
    const ownerView = JSON.stringify(e);
    const aliceView = JSON.stringify(sharedChatEventView(hub.engine.repos.db, e, alice));
    const stringify = spyOn(JSON, 'stringify');
    try {
      clients.broadcast(e);
      expect(stringify).toHaveBeenCalledTimes(2);
    } finally {
      stringify.mockRestore();
    }
    for (const s of owners) expect(s.sent).toEqual([ownerView]);
    for (const s of alices) expect(s.sent).toEqual([aliceView]);
    expect(aliceView).not.toContain('broadcast-secret-output');
    expect(ownerView).toContain('broadcast-secret-output');
    expect(bobs[0].sent).toEqual([]);
  } finally {
    clients.dispose();
  }
});

/** A socket whose send() queues `cost` bytes per frame and returns what Bun would (0 when dropped). */
function replaySocket(cost: number, result: number) {
  const s = fakeSocket(undefined, null);
  let buffered = 0;
  let closed = 0;
  s.ws.getBufferedAmount = () => buffered;
  s.ws.send = ((f: string) => {
    s.sent.push(f);
    buffered += cost;
    return result;
  }) as typeof s.ws.send;
  s.ws.close = (() => void closed++) as typeof s.ws.close;
  return { ...s, setBuffered: (n: number) => void (buffered = n), closed: () => closed };
}

function replay(clients: ClientHub, s: { ws: ServerWebSocket<ClientSocketData>; sent: string[] }, ids: string[], buffered: (n: number) => void, at = 0) {
  const start = hub.engine.bus.currentSeq;
  for (const id of ids) hub.engine.bus.emit({ type: 'routine.deleted', routineId: id, accountId: 'owner' });
  s.sent.length = 0;
  buffered(at);
  clients.message(s.ws, JSON.stringify({ type: 'since', seq: start }));
}

test('a since replay stops below Bun\'s 16 MiB backpressure limit and asks for a resync', () => {
  const clients = new ClientHub(hub.engine);
  try {
    const s = replaySocket(3 * 1024 * 1024, 100);
    clients.open(s.ws);
    replay(clients, s, ['rt_0', 'rt_1', 'rt_2', 'rt_3', 'rt_4'], s.setBuffered);
    // 0, 3 and 6 MiB queued go out; at 9 MiB the resync goes instead of the rest
    expect(s.sent).toHaveLength(4);
    expect(JSON.parse(s.sent[3]).type).toBe('resync');
    expect(s.closed()).toBe(0);
  } finally {
    clients.dispose();
  }
});

test('a since replay counts the next frame\'s bytes against the cap', () => {
  const clients = new ClientHub(hub.engine);
  try {
    const s = replaySocket(0, 100);
    clients.open(s.ws);
    replay(clients, s, ['rt_small', `rt_${'x'.repeat(2 * 1024 * 1024)}`, 'rt_after'], s.setBuffered, 7 * 1024 * 1024);
    expect(s.sent).toHaveLength(2);
    expect(JSON.parse(s.sent[0]).routineId).toBe('rt_small');
    expect(JSON.parse(s.sent[1]).type).toBe('resync');
  } finally {
    clients.dispose();
  }
});

test('a since replay closes the socket when Bun drops a frame, never skipping it silently', () => {
  const clients = new ClientHub(hub.engine);
  try {
    const s = replaySocket(0, 0);
    clients.open(s.ws);
    replay(clients, s, ['rt_a', 'rt_b', 'rt_c'], s.setBuffered);
    expect(s.sent).toHaveLength(1);
    expect(s.closed()).toBe(1);
  } finally {
    clients.dispose();
  }
});
