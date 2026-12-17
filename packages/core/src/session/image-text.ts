/**
 * Images and PDFs for a model without vision (GLM-5.3): before a request, each
 * image or PDF in the active messages (attachments and tool results) gets a transcription
 * from a model that sees images, stored in its message's meta.imageText by a
 * hash of the image. The transcript build sends that text in place of the
 * image (transcript.ts imageText), so every later request sends the same
 * bytes and each image is read once. An image too large to transcribe keeps a
 * note there for good (new bytes get a new key). One past the per-request cap,
 * or whose call failed, gets its note in meta.imageNote instead, which the
 * transcript sends until a later request transcribes it (a failed one once per
 * turn, through `tried`). No usable vision model: nothing is stored and the
 * provider sends its usual "not readable" note.
 */
import { basename } from 'node:path';
import type { ContentBlock, DocumentBlock, ImageBlock, Message } from '../types';
import { mediaTypeFor } from '../attachments/limits';
import type { Engine } from '../engine/engine';
import { ProviderError } from '../providers/types';
import { seesImages } from '../providers/common';
import { isMember } from '../people/context';
import { logger } from '../util/log';
import { oneLine } from '../util/text';
import { activeMessages, imageKey } from './transcript';
import { defuseFrameworkTags } from './untrusted';
import { streamCompletion } from './stream';

const log = logger('image-text');

/** Larger images (base64 characters, about 3.75 MB) keep a note. */
export const VISION_MAX_CHARS = 5 * 1024 * 1024;
/** New transcriptions one request makes at most; the images past it keep a note. */
export const VISION_MAX_PER_REQUEST = 8;
/** New PDF transcriptions one request makes at most: each can take a 16k-token call before the main request. */
export const VISION_MAX_PDFS_PER_REQUEST = 2;
/** Output room for one transcription; a PDF holds pages of text, so it gets more than a picture. */
const MAX_TOKENS = { image: 2000, PDF: 16_000 };

export const VISION_PROMPT =
  'Transcribe all visible text in this image exactly, keeping its line breaks. Then briefly describe the image: its layout, any charts or diagrams and their values, and any UI. Reply with the transcription and the description only.';

export const PDF_PROMPT =
  'Transcribe all text in this PDF exactly, page by page, keeping its line breaks and tables. Briefly describe any figures, charts and their values where they appear. Reply with the transcription only.';

/** An image, or a PDF with its bytes: what the vision model reads for a model without vision. */
function readable(b: ContentBlock): b is ImageBlock | DocumentBlock {
  return b.type === 'image' || (b.type === 'document' && !!b.data && mediaTypeFor(b.mediaType, b.title) === 'application/pdf');
}

/**
 * The model that reads images for this account: models.vision, else the first of the small and default models with vision. Only models the account may use.
 * For a PDF the catalog must say vision, even for the named model: the Chat Completions wire sends PDFs only to those (openai.ts chatMessages).
 */
export function visionModelFor(engine: Engine, accountId: string | undefined, pdf = false): string | undefined {
  const cfg = engine.config.get();
  const prefs = accountId && isMember(accountId) ? engine.accountPrefs(accountId) : {};
  const picks: Array<[string | undefined, boolean]> = [
    [cfg.models?.vision, true],
    [prefs.smallModel ?? cfg.smallModel, false],
    [prefs.defaultModel ?? cfg.defaultModel, false],
  ];
  for (const [ref, named] of picks) {
    if (!ref || !engine.isUsable(ref, accountId)) continue;
    try {
      const r = engine.providersFor(accountId).resolve(ref);
      // the owner's named model is trusted the way the providers trust an unknown one; a guess needs the catalog's word
      if (!r.acp && (named && !pdf ? seesImages(r.model, r.info, cfg.providers[r.provider]) : r.info.vision)) return ref;
    } catch {
      // not resolvable for this account: the next one
    }
  }
  return undefined;
}

/**
 * Give every image in the active messages a stored transcription (or a note). `all` is the step's
 * activeStored read; `tried` holds the keys whose call failed this turn, so they wait for the next one.
 * True when it changed a stored message. Throws only when aborted.
 */
export async function transcribeImages(engine: Engine, sessionId: string, accountId: string | undefined, all: Message[], tried: Set<string>, signal?: AbortSignal): Promise<boolean> {
  let changed = false;
  const known = new Map<string, string>();
  for (const m of all) for (const [k, v] of Object.entries(textsOf(m))) known.set(k, v);
  // the same bytes read before the last summary: the whole session is read only for an image `all` has no text for
  let older: Map<string, string> | undefined;
  const readBefore = (key: string) => {
    if (!older) {
      older = new Map();
      for (const m of engine.repos.messages.list(sessionId)) for (const [k, v] of Object.entries(textsOf(m))) older.set(k, v);
    }
    return older.get(key);
  };
  const files = new Map<string, string>();
  for (const m of all) {
    for (const b of m.content) {
      const p = b.type === 'tool_use' ? (b.input.file_path ?? b.input.path) : undefined;
      if (b.type === 'tool_use' && typeof p === 'string') files.set(b.id, basename(p));
    }
  }
  const models: Partial<Record<'image' | 'PDF', string | null>> = {};
  const made = { image: 0, PDF: 0 };
  const cap = { image: VISION_MAX_PER_REQUEST, PDF: VISION_MAX_PDFS_PER_REQUEST };
  const state = new Map<string, { m: Message; own: Record<string, string>; add: Record<string, string>; notes: Record<string, string>; notesBefore: string }>();
  const work: Array<{ m: Message; img: ImageBlock | DocumentBlock; name?: string; key: string }> = [];
  for (const m of activeMessages(all)) {
    if (m.role !== 'user') continue;
    const found: Array<{ img: ImageBlock | DocumentBlock; name?: string }> = [];
    for (const b of m.content) {
      if (readable(b)) found.push({ img: b, name: b.type === 'document' ? b.title : undefined });
      else if (b.type === 'tool_result' && typeof b.content !== 'string' && !b.meta?.cleared) {
        for (const c of b.content) if (readable(c)) found.push({ img: c, name: files.get(b.toolUseId) });
      }
    }
    if (!found.length) continue;
    const notes = { ...((m.meta?.imageNote as Record<string, string> | undefined) ?? {}) };
    state.set(m.id, { m, own: textsOf(m), add: {}, notes, notesBefore: JSON.stringify(notes) });
    for (const f of found) work.push({ m, ...f, key: imageKey(f.img) });
  }
  // images whose call failed on an earlier turn go last, so ones that keep failing cannot take the whole cap (stable sort)
  const failedBefore = (w: (typeof work)[number]) => Number(FAILED.test(state.get(w.m.id)!.notes[w.key] ?? ''));
  work.sort((a, b) => failedBefore(a) - failedBefore(b));
  for (const { m, img, name, key } of work) {
    const { own, add, notes } = state.get(m.id)!;
    if (own[key] || add[key] || tried.has(key)) continue;
    const kind = img.type === 'document' ? 'PDF' : 'image';
    let text = known.get(key);
    const model = text === undefined ? (models[kind] ??= visionModelFor(engine, accountId, kind === 'PDF') ?? null) : null;
    if (text === undefined && !model) continue;
    text ??= readBefore(key);
    if (text === undefined) {
      if (!model) continue;
      const label = name ? `${kind} ${name} (${img.mediaType})` : `${kind} (${img.mediaType})`;
      const note = (why: string) => `[${label} not readable by this model: ${why}]`;
      if ((img.data?.length ?? 0) > VISION_MAX_CHARS) text = note('too large to transcribe');
      else if (made[kind] >= cap[kind]) {
        // a later request reads it, so it is not stored as the transcription
        notes[key] = note(`more than ${cap[kind]} new ${kind}s in one request`);
        continue;
      } else {
        made[kind]++;
        const out = await transcribe(engine, model, img, sessionId, accountId, signal).then(
          // an empty reply may be a blip too
          (out) => (out ? { ok: true, text: `[${label}, transcribed by ${model}:\n${defuseFrameworkTags(out)}\n]` } : { ok: false, text: note('the transcription came back empty') }),
          (err) => {
            if (signal?.aborted || (err instanceof ProviderError && err.kind === 'aborted')) throw err;
            const why = oneLine((err as Error)?.message ?? String(err), 160);
            log.warn(`${sessionId}: ${model} could not transcribe an ${kind}: ${why}`);
            return { ok: false, text: note(`transcription by ${model} failed: ${why}`) };
          },
        );
        if (!out.ok) {
          // a failed call may be a blip: the next turn tries again
          tried.add(key);
          notes[key] = out.text;
          continue;
        }
        text = out.text;
      }
    }
    add[key] = text;
    known.set(key, text);
    delete notes[key];
  }
  for (const { m, own, add, notes, notesBefore } of state.values()) {
    if (!Object.keys(add).length && JSON.stringify(notes) === notesBefore) continue;
    const { imageNote: _note, ...meta } = m.meta ?? {};
    engine.updateMessage(m.id, { meta: { ...meta, imageText: { ...own, ...add }, ...(Object.keys(notes).length ? { imageNote: notes } : {}) } });
    changed = true;
  }
  return changed;
}

/** A 400 that says the model route takes no images ("... carries an image, and the selected model route accepts text only"). */
export function isTextOnlyImageError(err: unknown): boolean {
  if (!(err instanceof ProviderError) || (err.kind !== 'bad_request' && err.status !== 400)) return false;
  const text = `${err.message} ${err.body ?? ''}`;
  return /image/i.test(text) && /text[- ]only|(does not|doesn't|cannot) (support|accept|read) (image|vision)|image (input|content)s? (is |are )?not supported/i.test(text);
}

/** A failed-call or empty-reply note (meta.imageNote); older hubs stored these in meta.imageText. */
const FAILED = /^\[[^\n]* not readable by this model: (?:transcription by [^\n]* failed: |the transcription came back empty\]$)/;
/** A per-request cap note, which older hubs stored in meta.imageText too. */
const OVER_CAP = /^\[[^\n]* not readable by this model: more than \d+ new (?:image|PDF)s in one request\]$/;

/** The stored transcriptions; a failure or cap note an older hub stored there is left out, so that image is read again. */
function textsOf(m: Message): Record<string, string> {
  const texts = (m.meta?.imageText as Record<string, string> | undefined) ?? {};
  return Object.fromEntries(Object.entries(texts).filter(([, v]) => !FAILED.test(v) && !OVER_CAP.test(v)));
}

async function transcribe(engine: Engine, model: string, img: ImageBlock | DocumentBlock, sessionId: string, accountId: string | undefined, signal?: AbortSignal): Promise<string> {
  const pdf = img.type === 'document';
  const maxTokens = MAX_TOKENS[pdf ? 'PDF' : 'image'];
  const res = await streamCompletion(
    engine,
    model,
    { system: [], messages: [{ role: 'user', content: [img, { type: 'text', text: pdf ? PDF_PROMPT : VISION_PROMPT }] }], maxTokens, signal },
    { purpose: 'vision', sessionId, ...(accountId ? { accountId } : {}) },
  );
  const text = res.content
    .filter((b) => b.type === 'text')
    .map((b) => (b as { text: string }).text)
    .join('')
    .trim();
  // stored for good, so the reader must know it is not the whole thing
  if (text && res.stopReason === 'max_tokens') return `${text}\n[transcription cut at ${maxTokens} tokens, ${pdf ? 'later pages' : 'the rest'} missing]`;
  return text;
}
