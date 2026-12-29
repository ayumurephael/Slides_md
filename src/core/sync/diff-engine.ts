import type { SlideElement, RenderOptions } from "../../types/ir";
import type { ShapeSnapshot } from "../../office/contract";

export const RENDER_STATE_VERSION = 3;
// Increment this for incompatible layout/theme changes. The snapshot schema
// stays readable so a reflow can still identify and retire the old objects.
export const LAYOUT_REVISION = 3;
export interface RenderState {
  version?: number;
  fingerprints: string[];
  nextYs: number[];
  elementCount: number;
  optionsHash: string;
}

export interface PageState extends RenderState {
  /** Rendered geometry, styles and media by element, independent of source hashes. */
  layoutKeys?: string[];
  shapes: ShapeSnapshot[];
  /** Superseded shapes, kept until Office has acknowledged their removal. */
  pending: ShapeSnapshot[];
  retry?: boolean;
}

export type DiffKind = "no_change" | "full_rebuild" | "incremental";
export interface DiffResult {
  kind: DiffKind;
  firstChangedIndex?: number;
  startY?: number;
  changedIndices?: number[];
}

// A compact index only. Reuse is verified against the saved source and snapshots.
export function djb2(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (h * 33 + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function fingerprintElement(element: SlideElement) {
  return djb2(JSON.stringify(element));
}

export function hashRenderOptions(options: RenderOptions) {
  return JSON.stringify(options);
}

export function computeDiff(old: RenderState | null, next: string[], optionsHash: string): DiffResult {
  if (!old || old.version !== RENDER_STATE_VERSION || old.optionsHash !== optionsHash ||
      old.elementCount !== old.fingerprints.length) return { kind: "full_rebuild" };
  const changedIndices: number[] = [];
  next.forEach((value, i) => {
    if (value !== old.fingerprints[i]) changedIndices.push(i);
  });
  if (!changedIndices.length && old.elementCount === next.length) return { kind: "no_change" };
  const firstChangedIndex = changedIndices[0] ?? next.length;
  const startY = firstChangedIndex ? old.nextYs[firstChangedIndex - 1] : undefined;
  if (firstChangedIndex && !Number.isFinite(startY)) return { kind: "full_rebuild" };
  return { kind: "incremental", firstChangedIndex, startY, changedIndices };
}
