import { syntaxTree } from "@codemirror/language";
import { type EditorState, StateField, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import type { MarkdownExtension } from "@lezer/markdown";
import { displayMathAt } from "../../core/document/sections";
import { indexedDocument } from "../draft";
import { imageWidth } from "../../core/document/image-width";
import { editableImage, loadPreview, openImageEditor, type EditableImage } from "./image-editor";

const prefix = /^!\[(?:\\[\\[\]|]|[^\n\\[\]]){0,200}\]\((data:image\/(?:png|jpeg|webp|gif);base64,)/i;

// The fast path must also cover images resized in the editor. Keep the title
// outside the URL token so a width change leaves the bytes untouched.
function dataEnd(text: string, start: number, close: number) {
  if (close <= start) return -1;
  const separator = /[^A-Za-z0-9+/=]/.exec(text.slice(start, close));
  if (!separator) return close;
  const end = start + separator.index;
  return end > start && /^[ \t]+"[^"\n]*"$/.test(text.slice(end, close)) ? end : -1;
}

// Only shortcut embedded image syntax. General links, nested brackets,
// code and external URLs remain the normal Markdown parser's job.
export const embeddedImageSyntax: MarkdownExtension = {
  parseInline: [{
    name: "EmbeddedImage",
    before: "Image",
    parse(cx, char, pos) {
      if (char !== 33 || cx.char(pos + 1) !== 91) return -1;
      const match = prefix.exec(cx.slice(pos, pos + 456));
      if (!match) return -1;
      const start = pos + match[0].length;
      const close = cx.text.indexOf(")", start - cx.offset);
      const end = dataEnd(cx.text, start - cx.offset, close);
      if (end < 0) return -1;
      return cx.addElement(cx.elt("Image", pos, close + cx.offset + 1,
        [cx.elt("URL", start - match[1].length, end + cx.offset)]));
    },
  }],
};

class ImageData extends WidgetType {
  constructor(readonly label: string, readonly image?: EditableImage, readonly offset = 0) { super(); }
  eq(other: ImageData) {
    return other.label === this.label && other.offset === this.offset && other.image?.source === this.image?.source;
  }
  toDOM(view: EditorView) {
    const tag = document.createElement("span");
    tag.className = "cm-image-data";
    tag.textContent = this.label;
    tag.title = "已折叠内嵌图片数据。复制或导出时保留完整地址。";
    const image = this.image;
    if (!image) return tag;
    if (!this.offset) {
      const preview = document.createElement("img");
      const caption = document.createElement("span");
      preview.alt = image.alt;
      preview.loading = "lazy";
      const width = imageWidth(image.title);
      if (width) preview.width = width;
      caption.className = "image-caption";
      caption.textContent = [image.alt, this.label, width && width + " px"].filter(Boolean).join(" · ");
      const failed = () => {
        preview.hidden = true;
        caption.textContent = (image.alt || "图片") + " · 无法预览，点击替换";
        view.requestMeasure();
      };
      preview.onerror = failed;
      preview.onload = () => view.requestMeasure();
      if (!loadPreview(preview, image.src)) failed();
      tag.classList.toggle("cm-image-data", !!this.label);
      tag.classList.add("cm-image-preview");
      tag.replaceChildren(preview, caption);
    }
    tag.title = "编辑替代文字、调整大小或替换图片";
    tag.setAttribute("aria-label", "编辑图片 " + image.alt);
    tag.setAttribute("role", "button");
    tag.tabIndex = 0;
    const edit = () => openImageEditor(view, view.posAtDOM(tag) - this.offset, image);
    tag.onmousedown = event => { if (event.button === 0) event.preventDefault(); };
    tag.onclick = edit;
    tag.onkeydown = event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      edit();
    };
    return tag;
  }
}

function imageDecorations(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const tree = syntaxTree(state);
  const live = state.facet(EditorView.editorAttributes).some(attr =>
    typeof attr !== "function" && attr.class?.split(" ").includes("cm-live"));
  function add(from: number, to: number, start: number, end: number) {
    const match = /^<?data:image\/(png|jpeg|webp|gif);base64,/i.exec(state.sliceDoc(from, from + 32));
    if (!match && !live) return;
    const image = editableImage(state.sliceDoc(start, end), from - start, to - start);
    const label = match ? match[1].toUpperCase() + " · " +
      Math.ceil((to - from - match[0].length) * .75 / 1024) + " KiB" : "";
    if (live && image) {
      ranges.push(Decoration.replace({ widget: new ImageData(label, image) }).range(start, end));
    } else if (match) {
      const widget = new ImageData(label, image, from - start);
      ranges.push(Decoration.replace({ widget }).range(from, to));
    }
  }
  tree.iterate({
    enter({ name, node, from, to }) {
      if (name !== "Image") return;
      const url = node.getChild("URL");
      if (url) add(url.from, url.to, from, to);
      return false;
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
      if (!match) continue;
      const end = dataEnd(line.text, match[0].length, line.length - 1);
      if (end >= 0) add(line.from + match[0].length - match[1].length, line.from + end, line.from, line.to);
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
    return tr.docChanged || tr.reconfigured || syntaxTree(tr.startState) !== syntaxTree(tr.state)
      ? imageDecorations(tr.state) : value;
  },
  provide: field => [
    EditorView.decorations.from(field),
    EditorView.atomicRanges.of(view => view.state.field(field)),
  ],
});
