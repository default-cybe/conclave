import type { ReactNode } from 'react';
import { bytes, CAPS, isObject, validId, validValue, writable, type Component, type FieldSpec, type SurfaceLayout, type SurfaceSpec } from '@conclave/core/surface/spec';
import type { TransferSnapshot } from '@conclave/core/types';

export type Change = { field: string; value: unknown };
export interface SurfaceViewProps {
  spec: SurfaceSpec;
  dataModel: SurfaceSpec['dataModel'];
  initialNumbers?: Record<string,number>;
  assetUrl(id: string): string | undefined;
  onCommit(changes: Change[]): void | Promise<void>;
  /** The shell owns confirmation, serialization and the current revision. */
  onInvoke(name: string): void | Promise<void>;
  width?: number;
  layout?: SurfaceLayout;
  readOnly?: boolean;
  follow?(toolUseId: string): TransferSnapshot | undefined;
}

export function changesFor(fields: SurfaceSpec['fields'], patch: unknown): Change[] | null {
  if (!isObject(patch)) return null;
  const changes: Change[] = [];
  for (const [field, value] of Object.entries(patch)) {
    if (!validId(field) || !writable(fields[field]) || !validValue(fields[field], value)) return null;
    changes.push({ field, value });
  }
  return changes.length && bytes({ changes, baseRevision: Number.MAX_SAFE_INTEGER }) <= CAPS.patch ? changes : null;
}

export const keyOf = (v: unknown): string | undefined => isObject(v) && typeof v['@path'] === 'string' ? v['@path'].slice(1) : undefined;
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
export const display = (v: unknown): string => v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
export type Row = Record<string, unknown>;
export const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
export const records = (v: unknown): Row[] => list(v).map((r, i) => isObject(r) ? r : { id: display(r) || i, label: display(r) });

/** Only resolve schema props, never interpret pointers inside record data. */
export function resolve(c: Component, model: SurfaceSpec['dataModel']) {
  const read = (v: unknown) => { const key = keyOf(v); return key ? model[key] : v; };
  const props = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, read(v)]));
  if (isObject(c.adjust)) props.adjust = Object.fromEntries(Object.entries(c.adjust).map(([k, v]) => [k, read(v)]));
  return props;
}

export interface Part {
  component: Component;
  // KIT validates the shape of each prop. Array elements still need narrowing.
  p: Record<string, any>;
  label: string;
  narrow: boolean;
  disabled: boolean;
  field(prop: string): FieldSpec | undefined;
  change(prop: string, value: unknown): void;
  asset(prop: string): string | undefined;
  follow: SurfaceViewProps['follow'];
  children: { id: string; label: string; view: ReactNode }[];
  invoke(): void;
  clocks: Map<string, Set<HTMLMediaElement>>;
}
