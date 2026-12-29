import { type EditorState, type Range, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { GFM, type MarkdownExtension } from "@lezer/markdown";
import { inlineMathAt } from "../../core/document/sections";
import { math } from "../../core/document/preview-html";
import { enhanceMathPreview } from "../../core/media/math-preview";
import { renderMarkdownHTML } from "../../core/document/markdown-parser";
import { renderChart } from "../../core/media/chart";
import { slideTheme } from "../../core/layout/slide-theme";
import { getRenderOptions } from "../../fonts/font-manager";
import { indexedDocument } from "../draft";
import { readRow, tableCursor, tableSyntax, visitCell } from "../tables/table-model";
import { embeddedImageSyntax } from "../images/embedded-images";
import { references, type ReferenceMark } from "../../core/document/document-references";
import { liveTable } from "../tables/live-table";

const inlineStyles = new Map([
  ["Marked", "cm-marked"], ["Inserted", "cm-inserted"],
  ["Superscript", "cm-super"], ["Subscript", "cm-sub"],
]);
const highlight = { resolve: "Marked", mark: "FormatMark" };
const underline = { resolve: "Inserted", mark: "FormatMark" };
// Keep tag delimiters distinct from Markdown, so == cannot close <mark>.
const tags = new Map([
  ["mark", { ...highlight }], ["u", { ...underline }],
  ["sup", { resolve: "Superscript", mark: "FormatMark" }],
  ["sub", { resolve: "Subscript", mark: "FormatMark" }],
]);

// Lezer only invokes inline parsers for Markdown text. Fenced and indented code
// and inline code therefore never pass through our math delimiter scanner.
export const syntax: MarkdownExtension = [GFM, tableSyntax, embeddedImageSyntax, {
  defineNodes: ["InlineFormula", "DisplayFormula", ...inlineStyles.keys(), "FormatMark", "ScriptEscape"],
  parseInline: [{
    name: "InlineScript",
    after: "Strikethrough",
    parse(cx, char, pos) {
      if ((char !== 94 && char !== 126) || cx.char(pos + 1) === char) return -1;
      const parts = [cx.elt("FormatMark", pos, pos + 1)];
      for (let i = pos + 1; i < cx.end; i++) {
        if (cx.char(i) === char) {
          parts.push(cx.elt("FormatMark", i, i + 1));
          const name = char === 94 ? "Superscript" : "Subscript";
          return cx.addElement(cx.elt(name, pos, i + 1, parts));
        }
        // An unfinished x^n must not consume a ^ inside adjacent math, code
        // or a link destination. Like markdown-it, allow escaped ASCII spaces.
        if (/[\s$<\[\x60]/u.test(cx.slice(i, i + 1))) return -1;
        if (cx.char(i) === 92) {
          const next = cx.slice(i + 1, i + 2);
          if (next === "(" || next === "[" || (next !== " " && /\s/u.test(next))) return -1;
          if (/[\x20-\x2F\x3A-\x40\x5B-\x60\x7B-\x7E]/.test(next)) parts.push(cx.elt("ScriptEscape", i, i + 1));
          i++;
        }
      }
      return -1;
    },
  }, {
    name: "InlineFormat",
    before: "HTMLTag",
    parse(cx, char, pos) {
      if (char === 60) {
        const tag = /^<(\/?)(mark|u|sup|sub)\s*>/i.exec(cx.slice(pos, pos + 12));
        if (!tag) return -1;
        return cx.addDelimiter(tags.get(tag[2].toLowerCase())!, pos, pos + tag[0].length, !tag[1], !!tag[1]);
      }
      if ((char !== 61 && char !== 43) || cx.char(pos + 1) !== char) return -1;
      const delimiter = char === 61 ? highlight : underline;
      let end = pos + 2;
      while (cx.char(end) === char) end++;
      // markdown-it-mark and -ins use the same whitespace and punctuation
      // rules as emphasis, allowing word-internal pairs like 中文==标记==测试.
      const before = cx.slice(Math.max(cx.offset, pos - 2), pos);
      const after = cx.slice(end, end + 2);
      const spaceLeft = !before || /\s$/u.test(before);
      const spaceRight = !after || /^\s/u.test(after);
      const punctLeft = /[\p{P}\p{S}]$/u.test(before);
      const punctRight = /^[\p{P}\p{S}]/u.test(after);
      const open = !spaceRight && (!punctRight || spaceLeft || punctLeft);
      let close = !spaceLeft && (!punctLeft || spaceRight || punctRight);
      if (!open && !close) return end;
      // Adjacent spans share a run, e.g. ==a====b==. Never pair an empty span.
      if (open && close && end - pos > 2) {
        if (cx.findOpeningDelimiter(delimiter) !== null) {
          cx.addDelimiter(delimiter, pos, pos + 2, false, true);
          pos += 2;
        }
        close = false;
      }
      if (open) pos += (end - pos) % 2;
      for (; pos + 1 < end; pos += 2) cx.addDelimiter(delimiter, pos, pos + 2, open, close);
      return end;
    },
  }, {
    name: "Formula",
    before: "Escape",
    parse(cx, char, pos) {
      if (char !== 36 && char !== 92) return -1;
      const at = pos - cx.offset;
      const pair = inlineMathAt(cx.text, at);
      if (pair) {
        const type = pair.display ? "DisplayFormula" : "InlineFormula";
        return cx.addElement(cx.elt(type, pos, pair.end + cx.offset));
      }
      // Display equations may span several lines inside one Markdown paragraph.
      const open = cx.text.slice(at, at + 2);
      if (open !== "$$" && open !== "\\[") return -1;
      const end = cx.text.indexOf(open === "$$" ? "$$" : "\\]", at + 2);
      if (end <= at + 2) return -1;
      return cx.addElement(cx.elt("DisplayFormula", pos, end + 2 + cx.offset));
    },
  }],
}];

class Formula extends WidgetType {
  constructor(readonly latex: string, readonly display: boolean) { super(); }

  eq(other: Formula) { return this.latex === other.latex && this.display === other.display; }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    span.className = this.display ? "cm-equation cm-display" : "cm-equation";
    span.innerHTML = math(this.latex, this.display);
    void enhanceMathPreview(span);
    span.onmousedown = event => {
      if (event.button || view.compositionStarted || view.state.readOnly) return;
      event.preventDefault();
      const start = view.posAtDOM(span);
      const anchor = start + (this.display || view.state.sliceDoc(start, start + 1) === "\\" ? 2 : 1);
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
    };
    return span;
  }
}

class ReferencePreview extends WidgetType {
  constructor(readonly mark: ReferenceMark) { super(); }
  eq(other: ReferencePreview) {
    const a = this.mark, b = other.mark;
    return a.raw === b.raw && a.role === b.role && a.text === b.text &&
      a.caption === b.caption && a.target === b.target && a.from === b.from;
  }
  toDOM(view: EditorView) {
    const { from, text, raw, target, caption, role, space } = this.mark;
    const root = document.createElement("span");
    root.className = role === "caption" ? "cm-caption" :
      role === "definition" ? "cm-definition" : "cm-reference";
    if (space === "footnote" && role === "reference") root.classList.add("cm-super");
    root.textContent = text;
    if (caption !== undefined) {
      try {
        const body = document.createElement("span");
        body.innerHTML = renderMarkdownHTML(caption);
        root.append("　", body);
        void enhanceMathPreview(body);
      } catch {
        root.textContent = raw;
      }
    }
    root.title = target === undefined ? "单击编辑源码" : "单击编辑源码，Ctrl + 单击跳转到定义";
    root.tabIndex = 0;
    root.setAttribute("role", "button");
    const edit = (event: MouseEvent | KeyboardEvent) => {
      event.preventDefault();
      if (view.state.readOnly || view.compositionStarted) return;
      const anchor = (event.ctrlKey || event.metaKey) && target !== undefined ? target : from;
      view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: "nearest" }) });
      view.focus();
    };
    root.onmousedown = e => { if (!e.button) e.preventDefault(); };
    root.onclick = edit;
    root.onkeydown = e => { if (e.key === "Enter" || e.key === " ") edit(e); };
    return root;
  }
}

class TablePreview extends WidgetType {
  constructor(readonly source: string) { super(); }
  eq(other: TablePreview) { return this.source === other.source; }
  toDOM(view: EditorView) {
    const root = document.createElement("span");
    root.className = "cm-table-preview";
    try {
      root.innerHTML = renderMarkdownHTML(this.source);
      if (!root.querySelector("table")) root.textContent = this.source;
      void enhanceMathPreview(root);
    } catch {
      root.textContent = this.source;
    }
    root.onmousedown = event => {
      if (event.button !== 0 || view.compositionStarted || view.state.readOnly) return;
      const element = event.target as Element;
      const row = element.closest("tr")?.rowIndex ?? 0;
      const col = element.closest<HTMLTableCellElement>("th, td")?.cellIndex ?? 0;
      const first = view.state.doc.lineAt(view.posAtDOM(root)).number;
      // GFM line two contains the alignment markers, not a data row.
      const line = view.state.doc.line(first + (row ? row + 1 : 0));
      const cells = readRow(line.text, line.from);
      event.preventDefault();
      view.dispatch(cells ? visitCell(cells, col) : { selection: { anchor: line.from }, scrollIntoView: true });
      view.focus();
    };
    return root;
  }
}

// Each mounted chart follows the slide palette without reconfiguring the
// editor, replacing the document, or disturbing an active IME composition.
const chartListeners = new WeakMap<HTMLElement, () => void>();

class ChartPreview extends WidgetType {
  constructor(readonly source: string) { super(); }
  eq(other: ChartPreview) { return other.source === this.source; }
  toDOM(view: EditorView) {
    const root = document.createElement("span");
    root.className = "cm-chart-preview";
    root.style.cssText = "display:inline-block;vertical-align:middle;width:100%;cursor:text";
    root.setAttribute("role", "button");
    root.setAttribute("aria-label", "编辑图表源码");
    root.tabIndex = 0;
    const body = this.source.slice(this.source.indexOf("\n") + 1, this.source.lastIndexOf("\n"));
    const paint = () => {
      try {
        const options = getRenderOptions();
        const chart = renderChart(body, options);
        const image = document.createElement("img");
        image.dataset.chart = "";
        image.alt = body;
        image.draggable = false;
        image.style.cssText = "display:block;width:100%;height:auto;margin:auto";
        image.style.maxWidth = chart.widthPt + "pt";
        image.style.aspectRatio = chart.widthPt + " / " + chart.heightPt;
        image.style.backgroundColor = slideTheme(options).paper;
        image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(chart.data);
        root.title = "单击编辑图表源码";
        root.replaceChildren(image);
      } catch (error) {
        // Partially entered and invalid data must remain readable and editable.
        root.title = error instanceof Error ? error.message : "请检查图表数据";
        const code = document.createElement("code");
        code.className = "cm-code-block";
        code.style.whiteSpace = "pre-wrap";
        code.textContent = this.source;
        root.replaceChildren(code);
      }
    };
    paint();
    window.addEventListener("slides-md:style", paint);
    chartListeners.set(root, paint);
    function edit(event: Event) {
      event.preventDefault();
      if (view.compositionStarted || view.state.readOnly) return;
      const first = view.state.doc.lineAt(view.posAtDOM(root)).number;
      view.dispatch({ selection: { anchor: view.state.doc.line(first + 1).from }, scrollIntoView: true });
      view.focus();
    }
    root.onmousedown = event => { if (event.button === 0) event.preventDefault(); };
    root.onclick = edit;
    root.onkeydown = event => { if (event.key === "Enter" || event.key === " ") edit(event); };
    return root;
  }
  destroy(root: HTMLElement) {
    const paint = chartListeners.get(root);
    if (paint) window.removeEventListener("slides-md:style", paint);
    chartListeners.delete(root);
  }
}

class TaskMarker extends WidgetType {
  constructor(readonly source: string) { super(); }
  eq(other: TaskMarker) { return this.source === other.source; }
  toDOM(view: EditorView) {
    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = this.source !== "[ ]";
    check.setAttribute("aria-label", "标记任务完成");
    check.onchange = () => {
      const from = view.posAtDOM(check);
      if (view.state.readOnly || view.state.sliceDoc(from, from + 3) !== this.source) return;
      view.dispatch({ changes: { from: from + 1, to: from + 2, insert: check.checked ? "x" : " " } });
    };
    return check;
  }
}

class Bullet extends WidgetType {
  ignoreEvent() { return false; }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-bullet";
    span.textContent = "•";
    return span;
  }
}

const bullet = Decoration.replace({ widget: new Bullet() });

class PageBreak extends WidgetType {
  constructor(readonly page: number) { super(); }
  eq(other: PageBreak) { return this.page === other.page; }
  ignoreEvent() { return false; }
  toDOM() {
    const rule = document.createElement("span");
    rule.className = "cm-page-break";
    rule.textContent = "第 " + this.page + " 页";
    return rule;
  }
}

function selectionLines(state: EditorState) {
  const range = state.selection.main;
  return { from: state.doc.lineAt(range.from).from, to: state.doc.lineAt(range.to).to };
}

function decorate(state: EditorState): DecorationSet {
  const cursor = tableCursor(state);
  const lines = selectionLines(state);
  const visible = cursor && cursor.row !== 1 ? cursor.rows[cursor.row].cells[cursor.col] : state.selection.main;
  const marks: Range<Decoration>[] = [];
  const hide = Decoration.replace({});
  const { pages } = indexedDocument(state.doc);
  const refs = references(pages);
  const foldedTables: { from: number; to: number }[] = [];
  for (let i = 1; i < pages.length; i++) {
    const from = pages[i - 1].endOffset;
    if (from === pages[i].startOffset || (from >= lines.from && from <= lines.to)) continue;
    const line = state.doc.lineAt(from);
    if (line.text.trim() === "---") {
      marks.push(Decoration.replace({ widget: new PageBreak(i + 1) }).range(from, line.to));
    }
  }
  syntaxTree(state).iterate({
    enter({ name, node, from, to }) {
      if (name === "Image") return false;
      if (name === "FencedCode" || name === "CodeBlock") {
        if (name === "FencedCode" && node.parent?.name === "Document" &&
            (to < lines.from || from > lines.to)) {
          const info = node.getChild("CodeInfo");
          if (info && state.sliceDoc(info.from, info.to).trim().toLowerCase() === "chart" &&
              node.getChildren("CodeMark").length === 2 && node.getChild("CodeText")) {
            const widget = new ChartPreview(state.sliceDoc(from, to));
            marks.push(Decoration.replace({ widget }).range(from, to));
            return false;
          }
        }
        if (from < to) marks.push(Decoration.mark({ class: "cm-code-block" }).range(from, to));
        return false;
      }
      if (name === "HTMLBlock") return false;
      // Editing one token should not expose every other formula and link on
      // the line. A range selection still reveals all its underlying source.
      if (from >= visible.from && to <= visible.to) return false;
      if ((name === "ListMark" || name === "TaskMarker") && from >= lines.from && from <= lines.to) return false;
      if (from <= visible.to && to >= visible.from && !name.startsWith("ATXHeading")) {
        if ((name === "Table" && !cursor) || name === "Link" || name === "StrongEmphasis" ||
            name === "Emphasis" || name === "Strikethrough" || name === "InlineCode" || inlineStyles.has(name)) return false;
        return;
      }
      if (from === to) return;
      const style = inlineStyles.get(name);
      if (style) {
        const start = node.firstChild!.to, end = node.lastChild!.from;
        if (start >= end) return false;
        marks.push(hide.range(from, start), Decoration.mark({ class: style }).range(start, end), hide.range(end, to));
      } else if (name === "ScriptEscape") {
        marks.push(hide.range(from, to));
      } else if (name === "ListMark" && node.parent?.parent?.name === "BulletList") {
        const task = node.nextSibling;
        if (task?.name === "Task" && task.from <= state.doc.lineAt(from).to) {
          marks.push(hide.range(from, task.from));
        } else {
          marks.push(bullet.range(from, to));
        }
      } else if (name === "Table" && node.parent?.name === "Document") {
        foldedTables.push({ from, to });
        const widget = new TablePreview(refs.table(state.sliceDoc(from, to)));
        marks.push(Decoration.replace({ widget }).range(from, to));
        return false;
      } else if (name === "TaskMarker") {
        const widget = new TaskMarker(state.sliceDoc(from, to));
        marks.push(Decoration.replace({ widget }).range(from, to));
      } else if (name === "InlineFormula" || name === "DisplayFormula") {
        const display = name === "DisplayFormula";
        const delimiter = display || state.sliceDoc(from, from + 1) === "\\" ? 2 : 1;
        const widget = new Formula(refs.equation(state.sliceDoc(from + delimiter, to - delimiter)), display);
        marks.push(Decoration.replace({ widget }).range(from, to));
      } else if (name.startsWith("ATXHeading")) {
        const level = name.slice(-1);
        marks.push(Decoration.mark({ class: "cm-title cm-title-" + level }).range(from, to));
      } else if (name === "HeaderMark" && node.parent?.name.startsWith("ATXHeading")) {
        const space = state.sliceDoc(to, to + 1) === " " ? 1 : 0;
        marks.push(hide.range(from, to + space));
      } else if (name === "EmphasisMark" || name === "StrikethroughMark" ||
                 (name === "CodeMark" && node.parent?.name === "InlineCode")) {
        marks.push(hide.range(from, to));
      } else if (name === "InlineCode") {
        marks.push(Decoration.mark({ class: "cm-inline-code" }).range(from, to));
      } else if ((name === "LinkMark" || name === "URL") && node.parent?.name === "Link" &&
                 node.parent.getChild("URL")) {
        marks.push(hide.range(from, to));
      }
    },
  });
  let captionEnd = -1;
  let table = 0;
  for (const mark of refs.marks) {
    const { from, to } = mark;
    if (mark.inMath || !mark.reliable || from < captionEnd) continue;
    if (mark.role === "caption") {
      captionEnd = to;
      if (from <= lines.to && to >= lines.from) continue;
    }
    while (table < foldedTables.length && foldedTables[table].to <= from) table++;
    if (foldedTables[table]?.from <= from || (from <= visible.to && to >= visible.from)) continue;
    if (mark.text) {
      marks.push(Decoration.replace({ widget: new ReferencePreview(mark) }).range(from, to));
    } else if (mark.missing.length || mark.duplicate.length) {
      const title = mark.duplicate.length ? "定义重复，请检查标签" : "找不到引用的定义";
      marks.push(Decoration.mark({ class: "cm-reference-error", attributes: { title } }).range(from, to));
    }
  }
  return Decoration.set(marks, true);
}

// Multiline replacements belong in a direct state field. Widgets render lazily
// in the viewport. Moving within a plain text line reuses the decoration set.
export const liveMarkdown = StateField.define<DecorationSet>({
  create: decorate,
  update(current, transaction) {
    const before = transaction.startState;
    const after = transaction.state;
    if (!transaction.docChanged && syntaxTree(before) === syntaxTree(after)) {
      if (!transaction.selection) return current;
      const a = selectionLines(before), b = selectionLines(after);
      if (a.from === a.to && b.from === a.from && b.to === a.to) return current;
      if (a.from === b.from && a.to === b.to && before.selection.main.empty && after.selection.main.empty &&
          !/[|#*\x60_=+^~<$\\[@]/.test(after.doc.lineAt(a.from).text)) return current;
    }
    return decorate(after);
  },
  provide: field => [EditorView.decorations.from(field), liveTable],
});
