/**
 * Edit rewinds the transcript held in the store (src/store/store.ts rewoundTo):
 * once the hub confirms the rewind, the edited message and what came after it
 * leave, so the old message and its reply never show next to the new one.
 *
 *   bun test packages/web/test/store-rewind.test.ts
 */
import { beforeEach, expect, test } from 'bun:test';
import type { EngineEvent, Message, Session } from '@conclave/core/types';
import { applyEvent, rewoundTo, stopLive, useHub } from '../src/store/store';

let n = 0;
const send = (e: EngineEvent) => applyEvent({ ...e, seq: ++n, ts: 1000 + n } as Parameters<typeof applyEvent>[0]);
const msg = (id: string, role: Message['role'], seq: number): Message => ({ id, sessionId: 's1', seq, role, kind: 'normal', content: [{ type: 'text', text: id }], createdAt: seq });

beforeEach(() => stopLive());

test('editing a middle message keeps only the messages before it, then the edited one', () => {
  for (const m of [msg('u1', 'user', 1), msg('a1', 'assistant', 2), msg('u2', 'user', 3), msg('a2', 'assistant', 4)]) send({ type: 'message.created', message: m });
  const session = { id: 's1', status: 'idle', stats: { messages: 2 } } as unknown as Session;
  // Edit on u2: the hub keeps up to seq 2 and answers with the session
  rewoundTo(session, 2);
  send({ type: 'message.created', message: msg('u2-edited', 'user', 3) });
  const s = useHub.getState();
  expect(s.messages.s1.map((m) => m.id)).toEqual(['u1', 'a1', 'u2-edited']);
  expect(s.sessions.s1).toBe(session);
});
