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
import type { Session } from '@conclave/core/types';
import { api, connectClient } from '../src/lib/api';
import { peopleChanged, useParticipants } from '../src/features/chat/shared';

const saved: Record<string, unknown> = {};
const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver'];

class Quiet {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => {
  const req = createRequire(join(import.meta.dir, '../../core/package.json'));
  const { parseHTML } = req('linkedom');
  const dom = parseHTML('<!doctype html><html><body></body></html>');
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  const store = new Map<string, string>();
  dom.window.matchMedia = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  g.window = dom.window;
  g.document = dom.document;
  g.navigator = dom.window.navigator;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.matchMedia = dom.window.matchMedia;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = () => ({ getPropertyValue: () => '' });
  g.MutationObserver = Quiet;
  g.ResizeObserver = Quiet;
  g.IntersectionObserver = Quiet;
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

test('another sign-in never sees the last one\'s people, not even from a fetch still running', async () => {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  await connectClient({ baseUrl: 'http://hub.test', token: 'owner' });
  Object.assign(api(), { chatParticipants: () => Bun.sleep(20).then(() => [row('seat-owner-only')]) });
  let seen = '';
  function View() {
    const { rows } = useParticipants('ses_x', true);
    seen = (rows ?? []).map((r) => r.name).join(',');
    return null;
  }
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(<View />));
  await act(async () => root.unmount());
  // /connect swaps the client while the owner's fetch still runs
  await connectClient({ baseUrl: 'http://hub.test', token: 'member' });
  Object.assign(api(), { chatParticipants: () => Bun.sleep(40).then(() => [row('member-view')]) });
  const again = createRoot(document.createElement('div'));
  await act(async () => again.render(<View />));
  await act(() => Bun.sleep(25));
  expect(seen).toBe('');
  await act(() => Bun.sleep(40));
  expect(seen).toBe('member-view');
  await act(async () => again.unmount());
});

test('inviting someone from the people sheet reads the people once', async () => {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { PeopleSheet } = await import('../src/features/chat/shared');
  await connectClient({ baseUrl: 'http://hub.test', token: 't2' });
  let reads = 0;
  Object.assign(api(), {
    chatParticipants: async () => (reads++, [row('ana')]),
    contacts: async () => [{ party: 'account:cy', name: 'Cy' }],
    inviteChatParticipant: async () => ({ accountId: 'cy', name: 'Cy', state: 'invited' }),
    sharedChats: async () => [],
  });
  const session = { id: 'ses_inv', kind: 'chat', title: 'x' } as unknown as Session;
  const { Router } = await import('wouter');
  const { memoryLocation } = await import('wouter/memory-location');
  const root = createRoot(document.createElement('div'));
  await act(async () =>
    root.render(
      <Router hook={memoryLocation({ path: '/s/ses_inv' }).hook}>
        <PeopleSheet session={session} open onClose={() => {}} />
      </Router>,
    ),
  );
  await act(() => Bun.sleep(20));
  expect(reads).toBe(1);
  const click = async (pick: (b: Element) => boolean) => {
    const b = [...document.querySelectorAll('button')].find(pick);
    if (!b) throw new Error(`no button among ${[...document.querySelectorAll('button')].map((x) => x.textContent).join(' | ')}`);
    await act(async () => void b.dispatchEvent(new window.Event('click', { bubbles: true })));
    await act(() => Bun.sleep(20));
  };
  await click((b) => b.textContent?.trim() === 'Add people…');
  await click((b) => b.getAttribute('role') === 'radio' && !!b.textContent?.includes('Cy'));
  await click((b) => b.textContent?.trim() === 'Add');
  expect(reads).toBe(2);
  await act(async () => root.unmount());
});
