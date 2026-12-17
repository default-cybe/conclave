/**
 * Thinking Off for Gemini 2.5 Flash and Flash-Lite (providers/effort.ts,
 * gemini.ts geminiThinkingConfig): the picker offers Off and the request
 * sends thinkingBudget 0 with no summaries. 2.5 Pro cannot turn off.
 *
 *   bun test packages/core/test/providers/gemini-thinking.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { lookupModel } from '../../src/providers/catalog';
import { clampEffort, modelEffort } from '../../src/providers/effort';
import { geminiThinkingConfig } from '../../src/providers/gemini';
import type { ChatRequest } from '../../src/providers/types';

const req = (model: string, thinking: ChatRequest['thinking']): ChatRequest => ({ model, system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], thinking });

describe('Gemini 2.5 thinking off', () => {
  for (const model of ['gemini-2.5-flash', 'gemini-2.5-flash-lite']) {
    test(`${model} offers Off and sends a zero budget without summaries`, () => {
      const e = modelEffort(model, true, 'gemini');
      expect(e?.off).toBe(true);
      expect(clampEffort('off', e)).toBe('off');
      const info = { ...lookupModel('google', model), thinking: true };
      expect(geminiThinkingConfig(model, req(model, { off: true }), info)).toEqual({ thinkingBudget: 0 });
    });
  }

  test('2.5 Pro keeps its minimum: no Off, and off sends no zero budget', () => {
    const e = modelEffort('gemini-2.5-pro', true, 'gemini');
    expect(e?.off).toBe(false);
    expect(clampEffort('off', e)).toBe('low');
    const info = { ...lookupModel('google', 'gemini-2.5-pro'), thinking: true };
    expect(geminiThinkingConfig('gemini-2.5-pro', req('gemini-2.5-pro', { off: true }), info)).toEqual({ includeThoughts: true });
  });
});
