import type { ContentBlock, JsonSchema, StopReason, Usage, LimitWindow } from '../types';
import type { Effort, ModelEffort } from './effort';
import type { CyberProgram } from './access-programs';

/**
 * Model capabilities and prices. Prices are USD per million tokens.
 */
export interface ModelInfo {
  /** Provider-local id, e.g. "claude-sonnet-5-5" or "glm-5". */
  id: string;
  /** Full ref "provider/id". */
  ref: string;
  provider: string;
  name: string;
  contextWindow: number;
  maxOutput: number;
  vision: boolean;
  tools: boolean;
  /** Supports extended thinking / reasoning effort. */
  thinking: boolean;
  /** Supports explicit prompt caching (Anthropic cache_control) or automatic prefix caching. */
  caching: 'explicit' | 'automatic' | 'none';
  inputPrice: number;
  outputPrice: number;
  cacheReadPrice: number;
  /** A cache write at the default lifetime (Anthropic: 5 minutes, 1.25x input). */
  cacheWritePrice: number;
  /** A 1 hour cache write (Anthropic: 2x input). Unset: 2x input when a 1h write is reported. */
  cacheWrite1hPrice?: number;
  /** Rough tier for routing: fast, smart, deep. */
  tier?: 'fast' | 'smart' | 'deep';
  /**
   * The Effort levels this model offers on its provider, whether Off exists,
   * and its default (providers/effort.ts). Set on the hub's model list and on
   * resolved models; absent when the model has no effort control.
   */
  effort?: ModelEffort;
  /** Cyber access programs a ChatGPT plan model takes (providers/access-programs.ts); absent where there is no choice. */
  cyber?: CyberProgram[];
  /** What the model makes. Unset: chat. Image models stay out of chat pickers and show in the Image model picker. */
  kind?: 'chat' | 'image' | 'embedding';
  /** Why the plan refused this model (403/404, "not available"); pickers grey it out with this. */
  unavailable?: string;
}

/** Ids of image generators (the web's and Android's NON_CHAT image part). */
export const IMAGE_MODEL = /(^|\/)(gpt-image|dall-e)|-image(-|$)/i;

export interface ImageRequest {
  model: string;
  prompt: string;
  /** 1 to 4. Default 1. */
  n?: number;
  /** 'WxH' or 'auto'. */
  size?: string;
  quality?: 'low' | 'medium' | 'high' | 'auto';
  format?: 'png' | 'jpeg' | 'webp';
  /** References or the image to edit: sent to /images/edits instead of /images/generations. */
  images?: { bytes: Uint8Array; mime: string; name?: string }[];
  signal?: AbortSignal;
}

export interface ImageResult {
  images: { bytes: Uint8Array; mime: string; revisedPrompt?: string }[];
  /** When the provider reports image tokens. */
  usage?: Usage;
}

export interface SystemBlock {
  text: string;
  /** Put a cache breakpoint after this block. */
  cache?: boolean;
}

export interface ProviderMessage {
  role: 'user' | 'assistant';
  content: ContentBlock[];
  /** Put a cache breakpoint after this message's last block. */
  cache?: boolean;
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: JsonSchema;
}

export interface ChatRequest {
  /** Provider-local model id. */
  model: string;
  system: SystemBlock[];
  messages: ProviderMessage[];
  tools?: ToolSpec[];
  toolChoice?: 'auto' | 'none' | 'any' | { name: string };
  maxTokens?: number;
  temperature?: number;
  /**
   * Reasoning budget. effort maps to OpenAI reasoning_effort / Gemini thinkingBudget.
   * off: the owner turned thinking off; Claude models that think unless told
   * otherwise get their off switch, other wires leave thinking out.
   */
  thinking?: { budgetTokens?: number; effort?: Effort; off?: boolean };
  /** Ask for JSON output matching this schema (best effort across providers). */
  responseSchema?: JsonSchema;
  /** Stable key for provider-side prompt cache routing (OpenAI prompt_cache_key). */
  cacheKey?: string;
  signal?: AbortSignal;
  /** Local stream diagnostics; never sent on the wire. */
  onHeaders?: () => void;
  /** Per-request stream silence limit; absent keeps the provider default. */
  idleTimeoutMs?: number;
  /** Opaque ids for provider metadata (Anthropic metadata.user_id). */
  userId?: string;
  /** The conversation, for gateways that keep one conversation on one account (sent as ProviderConfig.sessionHeader). */
  session?: string;
  /** Prompt cache lifetime hint. */
  cacheTtl?: '5m' | '1h';
  /** false: context.promptCaching is off, so no explicit cache markers go on the wire. Absent means on. */
  promptCache?: boolean;
  /** Stop generating at any of these strings (not sent by the Responses API). */
  stopSequences?: string[];
  /** Access programs for a ChatGPT plan model (providers/access-programs.ts), sent as access_programs on the Responses wire. */
  accessPrograms?: { cyber: CyberProgram };
}

export type StreamEvent =
  | { type: 'start'; id?: string; model?: string }
  | { type: 'text_delta'; index: number; text: string }
  | { type: 'thinking_delta'; index: number; text: string }
  | { type: 'tool_use_start'; index: number; id: string; name: string }
  | { type: 'tool_use_delta'; index: number; partialJson: string }
  | { type: 'rate_limit'; windows: LimitWindow[] }
  /** stopDetail: the vendor's own reason when stopReason is 'error' (Gemini's MALFORMED_FUNCTION_CALL and its message). */
  | { type: 'done'; content: ContentBlock[]; stopReason: StopReason; usage: Usage; accessPrograms?: Record<string, string>; stopDetail?: string };

export interface Provider {
  readonly id: string;
  readonly type: 'anthropic' | 'openai' | 'gemini';
  /** Stream a completion. Throws ProviderError on failure. The last event is always "done". */
  stream(req: ChatRequest): AsyncIterable<StreamEvent>;
  /** Models from config, the built-in catalog, or the provider's /models endpoint. */
  listModels(): Promise<ModelInfo[]>;
  /** Capabilities for a model id, falling back to sensible defaults. */
  model(id: string): ModelInfo;
  /** Optional: embeddings for memory search. */
  embed?(texts: string[], model?: string): Promise<number[][]>;
  /** Optional: make images (OpenAI /images/generations and /images/edits). */
  generateImage?(req: ImageRequest): Promise<ImageResult>;
  /** Optional: exact token count. */
  countTokens?(req: ChatRequest): Promise<number>;
  /** Optional: whether this wire carries a model's PDFs (documentsForWire's pdf flag). Default true. */
  readsPdf?(model: string): boolean;
}

export type ProviderErrorKind =
  | 'rate_limit'
  | 'quota'
  | 'auth'
  | 'overloaded'
  | 'context_length'
  | 'bad_request'
  | 'network'
  | 'aborted'
  | 'server'
  | 'unknown';

export type ProviderErrorCode = 'spend_cap' | 'budget' | 'access' | 'fallback_policy' | 'image_unreadable' | 'pdf_unreadable' | 'thinking_bound' | 'short_limit' | 'plan_window' | 'plan_closed' | 'sign_in' | 'hardware_key';

export class ProviderError extends Error {
  kind: ProviderErrorKind;
  status?: number;
  /** Wait this long before retrying (from retry-after or the error body). */
  retryAfterMs?: number;
  /** When a usage window resets (epoch ms), for long limits like 5h subscription windows. */
  resetAt?: number;
  provider?: string;
  body?: string;
  /** spend_cap: the provider's own spend limit (Anthropic enforced_spend_limit_reached). budget: the owner's budget in Conclave (or a member's monthly budget on the hub's key). access: a member may not use this provider. fallback_policy: the task's fallback policy (session/limit-tree.ts) denied the call. image_unreadable: the API could not decode a picture in the request (providers/errors.ts). pdf_unreadable: the API could not open a PDF in the request (providers/errors.ts). short_limit: a per-minute rate limit, retried in place and never parked. plan_window: the plan's 5 hour or weekly window is spent (providers/errors.ts). plan_closed: a plan someone lends is not shared right now (accounts/share.ts). */
  code?: ProviderErrorCode;
  /** pdf_unreadable: the base64 data of the PDF block the error names (messages.N.content.M), when the request had one there (providers/anthropic.ts). */
  pdfData?: string;
  /** image_unreadable: the base64 data of the image block the error names (messages.N.content.M, or .content.K inside a tool result), when the request had one there (providers/anthropic.ts). */
  imageData?: string;
  /** The call had begun an answer before it failed (session/stream.ts): it was replayed once already, so no automatic model switch sends it again. */
  afterOutput?: boolean;

  constructor(
    kind: ProviderErrorKind,
    message: string,
    extra: { status?: number; retryAfterMs?: number; resetAt?: number; provider?: string; body?: string; code?: ProviderErrorCode } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
    Object.assign(this, extra);
  }

  get retryable(): boolean {
    return this.kind === 'overloaded' || this.kind === 'network' || this.kind === 'server' || (this.kind === 'rate_limit' && (this.retryAfterMs ?? 0) <= 90_000);
  }
}

/** Parse "provider/model" into parts. The model part may itself contain slashes (openrouter/anthropic/claude...). */
export function parseModelRef(ref: string): { provider: string; model: string } {
  const i = ref.indexOf('/');
  if (i < 0) return { provider: '', model: ref };
  return { provider: ref.slice(0, i), model: ref.slice(i + 1) };
}
