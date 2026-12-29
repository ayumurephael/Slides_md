import { markdown } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { formatNotices, formatSelection, linkSelection, wrapSelection } from "./format-actions";
import { embeddedImages } from "../images/embedded-images";
import { syntax } from "./live-markdown";

const editor = (doc: string, anchor = 0, head = doc.length) => EditorState.create({
  doc, selection: { anchor, head }, extensions: [history(), markdown({ extensions: syntax }), embeddedImages],
});

test("formatting toggles preserve the selected text and distinguish italic from bold", () => {
  let state = editor("中文");
  const wrap = (mark: string) => {
    state = state.update(wrapSelection(state, mark)).state;
    const sel = state.selection.main;
    expect(state.sliceDoc(sel.from, sel.to)).toBe("中文");
    return state.sliceDoc();
  };
  expect(wrap("**")).toBe("**中文**");
  expect(wrap("*")).toBe("***中文***");
  expect(wrap("*")).toBe("**中文**");
  expect(wrap("**")).toBe("中文");
  expect(wrap("*")).toBe("*中文*");
  expect(wrap("*")).toBe("中文");
});

test("whole mixed runs toggle at their real delimiters and partial runs stay intact", () => {
  const state = editor("**a** and **b**");
  expect(state.update(wrapSelection(state, "**")).state.sliceDoc()).toBe("a and b");
  const partial = editor("**a** and **b**", 2, 13);
  expect(partial.update(wrapSelection(partial, "**")).state.sliceDoc()).toBe(partial.sliceDoc());
});

test("forward and reverse cross-page operations cannot remove real page boundaries", () => {
  for (const doc of ["A\n---\nB", "\\begin{frame}{A}\n\\end{frame}\n\\begin{frame}{B}\n\\end{frame}"]) {
    for (const anchor of [0, doc.length]) {
      const state = EditorState.create({ doc, selection: { anchor, head: doc.length - anchor }, extensions: [formatNotices] });
      for (const action of ["bold", "quote", "task", "math", "fence", "table", "footnote"] as const) {
        const tr = state.update(formatSelection(state, action));
        expect(tr.docChanged).toBe(false);
        expect(tr.state.field(formatNotices)).toContain("分页");
      }
      expect(state.update(linkSelection(state, "标题", "https://example.org")!).docChanged).toBe(false);
    }
  }
  const literal = editor("~~~\n---\n~~~");
  expect(literal.update(formatSelection(literal, "fence")).docChanged).toBe(true);
  const boundary = editor("A\n---\nB", 3, 3);
  expect(boundary.update(wrapSelection(boundary, "**")).docChanged).toBe(false);
  const removed = editor("> ---");
  expect(removed.update(formatSelection(removed, "quote")).docChanged).toBe(false);
});

test("multiline quotes, tasks, safe code fences and links", () => {
  for (const action of ["quote", "task"] as const) {
    let state = editor("一\n二");
    state = state.update(formatSelection(state, action)).state;
    expect(state.sliceDoc()).toBe(action === "quote" ? "> 一\n> 二" : "- [ ] 一\n- [ ] 二");
    expect(state.update(formatSelection(state, action)).state.sliceDoc()).toBe("一\n二");
  }
  const code = editor("A\n\x60\x60\x60\nB");
  expect(code.update(formatSelection(code, "fence")).state.sliceDoc()).toMatch(/^\x60{4}\n/);
  const link = editor("[text]");
  expect(linkSelection(link, "text", "javascript:alert(1)")).toBeUndefined();
  expect(linkSelection(link, "text", "https://name:pass@example.com")).toBeUndefined();
  expect(link.update(linkSelection(link, "[text]", "https://example.org/a(b)")!).state.sliceDoc())
    .toBe("[\\[text\\]](https://example.org/a%28b%29)");
});

test("footnotes are unique on the current page and the reference and body undo together", () => {
  const doc = "A[^1]\n\n[^1]: first\n---\nB";
  let state = editor(doc, 1, 1);
  state = state.update(formatSelection(state, "footnote")).state;
  expect(state.sliceDoc()).toContain("A[^2][^1]");
  expect(state.sliceDoc()).toContain("[^2]: 注释内容\n\n---\nB");
  expect(undo({ state, dispatch: tr => { state = tr.state; } })).toBe(true);
  expect(state.sliceDoc()).toBe(doc);
  const end = editor("最后一页", 4, 4);
  expect(end.update(formatSelection(end, "footnote")).state.sliceDoc()).toBe("最后一页[^1]\n\n[^1]: 注释内容");
  const other = editor(doc, doc.length, doc.length);
  expect(other.update(formatSelection(other, "footnote")).state.sliceDoc()).toContain("B[^2]\n\n[^2]: 注释内容");
});

test("folding large image payloads keeps Markdown, offsets and escaped code intact", () => {
  const data = "data:image/png;base64," + "a".repeat(5000);
  const line = "![原图](" + data + ")";
  const state = editor(line + "\n\n~~~\n" + line + "\n~~~");
  const hidden = state.field(embeddedImages);
  expect(hidden.size).toBe(1);
  const range = hidden.iter();
  expect(state.sliceDoc(range.from, range.to)).toBe(data);
  expect(state.sliceDoc()).toContain(line);
});

test("only embedded image URLs are folded, preserving external links, raw text, code and escapes", () => {
  const data = "data:image/png;base64," + "a".repeat(5000);
  const image = "![图](" + data + ")";
  expect(editor(image + "\n\n" + image).field(embeddedImages).size).toBe(2);
  expect(editor(image + "\n\n~~~\n" + image + "\n~~~").field(embeddedImages).size).toBe(1);
  for (const source of [
    "![外链](https://example.org/a.png)", "~~~\n" + image + "\n~~~", "\\" + image,
    "\u0060" + image + "\u0060", "文本 " + data, "    " + image, "[x](" + data + ")", "$$\n" + image + "\n$$",
  ]) expect(editor(source).field(embeddedImages).size).toBe(0);
});
