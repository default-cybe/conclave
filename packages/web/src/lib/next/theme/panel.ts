/**
 * The read-only feed of a theme pack panel (r8 DESIGN.md 4.9), pure so a
 * test checks it. The parent accepts only these shapes from the panel's
 * frame; public/sandbox.html filters the same way on its side.
 */
import { toHex } from '@conclave/core/themes/color';

export type PanelIn = { type: 'ready' } | { type: 'size'; height: number };

/** A message from a panel, or null to drop it. height is clamped to 80-480. */
export function panelMessage(d: unknown): PanelIn | null {
  const m = d as { conclave?: unknown; v?: unknown; type?: unknown; height?: unknown } | null;
  if (!m || typeof m !== 'object' || m.conclave !== 'panel' || m.v !== 1) return null;
  if (m.type === 'ready') return { type: 'ready' };
  if (m.type === 'size' && typeof m.height === 'number' && Number.isFinite(m.height)) return { type: 'size', height: Math.min(480, Math.max(80, Math.round(m.height))) };
  return null;
}

export interface PanelChat {
  id: string;
  title: string;
  kind: 'chat' | 'session';
  mode: string;
  model: { id: string; label: string; effort?: string };
  running: boolean;
}
export interface PanelUsage {
  provider: string;
  label: string;
  percentLeft: number | null;
  resetsAt: string | null;
}
export interface PanelData {
  panel: { id: string; pack: string; place: 'rightpanel' | 'home' };
  chat: PanelChat | null;
  usage: PanelUsage[];
  theme: { polarity: 'light' | 'dark'; tokens: Record<'page' | 'rail' | 'lift' | 'ink' | 'dim' | 'base' | 'rule' | 'need', string>; font: { ui: string; size: number } };
  locale: string;
  now: string;
}

const TOKENS = ['page', 'rail', 'lift', 'ink', 'dim', 'base', 'rule', 'need'] as const;

/** The palette as the page computes it now, as #rrggbb(aa); a panel gets nothing else of the app. */
export function themeTokens(read: (name: string) => string): PanelData['theme']['tokens'] {
  return Object.fromEntries(TOKENS.map((k) => [k, toHex(read(`--p-${k}`)) ?? '#000000ff'])) as PanelData['theme']['tokens'];
}

/** The one message the parent sends: no message text, files, memory, paths or tokens. */
export const dataMessage = (data: PanelData) => ({ conclavePanel: { conclave: 'panel', v: 1, type: 'data', data } });
