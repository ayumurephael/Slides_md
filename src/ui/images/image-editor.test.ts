import { EditorState } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import { EditorView } from "@codemirror/view";
import { imageWidth, withImageWidth } from "../../core/document/image-width";
import { parsePage, renderMarkdownHTML } from "../../core/document/markdown-parser";
import { layoutPage, renderers } from "../../core/layout/layout-engine";
import { DEFAULT_RENDER_OPTIONS as options } from "../../types/ir";
import { embeddedImages } from "./embedded-images";
import { editableImage, updateImage } from "./image-editor";
import { syntax } from "../editor/live-markdown";

const image = "data:image/png;base64," + "B".repeat(6000);
const source = "![方法 A](" + image + ' "width=240")';

test("live mode replaces one image while source mode folds only the data", () => {
  for (const live of [true, false]) {
    const state = EditorState.create({ doc: source, extensions: [
      markdown({ extensions: syntax }), embeddedImages,
      live ? EditorView.editorAttributes.of({ class: "cm-live" }) : [],
    ] });
    const ranges = state.field(embeddedImages);
    expect(ranges.size).toBe(1);
    const range = ranges.iter();
    expect(state.sliceDoc(range.from, range.to)).toBe(live ? source : image);
  }
});

test.each(["", ' "title"', " 'a title'", " (note)", ' "实验数据 (2019)"'])(
  "non-destructive sizing preserves external link, title and adjacent text %s", suffix => {
    const url = "https://example.org/data(2019).png";
    const original = "![方法 A](" + url + suffix + ")";
    const start = original.indexOf(url);
    const node = editableImage(original, start, start + url.length)!;
    const resized = updateImage(node, node.alt, node.src, 240);
    const parsed = editableImage(resized, start, start + url.length)!;
    expect(imageWidth(parsed.title)).toBe(240);
    expect(updateImage(parsed, parsed.alt, parsed.src)).toBe(original);
    expect(parsePage(resized).elements[0]).toMatchObject({ type: "image", widthPx: 240 });
  });

test("safe width metadata and a large attachment survive preview, layout and raw Markdown", async () => {
  expect(() => withImageWidth("", 0)).toThrow();
  expect(() => withImageWidth("", 1.5)).toThrow();
  expect(imageWidth("width=16385")).toBeUndefined();
  expect(imageWidth('width=20" onload="">')).toBeUndefined();
  const page = parsePage(source);
  expect(page.elements[0]).toMatchObject({ type: "image", src: image, alt: "方法 A", widthPx: 240 });
  expect(renderMarkdownHTML(source)).toContain('width="240"');
  const draw = await layoutPage(page.elements, options, { width: 960, height: 540 }, [], {
    ...renderers, image: async () => ({ kind: "png", widthPt: 640, heightPt: 320, data: "sample" }),
  });
  expect(draw.items.find(x => x.type === "media")).toMatchObject({ width: 180, height: 90 });
});

test("edited alt text safely preserves brackets, vertical bars and the exact original URL", () => {
  const raw = "![old](" + image + ' "")';
  const from = raw.indexOf(image);
  const parsed = editableImage(raw, from, from + image.length)!;
  expect(updateImage(parsed, parsed.alt, parsed.src)).toBe(raw);
  const next = updateImage(parsed, "x [1] | y", parsed.src, 300);
  expect(parsePage(next).elements[0]).toMatchObject({ type: "image", src: image, alt: "x [1] | y", widthPx: 300 });
});
