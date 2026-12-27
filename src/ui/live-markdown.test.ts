import { Compartment, EditorState } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import { liveMarkdown, syntax } from "./live-markdown";

function editor(doc: string, anchor = 0) {
  return EditorState.create({
    doc,
    selection: { anchor },
    extensions: [markdown({ extensions: syntax }), liveMarkdown],
  });
}

function hidden(state: EditorState) {
  const text: string[] = [];
  for (const iter = state.field(liveMarkdown).iter(); iter.value; iter.next()) {
    if (!iter.value.spec.class) text.push(state.sliceDoc(iter.from, iter.to));
  }
  return text;
}

function styled(state: EditorState) {
  const spans: [string, string][] = [];
  for (const iter = state.field(liveMarkdown).iter(); iter.value; iter.next()) {
    if (iter.value.spec.class) spans.push([iter.value.spec.class, state.sliceDoc(iter.from, iter.to)]);
  }
  return spans;
}

test("scientific inline formatting reveals only the active token", () => {
  const doc = "\n中文==重点==测试、++变量名++，x^2^ 和 H~2~O\n\n==a====b==";
  const state = editor(doc);
  expect(styled(state)).toEqual([
    ["cm-marked", "重点"], ["cm-inserted", "变量名"], ["cm-super", "2"], ["cm-sub", "2"],
    ["cm-marked", "a"], ["cm-marked", "b"],
  ]);
  expect(hidden(state)).toEqual(["==", "==", "++", "++", "^", "^", "~", "~", "==", "==", "==", "=="]);
  const active = state.update({ selection: { anchor: doc.indexOf("变量") } }).state;
  expect(hidden(active)).toEqual(["==", "==", "^", "^", "~", "~", "==", "==", "==", "=="]);
  expect(active.sliceDoc()).toBe(doc);
});

test("only matched formatting tags without attributes are decorated", () => {
  const doc = "\n<mark>亮</mark> <u>线</u> <SUP>上标</SUP> <sub>下标</sub>\n\n<u style='bad'>原样</u>";
  expect(styled(editor(doc))).toEqual([
    ["cm-marked", "亮"], ["cm-inserted", "线"], ["cm-super", "上标"], ["cm-sub", "下标"],
  ]);
});

test("inline extensions leave code, math, link destinations, strike and literal markers intact", () => {
  const doc = [
    "", "\u0060==a== ++b++ x^2^ H~2~\u0060 $x^2^==y++z++$ ~~原有删除线~~",
    "[链接](https://example.com/==a==/++b++/~2~/^3^)",
    "", "~~~", "==x== ++y++", "~~~",
    "", "\\==未配对==，\\++未配对++，a^x y^，b~x　y~，C++ 与 x == y",
  ].join("\n");
  const state = editor(doc);
  expect(styled(state).map(([name]) => name)).toEqual(["cm-inline-code", "cm-code-block"]);
  expect(hidden(state)).toEqual([
    "\u0060", "\u0060", "$x^2^==y++z++$", "~~", "~~", "[", "]", "(",
    "https://example.com/==a==/++b++/~2~/^3^", ")",
  ]);
});

test("only plain inactive list marks become bullets, including nested items", () => {
  const doc = "\n- 一\n  * 二\n- [ ] 任务\n\n+ 三\n\n1. 四\n\n~~~\n- 示例\n~~~";
  const state = editor(doc);
  expect(hidden(state)).toEqual(["-", "*", "- ", "[ ]", "+"]);
  const active = state.update({ selection: { anchor: doc.indexOf("二") } }).state;
  expect(hidden(active)).toEqual(["-", "- ", "[ ]", "+"]);
  expect(active.sliceDoc()).toBe(doc);
});

test("unclosed scripts cannot consume a later formula, code span or link", () => {
  const doc = "\nx^n$a^2$ 与 a~b\u0060c~d\u0060 或 x^n[链接](https://example.com/^link)";
  const state = editor(doc);
  expect(styled(state)).toEqual([["cm-inline-code", "\u0060c~d\u0060"]]);
  expect(hidden(state)).toEqual([
    "$a^2$", "\u0060", "\u0060", "[", "]", "(", "https://example.com/^link", ")",
  ]);
});

test("scripts accept escaped spaces and preserve the source when selected", () => {
  const doc = "\nx^a\\ b^ 及 H~a\\~b~";
  const state = editor(doc);
  expect(styled(state)).toEqual([["cm-super", "a\\ b"], ["cm-sub", "a\\~b"]]);
  expect(hidden(state)).toEqual(["^", "\\", "^", "~", "\\", "~"]);
  expect(hidden(state.update({ selection: { anchor: 5 } }).state)).toEqual(["~", "\\", "~"]);
  expect(state.sliceDoc()).toBe(doc);
});

test("math and emphasis stay formatted next to active prose and reveal a selected range", () => {
  const source = "# 标题\n第二行有 **重点** 和 $x^2$\n\n$$\na+b\n$$";
  let state = editor(source);
  expect(hidden(state)).toEqual(["**", "**", "$x^2$", "$$\na+b\n$$"]);
  state = state.update({ selection: { anchor: 8 } }).state;
  expect(hidden(state)).toEqual(["# ", "**", "**", "$x^2$", "$$\na+b\n$$"]);
  state = state.update({ selection: { anchor: source.indexOf("x^2") } }).state;
  expect(hidden(state)).toEqual(["# ", "**", "**", "$$\na+b\n$$"]);
  state = state.update({ selection: { anchor: 0, head: state.doc.length } }).state;
  expect(hidden(state)).toEqual([]);
  expect(state.sliceDoc()).toBe(source);
});

test("escaped dollars, price pairs, and nested markdown in code stay raw", () => {
  const doc = ["", "~~~markdown", "# **abc** $x$", "~~~", "    $z$", "", "\u0060$y$\u0060", "\\$5 and $12 or $20"].join("\n");
  expect(hidden(editor(doc))).toEqual(["\u0060", "\u0060"]);
});

test("only the selected cell returns to source, keeping other formulas rendered", () => {
  const table = "| t | y |\n|---|---|\n| 0 | $x$ |";
  const state = editor("# 标题\n\n" + table + "\n\n- [x] 完成\n\n~~~\n- [ ] 代码\n~~~");
  expect(hidden(state)).toEqual([table, "- ", "[x]"]);
  const active = state.update({ selection: { anchor: 9 } }).state;
  expect(hidden(active)).toEqual(["# ", "$x$", "- ", "[x]"]);
  const formula = active.update({ selection: { anchor: active.sliceDoc().indexOf("x$") } }).state;
  expect(hidden(formula)).toEqual(["# ", "- ", "[x]"]);
  expect(formula.sliceDoc()).toBe(state.sliceDoc());
});

test("captions, citations, footnotes and equation labels render without changing the manuscript", () => {
  const source = [
    "标题", "", ": 轨迹 {#fig:trace}", "", "参见 @fig:trace 与 \\eqref{x} [@author] [^n]。",
    "", "$$x=2\\label{x}$$", "", "[@author]: 论文", "[^n]: 原始记录", "", "参见 @fig:missing。",
  ].join("\n");
  const state = editor(source);
  expect(hidden(state)).toEqual([
    ": 轨迹 {#fig:trace}", "@fig:trace", "\\eqref{x}", "[@author]", "[^n]", "$$x=2\\label{x}$$",
    "[@author]:", "[^n]:",
  ]);
  expect(styled(state)).toContainEqual(["cm-reference-error", "@fig:missing"]);
  const active = state.update({ selection: { anchor: source.indexOf("轨迹") } }).state;
  expect(hidden(active)).not.toContain(": 轨迹 {#fig:trace}");
  expect(active.sliceDoc()).toBe(source);
});

test("page labels follow the section scanner and preserve literal markers", () => {
  const doc = "# 第一页\n\n[br]\n> [!TIP]\n\n~~~\n---\n~~~\n\n---\n\n# 第二页";
  expect(hidden(editor(doc))).toEqual(["---", "# "]);
  expect(hidden(editor(doc, doc.lastIndexOf("---")))).toEqual(["# ", "# "]);
});

test("a complete inactive chart folds without hiding regular, open or selected code fences", () => {
  const block = "~~~chart\nline\n| t | A |\n|---|---|\n| Jan | 2 |\n~~~";
  const source = "说明\n\n" + block + "\n\n~~~text\nline\n~~~\n\n结论";
  const state = editor(source);
  expect(hidden(state)).toEqual([block]);
  for (const at of [source.indexOf("chart"), source.indexOf("line"), source.indexOf("Jan"), source.indexOf("\n~~~\n") + 1]) {
    expect(hidden(state.update({ selection: { anchor: at } }).state)).toEqual([]);
  }
  expect(hidden(editor("开始\n\n" + block.slice(0, -3)))).toEqual([]);
  expect(hidden(editor("开始\n\n~~~chart-data\nline\n~~~"))).toEqual([]);
  expect(hidden(state.update({ selection: { anchor: 0, head: source.length } }).state)).toEqual([]);
  expect(state.sliceDoc()).toBe(source);
});

test("chart composition and source-mode transitions keep the entire dataset", () => {
  const mode = new Compartment();
  const block = "\x60\x60\x60chart\nbar\n| 日期 | 读数 |\n|---|---|\n| 一月 | 2 |\n\x60\x60\x60";
  let state = EditorState.create({
    doc: block + "\n\n正文",
    selection: { anchor: block.indexOf("一月") },
    extensions: [markdown({ extensions: syntax }), mode.of(liveMarkdown)],
  });
  const from = state.selection.main.head;
  state = state.update({
    changes: { from, insert: "第" }, selection: { anchor: from + 1 }, userEvent: "input.type.compose",
  }).state;
  expect(hidden(state)).toEqual([]);
  const edited = block.replace("一月", "第一月");
  state = state.update({ selection: { anchor: state.doc.length } }).state;
  expect(hidden(state)).toEqual([edited]);
  state = state.update({ effects: mode.reconfigure([]) }).state;
  expect(state.field(liveMarkdown, false)).toBeUndefined();
  expect(state.sliceDoc()).toBe(edited + "\n\n正文");
  state = state.update({ effects: mode.reconfigure(liveMarkdown) }).state;
  expect(hidden(state)).toEqual([edited]);
});

test("mode switching keeps cursor, edits, and IME composition text intact", () => {
  const mode = new Compartment();
  let state = EditorState.create({
    doc: "# 第一页\n\n\\(x+1\\)\n\n- ==中文==、++标记++ 和 H~2~O",
    extensions: [markdown({ extensions: syntax }), mode.of(liveMarkdown)],
  });
  const replacements = ["\\(x+1\\)", "-", "==", "==", "++", "++", "~", "~"];
  expect(hidden(state)).toEqual(replacements);
  state = state.update({
    changes: { from: 0, insert: "中文" }, selection: { anchor: 2 }, userEvent: "input.type.compose",
  }).state;
  const edited = state.sliceDoc();
  state = state.update({ effects: mode.reconfigure([]) }).state;
  expect(state.field(liveMarkdown, false)).toBeUndefined();
  state = state.update({ effects: mode.reconfigure(liveMarkdown) }).state;
  expect(hidden(state)).toEqual(replacements);
  expect(state.sliceDoc()).toBe(edited);
  expect(state.selection.main.head).toBe(2);
});
