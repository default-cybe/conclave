/**
 * Wrap on code and text blocks (components/ui/Code.tsx, the file viewer):
 * prose (plain text, markdown, an email or a letter) wraps by default, a
 * programming language scrolls sideways. The Wrap button sets the choice for
 * its kind, remembered in this browser (localStorage), as the Android app
 * keeps it in DataStore.
 */
import { create } from 'zustand';

export type WrapKind = 'prose' | 'code';

const KEY = 'conclave.wrap';

/** Fence languages that are words, not code: they wrap by default. */
const PROSE = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'markdown', 'md', 'mdx', 'email', 'eml', 'mail', 'letter', 'prose', 'rst', 'org', 'log', 'csv', 'tsv']);

/** Prose or code, from a fence language or a file's language id (none: prose). */
export function wrapKind(lang: string | undefined): WrapKind {
  return PROSE.has((lang ?? '').toLowerCase()) ? 'prose' : 'code';
}

type Choice = Partial<Record<WrapKind, boolean>>;

function read(): Choice {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}') as Choice;
    return { ...(typeof v.prose === 'boolean' && { prose: v.prose }), ...(typeof v.code === 'boolean' && { code: v.code }) };
  } catch {
    return {};
  }
}

export const useWrapChoice = create<Choice>(() => read());

/** Does a block of this kind wrap: the owner's choice, else prose yes and code no. */
export function wraps(choice: Choice, kind: WrapKind): boolean {
  return choice[kind] ?? kind === 'prose';
}

export function setWrap(kind: WrapKind, on: boolean): void {
  useWrapChoice.setState({ [kind]: on });
  try {
    localStorage.setItem(KEY, JSON.stringify(useWrapChoice.getState()));
  } catch {
    /* private mode: the choice lasts for this page */
  }
}
