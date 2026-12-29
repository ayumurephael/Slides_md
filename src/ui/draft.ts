import type { Text } from "@codemirror/state";
import { parseSlideSections } from "../core/document/sections";

export type Scope = "current" | "all";

// A CodeMirror Text is immutable. Scan it once for both the editor decorations
// and the page switcher, even if moving the caret causes a repaint.
const index = new WeakMap<Text, { source: string; pages: ReturnType<typeof parseSlideSections> }>();
export function indexedDocument(doc: Text) {
  let result = index.get(doc);
  if (!result) {
    const source = doc.toString();
    result = { source, pages: parseSlideSections(source) };
    index.set(doc, result);
  }
  return result;
}

/** A single-slide source must never implicitly become the deck source. */
export class Draft {
  source = "";
  slideId: string | null = null;
  private saved = "";

  get dirty() { return this.source !== this.saved; }
  get single() { return this.slideId !== null; }

  open(source: string, slideId: string | null = null): string {
    this.slideId = slideId;
    this.source = this.saved = source.replace(/\r\n?/g, "\n");
    return this.source;
  }

  savedCopy(snapshot: string, scope: Scope, pages: number) {
    if (scope === "all" || pages === 1) this.saved = snapshot;
  }
}
