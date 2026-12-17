/**
 * A chat's people (features/chat/shared.tsx useParticipants): the header and
 * the composer read one copy, fetched once when both open the chat, and a
 * change to the people fetches it again for both.
 *
 *   bun test packages/web/test/chat-participants.test.tsx
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { ChatParticipantDto } from '@conclave/core/client';
import { api, connectClient } from '../src/lib/api';
import { peopleChanged, useParticipants } from '../src/features/chat/shared';

const saved: Record<string, unknown> = {};
const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'IS_REACT_ACT_ENVIRONMENT'];

beforeAll(() => {
  const req = createRequire(join(import.meta.dir, '../../core/package.json'));
  const { parseHTML } = req('linkedom');
  const dom = parseHTML('<!doctype html><html><body></body></html>');
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  g.window = dom.window;
  g.document = dom.document;
  g.navigator = dom.window.navigator;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(() => {
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

const row = (name: string) => ({ accountId: name, name, state: 'active' }) as ChatParticipantDto;

test('two views of a chat share one fetch and see the same people, before and after a change', async () => {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  await connectClient({ baseUrl: 'http://hub.test', token: 't' });
  let calls = 0;
  let answer = [row('ana')];
  Object.assign(api(), {
    chatParticipants: async () => {
      calls++;
      await Bun.sleep(5);
      return answer;
    },
  });
  const seen: Record<string, string> = {};
  function View({ name }: { name: string }) {
    const { rows } = useParticipants('ses_p', true);
    seen[name] = (rows ?? []).map((r) => r.name).join(',');
    return null;
  }
  const root = createRoot(document.createElement('div'));
  await act(async () => {
    root.render(
      <>
        <View name="header" />
        <View name="composer" />
      </>,
    );
  });
  // the effects that ask run as act ends: let the answer land
  await act(() => Bun.sleep(30));
  expect(calls).toBe(1);
  expect(seen).toEqual({ header: 'ana', composer: 'ana' });

  answer = [row('ana'), row('ben')];
  await act(async () => {
    peopleChanged('ses_p');
    await Bun.sleep(30);
  });
  expect(calls).toBe(2);
  expect(seen).toEqual({ header: 'ana,ben', composer: 'ana,ben' });
  await act(async () => root.unmount());
});
