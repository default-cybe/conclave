/**
 * Up and Down in the composer walk the messages you sent in this session,
 * like a shell: Up loads the previous one, Down walks forward and at the end
 * brings back what you were typing. Logic only; Composer.tsx and
 * ChatComposer.tsx call it from their key handlers.
 */
import type { Message } from '@conclave/core/types';

/** Where the walk is: index into the history (-1: not walking), the draft from before the first Up, and the text last put in the box. */
export interface RecallState {
  index: number;
  draft: string;
  shown: string;
}

export const RECALL_IDLE: RecallState = { index: -1, draft: '', shown: '' };

/** Your sent texts, newest first: no hub notes, no attachment-only messages, a repeat in a row kept once. */
export function sentTexts(messages: Message[] | undefined): string[] {
  const out: string[] = [];
  for (let i = (messages?.length ?? 0) - 1; i >= 0; i--) {
    const m = messages![i];
    if (m.role !== 'user') continue;
    const text = m.content
      .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text' && !b.text.startsWith('<system-reminder>'))
      .map((b) => b.text)
      .join('\n')
      .trim();
    if (text && out.at(-1) !== text) out.push(text);
  }
  return out;
}

/**
 * The next box text for an arrow key, or undefined when the key should move
 * the caret as usual. Up walks only from an empty box or from the first line
 * of a recalled text you did not change; Down only from the last line of one.
 */
export function recall(
  dir: 'up' | 'down',
  history: string[],
  state: RecallState,
  box: { text: string; start: number; end: number },
): { text: string; state: RecallState } | undefined {
  const { text, start, end } = box;
  const walking = state.index >= 0 && text === state.shown;
  if (start !== end && text) return undefined;
  if (dir === 'up') {
    if (text && !(walking && !text.slice(0, start).includes('\n'))) return undefined;
    const index = walking ? state.index + 1 : 0;
    if (index >= history.length) return undefined;
    return { text: history[index], state: { index, draft: walking ? state.draft : text, shown: history[index] } };
  }
  if (!walking || text.slice(end).includes('\n')) return undefined;
  if (state.index === 0) return { text: state.draft, state: RECALL_IDLE };
  const index = state.index - 1;
  return { text: history[index], state: { ...state, index, shown: history[index] } };
}
