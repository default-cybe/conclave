/**
 * One Spend number on Usage (spec A.3): the figure in stat size, its label,
 * one sub-line and the change against the range before. A card surface like
 * the limit cards; no icon, no trend arrow, no sparkline (the chart sits
 * right under it).
 */
import type { ReactNode } from 'react';
import { cn } from '@/lib/text';

export function StatCard({ value, label, sub, delta, title, className }: { value: ReactNode; label: string; sub?: ReactNode; delta?: string; /** Tooltip on the figure ("includes estimated prices"). */ title?: string; className?: string }) {
  return (
    <div className={cn('min-w-0 rounded-[var(--r-2)] border border-rule bg-card px-4 py-3 phone:px-3', className)}>
      <div className="truncate text-[12px] text-fg-3 phone:text-[13px]">{label}</div>
      <div className="t-stat mt-0.5 truncate text-fg" title={title}>
        {value}
      </div>
      {sub && <div className="mt-0.5 truncate text-[12px] text-fg-3 phone:text-[12px]">{sub}</div>}
      {delta && <div className="truncate text-[12px] text-fg-3">{delta}</div>}
    </div>
  );
}
