import type { ContentBlock, DocumentBlock, ImageBlock, TextBlock, ToolResultBlock } from '../types';
import { isZip, mediaTypeFor } from '../attachments/limits';
import { imageLeftOutNote, imageSize, isModelImage, SNIFF_BYTES, sniffImageType } from '../attachments/image';
import { pdfLeftOutNote, pdfProblem } from '../attachments/pdf';
import type { ProviderConfig } from '../config/schema';
import { catalogEntries, familyForProvider, findCatalogEntry, lookupModel, normalizeModelId, type CatalogEntry } from './catalog';
import { DEFAULT_IDLE_TIMEOUT_MS, withTimeout, type FetchFn, type HttpOptions } from './http';
import type { Effort } from './effort';
import { ProviderError, type ChatRequest, type ModelInfo, type Provider, type StreamEvent } from './types';

export interface ProviderOptions {
  /** Provider id from config ("anthropic", "zai", ...). */
  id: string;
  config: ProviderConfig;
  /** Resolved API key. */
  apiKey?: string;
  /** Extra headers with placeholders already expanded. */
  headers?: Record<string, string>;
  /** Injected for tests. */
  fetch?: FetchFn;
}

export abstract class BaseProvider implements Provider {
  abstract readonly type: 'anthropic' | 'openai' | 'gemini';
  readonly id: string;

  constructor(protected readonly opts: ProviderOptions) {
    this.id = opts.id;
  }

  abstract stream(req: ChatRequest): AsyncIterable<StreamEvent>;
  abstract listModels(): Promise<ModelInfo[]>;

  model(id: string): ModelInfo {
    const { type, baseUrl, modelOverrides } = this.opts.config;
    return lookupModel(this.id, id, { type, override: modelOverrides?.[id], servedBy: familyForProvider(type, baseUrl) ?? 'other' });
  }

  protected seesImages(id: string, info: ModelInfo): boolean {
    return seesImages(id, info, this.opts.config);
  }

  protected http(signal?: AbortSignal, onHeaders?: () => void): HttpOptions {
    return { provider: this.id, fetch: this.opts.fetch, signal, timeoutMs: this.opts.config.timeoutMs, onHeaders };
  }

  /** The session header (config.sessionHeader), so a gateway keeps the conversation on one account. */
  protected sessionHeaders(req: ChatRequest): Record<string, string> {
    const name = this.opts.config.sessionHeader;
    return name && req.session ? { [name]: req.session } : {};
  }

  protected get idleTimeoutMs(): number {
    return Math.max(this.opts.config.timeoutMs ?? 0, DEFAULT_IDLE_TIMEOUT_MS);
  }

  /** Models from config, else the catalog entries this provider serves. */
  protected staticModels(): ModelInfo[] {
    const configured = this.opts.config.models;
    if (configured?.length) return configured.map((m) => this.model(m));
    const fam = familyForProvider(this.opts.config.type, this.opts.config.baseUrl);
    if (!fam || fam === 'any') return [];
    return catalogEntries(fam).map((c: CatalogEntry) => this.model(c.id));
  }

  /** Configured models win over the endpoint; otherwise the endpoint, falling back to the catalog. */
  protected async listWith(fetchIds: () => Promise<Array<string | ModelInfo>>): Promise<ModelInfo[]> {
    if (this.opts.config.models?.length) {
      const own = this.staticModels();
      if (this.opts.config.subscription !== 'zai-coding') return own;
      // a GLM newer than the Coding Plan's list joins it; a failed or slow read changes nothing
      const more = (await withTimeout(fetchIds(), 2000, 'Z.ai model listing').catch(() => [])).map((x) => (typeof x === 'string' ? this.model(x) : x));
      return [...own, ...more.filter((m) => /^glm-\d/.test(m.id) && !own.some((o) => o.id === m.id))];
    }
    try {
      const items = await fetchIds();
      if (!items.length) return this.staticModels();
      return items.map((x) => (typeof x === 'string' ? this.model(x) : x));
    } catch (err) {
      // a refused key goes up, so a key pool tries its next key and the registry shows the error
      if (err instanceof ProviderError && err.status !== undefined && (err.kind === 'auth' || err.kind === 'quota' || err.kind === 'rate_limit')) throw err;
      const fallback = this.staticModels();
      if (fallback.length) return fallback;
      throw err;
    }
  }
}

/** False only when the catalog or config says the model has no vision; an unknown model (a gateway's new one) keeps its images. */
export function seesImages(id: string, info: ModelInfo, config?: Pick<ProviderConfig, 'modelOverrides'>): boolean {
  return info.vision || (!findCatalogEntry(id) && config?.modelOverrides?.[id]?.vision === undefined);
}

/**
 * Gemini 4 Argon on Antigravity (CLIProxyAPI) can end a long tool loop with an
 * in-stream 400 "Request contains an invalid argument." when a user turn holds
 * only tool results (router-for-me/CLIProxyAPI PR 7156). Such a turn gets a
 * text part naming the answered tools, as that fix sends. Every such turn gets
 * it, not only the last, so the bytes of earlier turns never change between
 * requests. Undefined for other models and for turns with text or media.
 */
export function toolTurnLabel(model: string, content: ContentBlock[], nameOf: (toolUseId: string) => string | undefined): string | undefined {
  if (!/^gemini-4-argon/.test(normalizeModelId(model))) return undefined;
  const results = content.filter((b): b is ToolResultBlock => b.type === 'tool_result');
  if (!results.length || content.some((b) => b.type !== 'tool_result' && !(b.type === 'text' && !b.text.trim())) || results.some((r) => toolResultMedia(r).length)) return undefined;
  return results.map((r) => nameOf(r.toolUseId) ?? 'tool').join('\n');
}

/**
 * The stream closed cleanly before the wire's own end event (message_stop,
 * response.completed, finish_reason) or before a call's own end: its text or
 * call input may be cut, so it is no answer and no call runs. A network error,
 * retried like a dropped stream.
 */
export function cutBeforeEnd(provider: string): ProviderError {
  return new ProviderError('network', `${provider}: stream ended before the reply finished, so it was not used`, { provider });
}

/** Parse streamed tool input JSON. Invalid JSON is kept under _raw and marked with _parseError. */
export function parseToolInput(raw: string, initial?: Record<string, unknown>): Record<string, unknown> {
  if (!raw.trim()) return initial ?? {};
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    return { _raw: raw, _parseError: 'tool input is not a JSON object' };
  } catch (err) {
    return { _raw: raw, _parseError: (err as Error).message };
  }
}

export function toolResultText(block: ToolResultBlock): string {
  if (typeof block.content === 'string') return block.content;
  return block.content
    .filter((b): b is TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}

/** Tool result as one string for text-only wire formats. Errors are prefixed since there is no is_error flag. */
export function toolResultString(block: ToolResultBlock): string {
  const text = toolResultText(block) || (toolResultMedia(block).length ? '(image output follows)' : '(no output)');
  return block.isError ? `Error: ${text}` : text;
}

/** A tool result's images and the documents left after documentsForWire (a PDF Read attaches). */
export function toolResultMedia(block: ToolResultBlock): Array<ImageBlock | DocumentBlock> {
  if (typeof block.content === 'string') return [];
  return block.content.filter((b): b is ImageBlock | DocumentBlock => b.type === 'image' || b.type === 'document');
}

export function dataUrl(mediaType: string, data: string): string {
  return `data:${mediaType};base64,${data}`;
}

export function isTextMediaType(mediaType: string): boolean {
  return /^text\/|^application\/(json|xml|yaml|x-yaml|toml|javascript|typescript|x-sh|sql|x-ndjson)|\+(json|xml|yaml)$/.test(mediaType);
}

/** One attached document's text at most; the rest is cut with a note. */
export const DOC_TEXT_MAX_BYTES = 200 * 1024;
/** All documents' text in one message: the budget the hub gives a zip's text files (attachments/zip.ts ZIP_TEXT_MAX_BYTES). */
export const MESSAGE_DOCS_MAX_BYTES = 512 * 1024;

const kb = (n: number) => `${Math.round(n / 1024)} KB`;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/** Its text when it is UTF-8 with no NUL bytes, else undefined (a binary). */
function textOf(bytes: Buffer): string | undefined {
  if (bytes.includes(0)) return undefined;
  try {
    return utf8.decode(bytes);
  } catch {
    return undefined;
  }
}

/** The first SNIFF_BYTES of base64 data, for sniffImageType; a data: prefix or line breaks some senders add are skipped. */
export function base64Head(data: string): Uint8Array {
  const b64 = data.slice(0, 4 * SNIFF_BYTES).replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  return new Uint8Array(Buffer.from(b64.slice(0, (SNIFF_BYTES / 3) * 4), 'base64'));
}

/**
 * A user message's documents as a wire takes them. Text documents become
 * `<document name type>` text blocks, cut at DOC_TEXT_MAX_BYTES each and
 * MESSAGE_DOCS_MAX_BYTES together; PDFs stay document blocks when the wire
 * reads them (`pdf`); anything else (a binary, an archive, a PDF the wire
 * cannot read) becomes a one-line note, so the model always learns what was
 * attached. A PDF whose bytes are no PDF or are encrypted becomes a note too
 * (attachments/pdf.ts: the API would refuse the whole request). Base64 of a
 * binary is never sent as text. Images become a note
 * for a model without vision, and for any model when their bytes are not a
 * JPEG, PNG, GIF or WebP (the API would refuse the whole request); a declared
 * type the bytes contradict is corrected. Tool results' content takes the
 * same rules.
 */
export function documentsForWire(content: ContentBlock[], pdf: boolean, vision = true): ContentBlock[] {
  let room = MESSAGE_DOCS_MAX_BYTES;
  const note = (text: string): TextBlock => ({ type: 'text', text });
  const one = (b: ContentBlock): ContentBlock => {
    if (b.type === 'tool_result') return typeof b.content === 'string' ? b : { ...b, content: b.content.map(one) as ToolResultBlock['content'] };
    if (b.type === 'image') {
      if (!vision) return note(`[image (${b.mediaType}) not readable by this model]`);
      if (!b.data) return b;
      const type = sniffImageType(base64Head(b.data));
      if (!isModelImage(type)) return note(imageLeftOutNote(`(${type ?? b.mediaType})`));
      return type === b.mediaType ? b : { ...b, mediaType: type };
    }
    if (b.type !== 'document') return b;
    const name = (b.title ?? '').replace(/["\r\n\t]+/g, ' ').trim() || 'document';
    const type = mediaTypeFor(b.mediaType, b.title);
    if (type === 'application/pdf') {
      if (!pdf || !(b.data || b.url)) return note(`[PDF ${name} not readable by this model]`);
      const why = b.data ? pdfProblem(Buffer.from(b.data.replace(/^data:[^,]*,/, ''), 'base64')) : undefined;
      return why ? note(pdfLeftOutNote(name, why)) : { ...b, mediaType: type };
    }
    if (!b.data) return note(b.url ? `[Attached ${name} (${type}): ${b.url}]` : `[Attached ${name} (${type}): empty]`);
    const bytes = Buffer.from(b.data, 'base64');
    if (isZip(type, b.title) || bytes.subarray(0, 4).equals(ZIP_MAGIC)) return note(`[archive ${name}, ${bytes.length} bytes: not opened]`);
    const text = isTextMediaType(type) ? textOf(bytes) : undefined;
    if (text === undefined) return note(`[Attached ${name} (${type}, ${bytes.length} bytes): not readable by this model]`);
    if (room <= 0) return note(`[Attached ${name} (${type}, ${kb(bytes.length)}): left out, this message's attachments pass ${kb(MESSAGE_DOCS_MAX_BYTES)} of text]`);
    const max = Math.min(DOC_TEXT_MAX_BYTES, room);
    // cut on a byte boundary, then drop a character split in half
    const body = bytes.length > max ? `${bytes.subarray(0, max).toString('utf8').replace(/\uFFFD$/, '')}\n[truncated after ${kb(max)}]` : text;
    room -= Math.min(bytes.length, max);
    return note(`<document name="${name}" type="${type}">\n${body}\n</document>`);
  };
  return content.map(one);
}

/** Anthropic vision docs: "The maximum dimensions for each image are 8000x8000 px." */
export const IMAGE_MAX_PX = 8000;
/** Over this many image and document blocks in one request, each image's longer side must stay within MANY_IMAGE_MAX_PX. */
export const MANY_IMAGES = 20;
// Anthropic 400: "At least one of the image dimensions exceed max allowed size for many-image requests: 3000 pixels"; vision docs: "neither dimension exceeds 3,000 px" is safe on all platforms
export const MANY_IMAGE_MAX_PX = 3000;

/** An image's pixel size from the start of its base64; a JPEG whose frame header sits past a large EXIF or ICC segment needs more. */
function base64ImageSize(data: string): { width: number; height: number } | undefined {
  const b64 = data.replace(/^data:[^,]*,/, '');
  const at = (n: number) => imageSize(Buffer.from(b64.slice(0, n), 'base64'));
  return at(4096) ?? at(256 * 1024);
}

/**
 * The request's messages (each message's content, after documentsForWire)
 * with each image too large for the API replaced by a note: a side over
 * IMAGE_MAX_PX always, and when `many` and the request holds more than
 * MANY_IMAGES image and document blocks (attachments and tool results'),
 * a side over MANY_IMAGE_MAX_PX. On the wire only: the stored history keeps
 * the image, so it comes back when the count drops. An image whose size
 * cannot be read is kept (the runner's bad-image retry covers it).
 */
export function capImageSizes(contents: ContentBlock[][], many = true): ContentBlock[][] {
  const count = (bs: ContentBlock[]): number =>
    bs.reduce((n, b) => n + (b.type === 'image' || b.type === 'document' ? 1 : b.type === 'tool_result' && typeof b.content !== 'string' ? count(b.content) : 0), 0);
  const crowded = many && contents.reduce((n, c) => n + count(c), 0) > MANY_IMAGES;
  const one = (b: ContentBlock): ContentBlock => {
    if (b.type === 'tool_result') return typeof b.content === 'string' ? b : { ...b, content: b.content.map(one) as ToolResultBlock['content'] };
    if (b.type !== 'image' || !b.data) return b;
    const s = base64ImageSize(b.data);
    const side = s ? Math.max(s.width, s.height) : 0;
    if (side > IMAGE_MAX_PX) return { type: 'text', text: imageLeftOutNote(`(${b.mediaType})`, `too large (${s!.width}x${s!.height}), over ${IMAGE_MAX_PX} px a side; ask for a smaller copy`) };
    if (crowded && side > MANY_IMAGE_MAX_PX) return { type: 'text', text: imageLeftOutNote(`(${b.mediaType})`, `too large (${s!.width}x${s!.height}) for a request with more than ${MANY_IMAGES} images; ask for a smaller copy`) };
    return b;
  };
  return capImageBytes(contents.map((c) => c.map(one)));
}

// Anthropic vision docs: 5 MB (base64) per image on Bedrock and Google Cloud, 10 MB on the Claude API; the strictest route wins
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
// Anthropic API overview: Bedrock takes 20 MB a request, Google Cloud 30 MB, the 32 MB tier and Gemini's inline 20 MB; room is left for the text
export const REQUEST_MEDIA_MAX_BYTES = 16 * 1024 * 1024;
/** Old images over the request's limit go in steps of this much base64. */
const MEDIA_TRIM_STEP = 4 * 1024 * 1024;

/**
 * The request's messages with each image whose base64 passes IMAGE_MAX_BYTES
 * replaced by a note, then the oldest images replaced by notes until the
 * base64 of all image and document blocks fits REQUEST_MEDIA_MAX_BYTES.
 * Documents are never cut, nor the last message's images (what the owner
 * just sent). On the wire only, like capImageSizes.
 */
export function capImageBytes(contents: ContentBlock[][]): ContentBlock[][] {
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  const big = (b: ContentBlock): ContentBlock => {
    if (b.type === 'tool_result') return typeof b.content === 'string' ? b : { ...b, content: b.content.map(big) as ToolResultBlock['content'] };
    if (b.type !== 'image' || !b.data || b.data.length <= IMAGE_MAX_BYTES) return b;
    return { type: 'text', text: imageLeftOutNote(`(${b.mediaType})`, `too large (${mb(b.data.length)}), over ${mb(IMAGE_MAX_BYTES)} an image; ask for a smaller copy`) };
  };
  const capped = contents.map((c) => c.map(big));
  const size = (bs: ContentBlock[]): number =>
    bs.reduce((n, b) => n + (b.type === 'tool_result' ? (typeof b.content === 'string' ? 0 : size(b.content)) : (b.type === 'image' || b.type === 'document') && b.data ? b.data.length : 0), 0);
  let over = capped.reduce((n, c) => n + size(c), 0) - REQUEST_MEDIA_MAX_BYTES;
  if (over <= 0) return capped;
  // in steps: cutting one more old image for every new one would rewrite the prompt cache each time
  over = Math.ceil(over / MEDIA_TRIM_STEP) * MEDIA_TRIM_STEP;
  const trim = (b: ContentBlock): ContentBlock => {
    if (over <= 0) return b;
    if (b.type === 'tool_result') return typeof b.content === 'string' ? b : { ...b, content: b.content.map(trim) as ToolResultBlock['content'] };
    if (b.type !== 'image' || !b.data) return b;
    over -= b.data.length;
    return { type: 'text', text: imageLeftOutNote(`(${b.mediaType})`, `an older image left out to keep this request's images under ${mb(REQUEST_MEDIA_MAX_BYTES)}`) };
  };
  return capped.map((c, i) => (i === capped.length - 1 ? c : c.map(trim)));
}

/** True when the request asks for thinking: a level or a budget, not Off. */
export function wantsThinking(thinking: ChatRequest['thinking']): boolean {
  return !!thinking && !thinking.off;
}

/** Effort from an explicit level or a token budget. */
export function effortOf(thinking: ChatRequest['thinking']): Effort | undefined {
  if (!thinking || thinking.off) return undefined;
  if (thinking.effort) return thinking.effort;
  const b = thinking.budgetTokens;
  if (b === undefined) return 'medium';
  if (b <= 4096) return 'low';
  if (b <= 16_384) return 'medium';
  return 'high';
}

/** Token budget from an explicit budget or an effort level. */
export function budgetOf(thinking: ChatRequest['thinking']): number | undefined {
  if (!thinking || thinking.off) return undefined;
  if (thinking.budgetTokens !== undefined) return thinking.budgetTokens;
  return { low: 4096, medium: 12_000, high: 32_000, xhigh: 48_000, max: 64_000, ultra: 64_000 }[thinking.effort ?? 'medium'];
}

/**
 * Output tokens a reply keeps for its visible text and tool calls when it thinks:
 * a quarter of the cap, at least 16K (half of a smaller cap). A cut thinking
 * block shows nothing and runs no tool, so thinking may never take the whole reply.
 */
export function replyReserve(maxTokens: number): number {
  return Math.max(Math.min(16_384, Math.floor(maxTokens / 2)), Math.ceil(maxTokens / 4));
}

/** budgetOf, lowered so the reply reserve stays free under `maxTokens` (when known). */
export function thinkingBudget(thinking: ChatRequest['thinking'], maxTokens?: number): number | undefined {
  const b = budgetOf(thinking);
  return b === undefined || !maxTokens ? b : Math.min(b, maxTokens - replyReserve(maxTokens));
}
