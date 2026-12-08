import { describe, expect, test } from 'bun:test';
import { classifyHttpError } from '../../src/providers/errors';
import { accessProgramError, hardwareKeySkipWords, hardwareKeyWords } from '../../src/providers/access-programs';
import { subagentModel, type ModelHost } from '../../src/extensions/agent-model';
import type { ConclaveConfig } from '../../src/config/schema';

const TEXT = "You're approved for Daybreak Blue, but this response cannot be shown as this session was not authenticated with one of your authorized hardware keys.";

describe('Daybreak hardware-key error', () => {
  test('maps to plain words naming the account', () => {
    expect(accessProgramError(undefined, TEXT, 'personal-gpt')).toBe(hardwareKeyWords('personal-gpt'));
    expect(hardwareKeyWords('personal-gpt')).toStartWith('personal-gpt is approved for Daybreak Blue, but its sign-in did not use your hardware key.');
    expect(accessProgramError('cyber_policy', 'Use a hardware key to sign in.')).toBe(hardwareKeyWords());
  });

  test('CLIProxyAPI 500 is an auth problem, not retried and not a refusal', () => {
    const e = classifyHttpError('cliproxy', 500, undefined, JSON.stringify({ error: { type: 'invalid_request', message: TEXT } }));
    expect(e.kind).toBe('auth');
    expect(e.code).toBe('hardware_key');
    expect(e.retryable).toBe(false);
    expect(e.message).toContain('Settings > AI connections > Subscriptions');
  });

  test('other access program errors keep their kind', () => {
    const e = classifyHttpError('cliproxy', 400, undefined, JSON.stringify({ error: { code: 'unsupported_access_program', message: 'no' } }));
    expect(e.kind).toBe('bad_request');
    expect(e.code).toBeUndefined();
  });
});

describe('Security role skips a marked Daybreak entry', () => {
  const blue = 'cliproxy/personal-gpt/gpt-daybreak-blue-latest';
  const host = (marked: string[]): ModelHost => ({
    config: { get: () => ({ providers: {} }) as unknown as ConclaveConfig },
    isUsable: () => true,
    hardwareKeyBlocked: (ref) => (marked.includes(ref) ? 'personal-gpt' : undefined),
  });

  test('moves to the next entry with a one-line notice', () => {
    const notes: string[] = [];
    expect(subagentModel(host([blue]), undefined, blue, 'parent/m', undefined, ['zai/glm-5.3'], (n) => notes.push(n))).toBe('zai/glm-5.3');
    expect(notes).toEqual([hardwareKeySkipWords('personal-gpt', 'zai/glm-5.3')]);
    expect(notes[0]).toBe('Daybreak Blue on personal-gpt needs a hardware-key sign-in; used zai/glm-5.3.');
  });

  test('an unmarked plan keeps Daybreak, and a member host marks separately', () => {
    const notes: string[] = [];
    expect(subagentModel(host([]), undefined, blue, 'parent/m', undefined, ['zai/glm-5.3'], (n) => notes.push(n))).toBe(blue);
    expect(subagentModel(host(['cliproxy/other/gpt-daybreak-blue-latest']), undefined, blue, 'parent/m', undefined, ['zai/glm-5.3'])).toBe(blue);
    expect(notes).toEqual([]);
  });
});
