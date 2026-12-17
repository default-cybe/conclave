/**
 * The desktop start page when the saved hub does not open (src/start.js):
 * a late network at login retries, only a refused token asks to sign in.
 *
 *   bun test packages/desktop/test
 */
import { expect, test } from 'bun:test';
import { afterOpenFailed, pairLink, retryDelay, sameHub, shareAfterConnect, shareByDefault } from '../src/start.js';

const saved = { hubUrl: 'https://hub.example.com/', hasToken: true };

test('a saved hub and token keep trying when the hub cannot be reached', () => {
  expect(afterOpenFailed(saved, 'Cannot reach https://hub.example.com: Dns Failed: failed to lookup address information')).toBe('retry');
  expect(afterOpenFailed(saved, 'The hub answered HTTP 502.')).toBe('retry');
});

test('the hub turning the token away (401/403) shows the sign-in form', () => {
  expect(afterOpenFailed(saved, 'The hub rejected this token or code. Sign in again.')).toBe('form');
});

test('no saved hub or no token shows the sign-in form', () => {
  expect(afterOpenFailed({ hubUrl: null, hasToken: false }, 'No hub is set up yet.')).toBe('form');
  expect(afterOpenFailed({ hubUrl: 'https://hub.example.com/', hasToken: false }, 'Cannot reach')).toBe('form');
});

test('backoff: 1, 2, 4, 8 s, then every 15 s', () => {
  expect([0, 1, 2, 3, 4, 5, 50].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 15_000, 15_000, 15_000]);
});

test('a hub not paired yet starts with "Let the hub use this computer" off', () => {
  const s = { hubUrl: 'https://hub.example.com', runHub: false, computer: true };
  expect(shareByDefault(s, 'connect', 'https://other.example.com')).toBe(false);
  expect(shareByDefault({ hubUrl: null, runHub: false }, 'connect', 'http://127.0.0.1:7717')).toBe(false);
  // the hub the app uses keeps the owner's choice, however the address is typed
  expect(shareByDefault(s, 'connect', 'HTTPS://hub.example.com/')).toBe(true);
  // the owner never chose: off
  expect(shareByDefault({ ...s, computer: undefined }, 'connect', 'https://hub.example.com')).toBe(false);
  expect(shareByDefault({ ...s, computer: false }, 'connect', 'https://hub.example.com')).toBe(false);
  // a hub here stays on by default; another hub while one runs here is new
  expect(shareByDefault({ runHub: true, hubUrl: 'http://127.0.0.1:7717' }, 'local', '')).toBe(true);
  expect(shareByDefault({ runHub: true, hubUrl: 'http://127.0.0.1:7717', computer: true }, 'connect', 'http://127.0.0.1:7717')).toBe(false);
});

test('a pairing link connects by itself only with the hub fingerprint', () => {
  const p = (q) => new URLSearchParams(q);
  expect(pairLink(p('setup=1&hub=https://h.example&code=AB12&fp=70eb&auto=1'))).toBe('connect');
  expect(pairLink(p('setup=1&hub=https://h.example&code=AB12&fp=&auto=1'))).toBe('ask');
  expect(pairLink(p('setup=1&hub=https://h.example&code=AB12&auto=1'))).toBe('ask');
  expect(pairLink(p('setup=1&hub=https://h.example&code=&fp=70eb&auto=1'))).toBe(null);
  expect(pairLink(p('setup=1'))).toBe(null);
  // blank fingerprint or code: not a checked link
  expect(pairLink(p('setup=1&hub=https://h.example&code=AB12&fp=%20%20&auto=1'))).toBe('ask');
  expect(pairLink(p('setup=1&hub=https://h.example&code=%20&fp=70eb&auto=1'))).toBe(null);
  // a hub runs here: connecting stops it, so the owner presses Connect
  expect(pairLink(p('setup=1&hub=https://h.example&code=AB12&fp=70eb&auto=1'), true)).toBe('confirm');
});

test('the same hub: scheme and host in any case, the path as typed', () => {
  expect(sameHub('HTTPS://Hub.Example.com/', 'https://hub.example.com')).toBe(true);
  expect(sameHub('https://h.example/Hub', 'https://h.example/hub')).toBe(false);
  expect(sameHub('', '')).toBe(false);
  expect(sameHub('not a url', 'not a url')).toBe(false);
});

test('connecting shares this computer only as the form showed, and removes sharing only on request', () => {
  const s = { daemon: true, computer: true };
  expect(shareAfterConnect(s, true, false, true)).toBe('enable');
  // the link's other address answered, not the one on the form
  expect(shareAfterConnect(s, true, true, false)).toBe(null);
  // an untouched box that starts off leaves the daemon as it is
  expect(shareAfterConnect(s, false, false, true)).toBe(null);
  expect(shareAfterConnect(s, false, true, true)).toBe('disable');
  expect(shareAfterConnect({ ...s, computer: false }, false, true, true)).toBe(null);
  expect(shareAfterConnect({ ...s, daemon: false }, true, true, true)).toBe(null);
});
