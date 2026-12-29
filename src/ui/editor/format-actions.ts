import { isolateHistory } from "@codemirror/commands";
import { StateEffect, StateField, type EditorState, type TransactionSpec } from "@codemirror/state";
import { showPanel } from "@codemirror/view";
import { ensureSyntaxTree } from "@codemirror/language";
import { activeSection, parseSlideSections } from "../../core/document/sections";
import { indexedDocument } from "../draft";

const wrappers = {
  bold: "**", italic: "*", underline: "++", strike: "~~", mark: "==", formula: "$", code: "\x60",
};
export type FormatAction = keyof typeof wrappers | "math" | "table" | "quote" | "task" | "fence" | "footnote";
const atomic = { scrollIntoView: true, annotations: isolateHistory.of("full"), userEvent: "input.format" };

const notify = StateEffect.define<string>();
function prevent(message: string): TransactionSpec { return { effects: notify.of(message) }; }
const pageBoundary = "此操作会影响分页。请只选择一页内的内容，保留分页符。";
export const formatNotices = StateField.define<string>({
  create: () => "",
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(notify)) return effect.value;
    return tr.docChanged || tr.selection ? "" : value;
  },
  provide: field => showPanel.from(field, message => !message ? null : () => {
    const dom = document.createElement("div");
    dom.className = "cm-format-notice";
    dom.setAttribute("role", "status");
    dom.textContent = message;
    return { dom };
  }),
});

// The section scanner knows about YAML, literal --- in code and math, and
// Beamer's implicit frame boundaries. Formatting must not change their meaning.
function crossesPage(state: EditorState) {
  const { from, to } = state.selection.main;
  const { pages } = indexedDocument(state.doc);
  const page = activeSection(pages, from);
  return to > page.endOffset || (page.index < pages.length - 1 && from === page.endOffset);
}

export function pageSelectionWarning(state: EditorState) {
  return crossesPage(state) ? prevent(pageBoundary) : undefined;
}

function protect(state: EditorState, spec: TransactionSpec): TransactionSpec {
  if (!spec.changes) return spec;
  const { pages } = indexedDocument(state.doc);
  const changes = state.changes(spec.changes);
  const after = parseSlideSections(changes.apply(state.doc).toString());
  if (after.length !== pages.length || pages.some((page, i) => i > 0 &&
      changes.mapPos(page.startOffset, -1) !== after[i].startOffset)) return prevent(pageBoundary);
  return spec;
}

function replace(from: number, to: number, insert: string, anchor: number, head = anchor): TransactionSpec {
  return { ...atomic, changes: { from, to, insert }, selection: { anchor: from + anchor, head: from + head } };
}

function encloses(text: string, marker: string) {
  if (text.length < 2 * marker.length || !text.startsWith(marker) || !text.endsWith(marker)) return false;
  // Toggling italic inside bold must produce ***text*** rather than *text*.
  return marker !== "*" || (!text.startsWith("**") || text.startsWith("***")) &&
    (!text.endsWith("**") || text.endsWith("***"));
}

export function wrapSelection(state: EditorState, marker: string): TransactionSpec {
  if (crossesPage(state)) return prevent(pageBoundary);
  return protect(state, wrap(state, marker));
}

function wrap(state: EditorState, marker: string): TransactionSpec {
  const { from, to } = state.selection.main;
  const text = state.sliceDoc(from, to);
  let before = from, after = to, value = text;
  // A selection may start and end in separate styled runs. Remove only
  // actual matching delimiters, never the first and last markers of two runs.
  const kind = ({ "**": "StrongEmphasis", "*": "Emphasis", "++": "Inserted",
    "==": "Marked", "~~": "Strikethrough", "$": "InlineFormula" } as Record<string, string>)[marker];
  if (kind && text.includes(marker)) {
    const tree = ensureSyntaxTree(state, to, 30);
    const pairs: { from: number; to: number }[] = [];
    let partial = false;
    tree?.iterate({ from, to, enter(node) {
      if (node.name !== kind || node.from >= to || node.to <= from) return;
      if (node.from < from || node.to > to) {
        if (node.from >= from || node.to <= to) partial = true;
        return;
      }
      const raw = state.sliceDoc(node.from, node.to);
      if (encloses(raw, marker)) {
        pairs.push({ from: node.from, to: node.to });
        return false;
      }
    } });
    if (!tree || partial) return prevent("选区只包含部分格式标记。请选择完整的文字或标记。");
    if (pairs.length) {
      let offset = from;
      value = "";
      for (const span of pairs) {
        value += state.sliceDoc(offset, span.from) + state.sliceDoc(span.from + marker.length, span.to - marker.length);
        offset = span.to;
      }
      value += state.sliceDoc(offset, to);
      return replace(from, to, value, 0, value.length);
    }
  }
  if (marker === "\x60" && text.includes("\x60") && !encloses(text, marker)) {
    let width = 1;
    for (const run of text.matchAll(/\x60+/g)) width = Math.max(width, run[0].length + 1);
    marker = marker.repeat(width);
  }
  const n = marker.length;
  if (encloses(text, marker)) {
    value = text.slice(n, -n);
  } else {
    const around = state.sliceDoc(Math.max(0, from - n), from) + text + state.sliceDoc(to, to + n);
    if (from >= n && to + n <= state.doc.length && encloses(around, marker) &&
        !(marker === "*" && state.sliceDoc(Math.max(0, from - 2), from) === "**" &&
          state.sliceDoc(Math.max(0, from - 3), from) !== "***") &&
        !(marker === "$" && state.sliceDoc(Math.max(0, from - 2), from) === "$$")) {
      before -= n;
      after += n;
    } else {
      return replace(from, to, marker + text + marker, n, n + text.length);
    }
  }
  return replace(before, after, value, 0, value.length);
}

function prefixLines(state: EditorState, task: boolean): TransactionSpec {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from), last = state.doc.lineAt(Math.max(from, to - 1));
  const lines = state.sliceDoc(first.from, last.to).split("\n");
  const pattern = task ? /^[-*+] \[[ xX]\] / : /^> ?/;
  const remove = lines.every(line => pattern.test(line));
  const marker = task ? "- [ ] " : "> ";
  const insert = lines.map(line => remove ? line.replace(pattern, "") : marker + line).join("\n");
  const start = first.number === last.number && from === to ? insert.length : 0;
  return replace(first.from, last.to, insert, start, insert.length);
}

function footnote(state: EditorState): TransactionSpec {
  const { head, to } = state.selection.main;
  const { pages, source } = indexedDocument(state.doc);
  const page = activeSection(pages, head);
  const point = Math.min(to, page.endOffset);
  const used = new Set(Array.from(source.matchAll(/\[\^(\d+)\]/g), match => Number(match[1])));
  let id = 1;
  while (used.has(id)) id++;
  const ref = "[^" + id + "]";
  const placeholder = "注释内容";
  const definition = "\n\n" + ref + ": " + placeholder;
  const end = page.endOffset + ref.length + definition.length;
  const suffix = page.endOffset < state.doc.length ? "\n\n" : "";
  return {
    ...atomic,
    changes: [{ from: point, insert: ref }, { from: page.endOffset, insert: definition + suffix }],
    selection: { anchor: end - placeholder.length, head: end },
  };
}

export function formatSelection(state: EditorState, action: FormatAction): TransactionSpec {
  if (crossesPage(state)) return prevent(pageBoundary);
  return protect(state, format(state, action));
}

function format(state: EditorState, action: FormatAction): TransactionSpec {
  if (action === "quote" || action === "task") return prefixLines(state, action === "task");
  if (action === "footnote") return footnote(state);
  if (action in wrappers) return wrap(state, wrappers[action as keyof typeof wrappers]);
  const { from, to } = state.selection.main;
  let body = state.sliceDoc(from, to);
  let open: string, close: string;
  if (action === "table") {
    if (!body) body = "项目";
    else body = body.replace(/\|/g, "\\|").replace(/\n/g, "<br>");
    open = "| 项目 | 数值 |\n| --- | --- |\n| ";
    close = " |  |";
  } else if (action === "math") {
    open = "$$\n";
    close = "\n$$";
    body ||= "E = mc^2";
  } else {
    let size = 3;
    for (const fence of body.matchAll(/^\s*(\x60+)/gm)) size = Math.max(size, fence[1].length + 1);
    const marker = "\x60".repeat(size);
    open = marker + "\n";
    close = "\n" + marker;
    body ||= "代码";
  }
  if (from !== state.doc.lineAt(from).from) open = "\n\n" + open;
  if (to !== state.doc.lineAt(to).to || to === state.doc.length) close += "\n\n";
  return replace(from, to, open + body + close, open.length, open.length + body.length);
}

export function linkSelection(state: EditorState, name: string, address: string): TransactionSpec | undefined {
  if (crossesPage(state)) return prevent(pageBoundary);
  const href = address.trim();
  if (!/^(?:https?:\/\/|mailto:)[^\s<>]+$/i.test(href)) return;
  let url: URL;
  try { url = new URL(href); } catch { return; }
  if (url.username || url.password) return;
  const { from, to } = state.selection.main;
  const label = (name.trim() || href).replace(/[\\[\]]/g, "\\$&").replace(/\r?\n/g, " ");
  const target = url.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
  const insert = "[" + label + "](" + target + ")";
  return protect(state, replace(from, to, insert, insert.length));
}
