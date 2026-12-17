/**
 * A picture the model API could not decode ("Could not process image",
 * OpenAI's "Invalid image"): every request resends the history, so one bad
 * picture fails every later turn. When the error names the picture (its bytes,
 * ProviderError.imageData) the runner (runner.ts) replaces it in the stored
 * history with a note (every copy: the same bytes fail the same way), marks
 * its receipt not included, and retries once. When it does not, the retry
 * sends every picture as a note (withoutImages) and the history keeps them:
 * guessing by position once replaced a good picture for good.
 *
 * A PDF the API could not open ("The PDF specified was not valid") is the same:
 * dropPdf replaces the one the error names (found by its bytes), else the
 * newest, with its text or a note (attachments/pdf.ts), one per failed send.
 */
import { basename } from 'node:path';
import type { AttachmentReceipt, ContentBlock, DocumentBlock, Message } from '../types';
import type { ProviderMessage } from '../providers/types';
import { imageLeftOutNote } from '../attachments/image';
import { mediaTypeFor } from '../attachments/limits';
import { pdfAsText, pdfProblem } from '../attachments/pdf';

/** Receipt reason of a picture dropImage replaced; markAttachmentInclusion (runner.ts) leaves such a row alone. */
export const IMAGE_UNREADABLE = 'the model could not read this picture';

/** The picked names of a message's pictures, in the order its image blocks come; pictures already replaced by a note are skipped. */
function attachedImageNames(m: Message): string[] {
  const receipts = (m.meta?.attachments as AttachmentReceipt[] | undefined) ?? [];
  const out: string[] = [];
  for (const r of receipts) {
    if (r.state !== 'prepared') continue;
    const parts = r.parts ?? [];
    if (r.as?.length) r.as.forEach((n, i) => parts[i] === 'image' && out.push(n));
    else if (parts[0] === 'image') out.push(r.name);
  }
  // a replaced picture's block is a note now, so the names after it move up one
  for (const b of m.content) {
    const at = b.type === 'text' ? out.findIndex((n) => imageLeftOutNote(n) === b.text) : -1;
    if (at >= 0) out.splice(at, 1);
  }
  return out;
}

/**
 * Replace every picture in `messages` (the active ones, oldest first) whose
 * data is `data` (the one the error named) with a note, in the stored
 * messages, and mark an attached one's receipt not included. Their names, or
 * undefined when no picture has those bytes.
 */
export function dropImage(messages: Message[], update: (id: string, content: ContentBlock[], meta?: Message['meta']) => void, data: string): string | undefined {
  const toolFiles = new Map<string, string>();
  for (const m of messages) {
    for (const b of m.content) {
      if (b.type !== 'tool_use') continue;
      const p = b.input?.file_path ?? b.input?.path;
      toolFiles.set(b.id, typeof p === 'string' ? basename(p) : `from ${b.name}`);
    }
  }
  const dropped: string[] = [];
  for (const m of messages) {
    if (m.role !== 'user') continue;
    const names = attachedImageNames(m);
    const attached: string[] = [];
    let seen = -1;
    const content = m.content.map((b) => {
      if (b.type === 'image') {
        seen++;
        if (b.data !== data) return b;
        const name = names[seen] ?? 'attached';
        attached.push(name);
        return { type: 'text' as const, text: imageLeftOutNote(name) };
      }
      if (b.type !== 'tool_result' || typeof b.content === 'string' || b.meta?.cleared || !b.content.some((c) => c.type === 'image' && c.data === data)) return b;
      const name = toolFiles.get(b.toolUseId) ?? 'from a tool result';
      dropped.push(name);
      return { ...b, content: b.content.map((c) => (c.type === 'image' && c.data === data ? { type: 'text' as const, text: imageLeftOutNote(name) } : c)) };
    }) as ContentBlock[];
    if (content.every((b, at) => b === m.content[at])) continue;
    dropped.push(...attached);
    const rows = m.meta?.attachments as AttachmentReceipt[] | undefined;
    // a zip's row stays as it is: only one of its pictures went
    const marked = rows?.map((r) => (r.state === 'prepared' && !r.as?.length && attached.includes(r.name) ? { ...r, included: false, reason: IMAGE_UNREADABLE } : r));
    update(m.id, content, marked ? { ...m.meta, attachments: marked } : undefined);
  }
  return dropped.length ? [...new Set(dropped)].join(', ') : undefined;
}

/** The request with every picture (attached or in a tool result) sent as a note; the stored history is untouched. */
export function withoutImages(messages: ProviderMessage[]): ProviderMessage[] {
  const note = { type: 'text' as const, text: '[image left out of this request: the model could not read one of the pictures]' };
  return messages.map((m) => ({
    ...m,
    content: m.content.map((b) => (b.type === 'image' ? note : b.type === 'tool_result' && typeof b.content !== 'string' ? { ...b, content: b.content.map((c) => (c.type === 'image' ? note : c)) } : b)) as ContentBlock[],
  }));
}

const isPdf = (b: ContentBlock): b is DocumentBlock => b.type === 'document' && !!b.data && mediaTypeFor(b.mediaType, b.title) === 'application/pdf';

/**
 * Replace one PDF in `messages` (the active ones, oldest first) with its text
 * or a note, in the stored message: the newest whose data is `data` (the
 * block the error named, ProviderError.pdfData; wire indexes do not match the
 * stored history, which the wire merges and reorders), else the newest PDF,
 * attached or in a tool result. Its name, or undefined when none is left.
 */
export async function dropPdf(messages: Message[], update: (id: string, content: ContentBlock[]) => void, data?: string): Promise<string | undefined> {
  const text = async (b: DocumentBlock): Promise<{ name: string; block: ContentBlock }> => {
    const name = b.title?.trim() || 'attached PDF';
    const bytes = Buffer.from(b.data!.replace(/^data:[^,]*,/, ''), 'base64');
    return { name, block: { type: 'text', text: await pdfAsText(name, bytes, pdfProblem(bytes) ?? 'the model could not open it') } };
  };
  const users = messages.filter((m) => m.role === 'user').reverse();
  const replace = async (wanted: (b: ContentBlock) => boolean): Promise<string | undefined> => {
    for (const m of users) {
      for (let j = m.content.length - 1; j >= 0; j--) {
        const b = m.content[j];
        if (wanted(b)) {
          const { name, block } = await text(b as DocumentBlock);
          update(m.id, m.content.map((x, i) => (i === j ? block : x)));
          return name;
        }
        if (b.type === 'tool_result' && typeof b.content !== 'string' && !b.meta?.cleared) {
          const k = b.content.findLastIndex((c) => wanted(c as ContentBlock));
          if (k < 0) continue;
          const { name, block } = await text(b.content[k] as DocumentBlock);
          const content = b.content.map((c, i) => (i === k ? block : c));
          update(m.id, m.content.map((x, i) => (i === j ? { ...b, content } : x)) as ContentBlock[]);
          return name;
        }
      }
    }
    return undefined;
  };
  return (data !== undefined ? await replace((b) => isPdf(b) && b.data === data) : undefined) ?? replace(isPdf);
}
