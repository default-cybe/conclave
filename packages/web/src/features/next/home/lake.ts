/** Whether Home shows the calm lake strip (Home ⋯ > Show the lake), per device. */
import { useSyncExternalStore } from 'react';

// shortcut: a per-device choice in localStorage; a pack can also put `lake` into home.sections
const LAKE_KEY = 'conclave.next.home.lake';
const listeners = new Set<() => void>();

export const readLake = (): boolean => {
  try {
    return localStorage.getItem(LAKE_KEY) === '1';
  } catch {
    return false;
  }
};

export const useLake = (): boolean => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), readLake);

export const setLake = (on: boolean): void => {
  localStorage.setItem(LAKE_KEY, on ? '1' : '0');
  listeners.forEach((l) => l());
};
