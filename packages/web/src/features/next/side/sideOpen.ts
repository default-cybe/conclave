/**
 * Which side-panel collections are open (r8 DESIGN.md §1.2 S6-S7): Made by
 * you and Folders start closed; the choice is kept per device in
 * localStorage `conclave.next.side.open`.
 */
import { useSyncExternalStore } from 'react';

export type SideSection = 'madeby' | 'folders';
const KEY = 'conclave.next.side.open';
const listeners = new Set<() => void>();

/** The stored list, keeping only known names; anything broken reads as all closed. */
export function parseOpen(raw: string | null): SideSection[] {
  try {
    const v = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is SideSection => x === 'madeby' || x === 'folders') : [];
  } catch {
    return [];
  }
}

const read = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

export function useSideOpen(name: SideSection): [boolean, () => void] {
  const raw = useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), read);
  const open = parseOpen(raw).includes(name);
  const toggle = () => {
    const now = parseOpen(read());
    localStorage.setItem(KEY, JSON.stringify(open ? now.filter((x) => x !== name) : [...now, name]));
    listeners.forEach((l) => l());
  };
  return [open, toggle];
}
