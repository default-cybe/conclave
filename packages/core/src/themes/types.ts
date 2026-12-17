/**
 * theme.json, version 1 (r8 DESIGN.md 4.3; schema.json is the full contract).
 * Every block is optional except schema, id and name.
 */
import type { SlotName } from './slots';

export const PALETTE_KEYS = ['page', 'rail', 'lift', 'sel', 'rule', 'ink', 'dim', 'base', 'chat', 'assistant', 'code', 'security', 'canvas', 'need', 'needbg', 'sun', 'onsun', 'skyink', 'ok', 'warn', 'fault', 'onAccent'] as const;
export type PaletteKey = (typeof PALETTE_KEYS)[number];
export type Palette = Partial<Record<PaletteKey, string>>;

export interface FontFaceDef {
  family: string;
  src: string[];
  weight?: string;
  style?: 'normal' | 'italic';
  stretch?: string;
  unicodeRange?: string;
}
export interface FontRole {
  family?: string;
  fallback?: string;
  features?: string;
  tracking?: number;
}
export const FONT_ROLES = ['ui', 'reading', 'heading', 'numbers', 'code'] as const;
export type FontRoleName = (typeof FONT_ROLES)[number];
export interface TypeStep {
  size?: number;
  line?: number;
  weight?: number;
  strong?: number;
  phoneSize?: number;
  phoneLine?: number;
}
export const TYPE_ROLES = ['meta', 'ui', 'body', 'reading', 'title', 'page', 'greeting', 'figure'] as const;
export type MotionUse = 'none' | { keyframes?: string; duration?: number; easing?: string; delay?: number };
export const MOTION_ELEMENTS = ['message.arrive', 'text.ink', 'tool.receipt', 'run.branch', 'progress.advance', 'fold', 'menu.open', 'menu.close', 'panel.open', 'question.step', 'folder.file', 'press', 'theme.switch', 'nextgen.switch'] as const;
export type MotionElement = (typeof MOTION_ELEMENTS)[number];

export interface PanelDef {
  id: string;
  title: string;
  icon?: string;
  file: string;
  place: 'rightpanel' | 'home';
  height?: number;
}

export interface ThemePack {
  $schema?: string;
  schema: 1;
  id: string;
  name: string;
  version?: string;
  author?: string;
  description?: string;
  extends?: string;
  colors?: { light?: Palette; dark?: Palette };
  fonts?: { faces?: FontFaceDef[]; roles?: Partial<Record<FontRoleName, FontRole>> };
  type?: Partial<Record<(typeof TYPE_ROLES)[number], TypeStep>>;
  shape?: {
    radius?: Partial<Record<'control' | 'row' | 'chip' | 'card' | 'composer' | 'send' | 'menu' | 'sheet' | 'bubble', number>>;
    border?: { width?: number; composer?: number; sheetRing?: boolean };
    shadow?: Partial<Record<'menu' | 'composer' | 'composerHome' | 'card' | 'dialog', string>>;
  };
  space?: { density?: 'compact' | 'regular' | 'roomy'; row?: number; rowTouch?: number; rail?: number; column?: number; gutter?: number };
  icons?: { stroke?: number; map?: Record<string, string> };
  motion?: {
    easing?: Record<string, string>;
    keyframes?: Record<string, Record<string, Record<string, string | number>>>;
    use?: Partial<Record<MotionElement, MotionUse>>;
    reduce?: 'respect' | 'always';
  };
  slots?: Partial<Record<SlotName, string[]>>;
  panels?: PanelDef[];
  art?: { nightTint?: string; dayTint?: string };
  behavior?: { adaptiveAccent?: boolean; polarity?: 'both' | 'light' | 'dark' };
  css?: string;
}

/** One problem in a pack: a JSON Pointer into theme.json (or a file path), and what is wrong. */
export interface ThemeIssue {
  path: string;
  message: string;
  severity: 'error' | 'warning';
}

/**
 * A pack after extends, defaults and checks. Asset references are qualified
 * as "<packId>/<path>" (assets of a parent stay in the parent's folder), so a
 * client fetches /api/next/themes/<packId>/files/<path>.
 */
export type ResolvedPack = ThemePack & { chain: string[] };

export interface ThemeFileInfo {
  path: string;
  size: number;
  type: string;
  sha256: string;
}

/** GET /api/next/themes */
export interface ThemeListItem {
  id: string;
  name: string;
  builtin: boolean;
  extends?: string;
  rev: string;
  updatedAt?: number;
  size: number;
  files: number;
  valid: boolean;
  error?: string;
}

/** GET /api/next/themes/:id */
export interface ThemeDetail {
  theme: ThemePack;
  resolved: ResolvedPack | null;
  /** resolved with every colour as #rrggbbaa, for Android and iOS. */
  native: ResolvedPack | null;
  files: ThemeFileInfo[];
  rev: string;
  errors: ThemeIssue[];
  warnings: ThemeIssue[];
  builtin: boolean;
}
