import { syntaxTree } from "@codemirror/language";
import { type EditorState, StateField, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import type { MarkdownExtension } from "@lezer/markdown";
import { displayMathAt } from "../core/sections";
import { indexedDocument } from "./draft";

const prefix = /^!\[[^\n\\[\]\x60*_<~]{0,200}\]\((data:image\/(?:png|jpeg|webp|gif);base64,)/i;

// Only shortcut simple, embedded image syntax. General links, markup in alt
// text, escapes, code and external URLs remain the normal Markdown parser's job.
export const embeddedImageSyntax: MarkdownExtension = {
  parseInline: [{
    name: "EmbeddedImage",
    before: "Image",
    parse(cx, char, pos) {
      if (char !== 33 || cx.char(pos + 1) !== 91) return -1;
      const match = prefix.exec(cx.slice(pos, pos + 256));
      if (!match) return -1;
      const start = pos + match[0].length;
      const end = cx.text.indexOf(")", start - cx.offset) + cx.offset;
      if (end <= start || /[^A-Za-z0-9+/=]/.test(cx.slice(start, end))) return -1;
      return cx.addElement(cx.elt("Image", pos, end + 1, [cx.elt("URL", start - match[1].length, end)]));
    },
  }],
};

class ImageData extends WidgetType {
  constructor(readonly label: string) { super(); }
  eq(other: ImageData) { return other.label === this.label; }
  toDOM() {
    const tag = document.createElement("span");
    tag.className = "cm-image-data";
    tag.textContent = this.label;
    tag.title = "已折叠内嵌图片数据。复制或导出时保留完整地址。";
    return tag;
  }
}

function imageDecorations(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const tree = syntaxTree(state);
  function add(from: number, to: number) {
    const match = /^data:image\/(png|jpeg|webp|gif);base64,/i.exec(state.sliceDoc(from, from + 32));
    if (!match) return;
    const kb = Math.ceil((to - from - match[0].length) * .75 / 1024);
    const widget = new ImageData(match[1].toUpperCase() + " · " + kb + " KiB");
    ranges.push(Decoration.replace({ widget }).range(from, to));
  }
  tree.iterate({
    enter({ name, node, from, to }) {
      if (name === "URL" && to - from >= 64 && node.parent?.name === "Image") add(from, to);
    },
  });
  // CodeMirror initially parses only a viewport. Multiple pasted images can
  // exceed that limit even though the folded result fits on a single screen.
  // Protect standalone payloads immediately until the next parse catches up.
  const doc = state.doc;
  if (tree.length < doc.length && indexedDocument(doc).source.includes("](data:image/", tree.length)) {
    let fence = "";
    for (let i = doc.lineAt(tree.length).number; i <= doc.lines; i++) {
      const line = doc.line(i);
      if (line.from < tree.length) continue;
      const marker = /^ {0,3}(\x60{3,}|~{3,})/.exec(line.text)?.[1];
      if (fence) {
        if (marker?.startsWith(fence) && marker === line.text.trim()) fence = "";
        continue;
      }
      if (marker) { fence = marker; continue; }
      const math = displayMathAt(i, doc.lines + 1, n => doc.line(n).text.trim());
      if (math) { i = math.last; continue; }
      if (line.length < 64 || !line.text.endsWith(")")) continue;
      const match = prefix.exec(line.text);
      if (!match || /[^A-Za-z0-9+/=]/.test(line.text.slice(match[0].length, -1))) continue;
      add(line.from + match[0].length - match[1].length, line.to - 1);
    }
  }
  return Decoration.set(ranges);
}

// Keep a single source of truth: the editor owns the original data URI. Both
// modes collapse its bytes, including on the active line; clipboard, history
// and storage continue to use the unmodified document and UTF-16 offsets.
export const embeddedImages = StateField.define<DecorationSet>({
  create: imageDecorations,
  update(value, tr) {
    return tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? imageDecorations(tr.state) : value;
  },
  provide: field => [
    EditorView.decorations.from(field),
    EditorView.atomicRanges.of(view => view.state.field(field)),
  ],
});
