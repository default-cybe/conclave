import { createContext, useContext } from 'react';

/**
 * How far the phone's quiet row compacts to stay on one line (Android
 * QuietRowFit): 1 Options is an icon, 2 the limits chip says "97%" only,
 * 3 the folder chip leaves out the hub, 4 Bypass is a red shield, 5 the
 * model chip truncates. 0 everywhere else.
 */
export const QUIET = { OPTIONS_ICON: 1, LIMITS_SHORT: 2, PLACE_SHORT: 3, BYPASS_ICON: 4, MODEL_SHORT: 5 } as const;

export const QuietLevel = createContext(0);

export const useQuietLevel = () => useContext(QuietLevel);

/**
 * The next level after a render: back to 0 when the row's width changed, one step more while it overflows.
 * shortcut: a narrower content at the same width keeps its level, upgrade when chips change size often.
 */
export function nextQuietLevel(level: number, widthChanged: boolean, overflows: boolean): number {
  if (widthChanged && level > 0) return 0;
  return overflows && level < QUIET.MODEL_SHORT ? level + 1 : level;
}
