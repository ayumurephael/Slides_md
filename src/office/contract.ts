import type { LayoutType } from "../core/slide-layouts";
import type { Media } from "../core/media";

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Span {
  text: string;
  font: string;
  size: number;
  color: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  href?: string;
}

export type Drawing = Box & (
  | { type: "rect"; fill: string; backdrop?: boolean }
  | { type: "text"; spans: Span[] }
  | { type: "media"; media: Media; alt: string }
);

export interface ShapeSnapshot extends Box {
  id: string;
  name: string;
  text?: string;
}

export interface PageSize {
  width: number;
  height: number;
}

export interface SlideHost {
  selected(): Promise<string>;
  select(slideId: string): Promise<void>;
  ids(): Promise<string[]>;
  pageSize(): Promise<PageSize | null>;
  create(layout: LayoutType, index?: number): Promise<string>;
  inspect(slideId: string): Promise<ShapeSnapshot[]>;
  /** Stage new shapes only. The caller decides when old shapes can be removed. */
  draw(slideId: string, items: (Drawing & { name: string })[]): Promise<ShapeSnapshot[]>;
  /** Verify ID and name before deleting each shape. Never delete the slide. */
  remove(slideId: string, items: ShapeSnapshot[], replacements?: ShapeSnapshot[]): Promise<void>;
}
