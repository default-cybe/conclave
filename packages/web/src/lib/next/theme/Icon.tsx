/**
 * Icons of the Next look (r8 DESIGN.md 4.7). <Icon name="folder"> draws the
 * active pack's SVG for that id when it maps one (a mask in the text colour,
 * so it follows states), else the lucide icon of that kebab name from the
 * static map below (no import *, so tree-shaking keeps working). An area that
 * needs an icon not listed calls registerIcon from its own file.
 */
import type { CSSProperties, ReactNode } from 'react';
import {
  ArrowUp, ArrowUpRight, BookOpen, Bot, Briefcase, CalendarClock, CalendarDays, ChartNoAxesColumn, Check, ChevronDown, ChevronRight, Clock, Code, CornerDownRight, Ellipsis, ExternalLink,
  FileCode2, FileText, FlaskConical, Folder, FolderInput, FolderMinus, FolderPlus, History, House, Inbox, Laptop, MessageCircleQuestion, Mic, Monitor, Moon, MoreHorizontal, Palette,
  PanelRight, PenTool, Plus, RotateCw, Sailboat, Search, Send, Settings2, Shield, ShieldAlert, ShieldCheck, ShieldHalf, SlidersHorizontal, SquarePen, Star, StickyNote, Sun, Workflow, Wrench, X,
  type LucideIcon,
} from 'lucide-react';
import { useThemeStore } from './store';

const LUCIDE: Record<string, LucideIcon> = {
  'arrow-up': ArrowUp, 'arrow-up-right': ArrowUpRight, 'book-open': BookOpen, bot: Bot, briefcase: Briefcase, 'calendar-clock': CalendarClock, 'calendar-days': CalendarDays,
  'chart-no-axes-column': ChartNoAxesColumn, check: Check, 'chevron-down': ChevronDown, 'chevron-right': ChevronRight, clock: Clock, code: Code, 'corner-down-right': CornerDownRight,
  ellipsis: Ellipsis, 'external-link': ExternalLink, 'file-code-2': FileCode2, 'file-text': FileText, 'flask-conical': FlaskConical, folder: Folder, 'folder-input': FolderInput,
  'folder-minus': FolderMinus, 'folder-plus': FolderPlus, history: History, house: House, inbox: Inbox, laptop: Laptop, 'message-circle-question': MessageCircleQuestion, mic: Mic,
  monitor: Monitor, moon: Moon, 'more-horizontal': MoreHorizontal, palette: Palette, 'panel-right': PanelRight, 'pen-tool': PenTool, plus: Plus, 'rotate-cw': RotateCw, sailboat: Sailboat,
  search: Search, send: Send, 'settings-2': Settings2, shield: Shield, 'shield-alert': ShieldAlert, 'shield-check': ShieldCheck, 'shield-half': ShieldHalf,
  'sliders-horizontal': SlidersHorizontal, 'square-pen': SquarePen, star: Star, 'sticky-note': StickyNote, sun: Sun, workflow: Workflow, wrench: Wrench, x: X,
};

/** Add a lucide icon under its kebab name (call at module load). */
export function registerIcon(name: string, C: LucideIcon): void {
  LUCIDE[name] = C;
}

/** Every id <Icon> can draw without a pack (for /reference and the editor). */
export const builtinIconIds = (): string[] => Object.keys(LUCIDE).sort();

export function Icon({ name, size = 16, className, title }: { name: string; size?: number; className?: string; title?: string }): ReactNode {
  const url = useThemeStore((s) => s.icons[name]);
  const stroke = useThemeStore((s) => s.stroke);
  const a11y = title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true as const };
  if (url) return <span {...a11y} className={`nx-icon ${className ?? ''}`} style={{ '--nx-icon': `url("${url}")`, width: size, height: size } as CSSProperties} />;
  const L = LUCIDE[name];
  if (!L) return <span aria-hidden className={className} style={{ display: 'inline-block', width: size, height: size }} />;
  return <L size={size} strokeWidth={stroke} className={className} {...a11y} />;
}
