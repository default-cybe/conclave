/**
 * A chat's topic icon in the Next look's side panel: the name the title call
 * picked (session meta.icon, core session/topic-icons.ts) as a small
 * muted lucide glyph. No icon, or a name this list does not know: nothing.
 */
import { BookOpen, Briefcase, Bug, Calendar, ChartLine, Code, Cpu, FileText, Gift, Globe, GraduationCap, Image, Mail, Map as MapIcon, MessageSquare, Music, Server, Shield, Sparkles, SquareTerminal, Table, Video, Wallet, Wrench, type LucideIcon } from 'lucide-react';
import type { TopicIcon as TopicName } from '@conclave/core/session/topic-icons';
import { useHub } from '@/store/store';

const ICONS: Record<TopicName, LucideIcon> = {
  code: Code,
  terminal: SquareTerminal,
  bug: Bug,
  shield: Shield,
  'file-text': FileText,
  table: Table,
  image: Image,
  video: Video,
  music: Music,
  gift: Gift,
  calendar: Calendar,
  mail: Mail,
  money: Wallet,
  'home-server': Server,
  globe: Globe,
  book: BookOpen,
  graduation: GraduationCap,
  briefcase: Briefcase,
  message: MessageSquare,
  wrench: Wrench,
  chart: ChartLine,
  map: MapIcon,
  cpu: Cpu,
  sparkles: Sparkles,
};

/** The lucide glyph for a topic name, or undefined. */
export function topicGlyph(name: unknown): LucideIcon | undefined {
  return typeof name === 'string' && Object.hasOwn(ICONS, name) ? ICONS[name as TopicName] : undefined;
}

export function TopicIcon({ id }: { id: string }) {
  const Icon = useHub((s) => topicGlyph(s.sessions[id]?.meta?.icon));
  return Icon ? <Icon aria-hidden className="nx-topic" strokeWidth={1.75} /> : null;
}
