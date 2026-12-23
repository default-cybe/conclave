/**
 * Out-of-band callback DTOs (security/callbacks.ts, server routes-review.ts), pure so apps can import them.
 * A token is planted in one request; a hit is a target that came back to it.
 */

/** The approval card for a new Interactsh server. Only the owner answers it, never a script. */
export const CALLBACK_SERVER_TOOL = 'CallbackServer';

export interface SecurityCallback {
  /** The random part of the URL. */
  id: string;
  sessionId: string;
  label: string;
  /** The exact request or lead it was planted for. */
  plantedFor: string;
  /** The name for DNS callbacks, when a server is set up. */
  dnsName?: string;
  createdAt: number;
  expiresAt: number;
  hits: number;
}

/** Everything in a hit but `at` and `kind` was written by whoever sent it: show it as plain text. */
export interface SecurityCallbackHit {
  id: number;
  callbackId: string;
  label: string;
  at: number;
  kind: 'http' | 'dns';
  /** The HTTP method, or the DNS query type. */
  method: string;
  /** What followed the token, query string included. For DNS, the labels in front of the name. */
  path: string;
  /** The address it came from; for DNS usually the target's resolver. */
  source: string;
  /** The source is the hub itself or its own network. */
  local: boolean;
  headers: Record<string, string>;
  /** Headers whose values were not kept. */
  headerNames: string[];
  /** The start of the body. */
  body: string;
}

/** GET /api/security/projects/:id/callbacks: the project's tokens and their newest hits, newest first. */
export interface SecurityCallbackList {
  tokens: SecurityCallback[];
  hits: SecurityCallbackHit[];
}
