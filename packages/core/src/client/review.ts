/**
 * Review desk DTOs (review/notes.ts, server routes-review.ts), pure so apps can import them.
 * A row is one finding notice from one of the caller's own Security sessions, with the caller's note on it.
 */
export interface ReviewRow {
  /** The finding notice's message id. */
  id: string;
  sessionId: string;
  sessionTitle: string;
  device: string;
  cwd: string;
  /** The notice's time, epoch ms. */
  createdAt: number;
  title: string;
  state: 'confirmed' | 'partial' | 'refuted';
  /** The notice's meta.where. */
  location: string;
  summary: string;
  note: string;
  fix: string;
  /** 0 before the first save; each save adds 1. */
  revision: number;
  /** Closed by the owner, or by an agent he told to; absent while it is open. Not the hunt's verdict, which is `state`. */
  status?: 'fixed' | 'dismissed';
  statusReason?: string;
  /** What the hunt recorded, absent when it did not: the route that reaches it, its CWE and hunt class, and what it gives and takes. */
  entry?: string;
  cwe?: string;
  huntClass?: string;
  severity?: 'high' | 'medium' | 'low';
  yields?: string;
  needs?: string[];
}

/** The entry points a hunt's recon mapped, with or without a finding on them. */
export interface ReviewSurface {
  sessionId: string;
  device: string;
  cwd: string;
  createdAt: number;
  entries: Array<{ entry: string; where: string }>;
}

/** GET /api/review/findings: newest first, 100 a page; next is the cursor for the page after, absent on the last. */
export interface ReviewPage {
  items: ReviewRow[];
  next?: string;
  /** On the first page only, newest first, absent when no hunt mapped one. */
  surface?: ReviewSurface[];
}

/** PATCH /api/review/findings/:messageId. revision is the one the caller read; a stale one answers 409. */
export interface ReviewNoteInput {
  note: string;
  fix: string;
  revision: number;
  /** Absent: left as it is. */
  status?: 'open' | 'fixed' | 'dismissed';
  /** Needed to dismiss. */
  statusReason?: string;
}

/** Most characters in a note or a fix. */
export const REVIEW_NOTE_MAX = 4000;
export const REVIEW_REASON_MAX = 500;
/** Rows per page. */
export const REVIEW_PAGE_SIZE = 100;
