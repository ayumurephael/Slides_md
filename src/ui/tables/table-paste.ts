import { syntaxTree } from "@codemirror/language";
import { isolateHistory } from "@codemirror/commands";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import { pasteCells, tableCursor } from "./table-model";
import { displayMathAt } from "../../core/document/sections";

// Treat spreadsheet values as text, never as HTML or image links. Prevent
// tabs and line breaks in quoted cells from becoming new Markdown boundaries.
function escapeCell(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/!(?=\[)/g, "&#33;")
    .replace(/\|/g, "\\|").replace(/\n/g, "<br>").replace(/\t/g, "&#9;");
}

/** Excel uses double quotes for multiline fields and doubled quotes inside them.
 * Reject ambiguous plain text and malformed rectangles without consuming paste.
 */
export function parseTSV(input: string, explicit = false): string[][] | undefined {
  if (!input || input.length > 1_000_000 || (!explicit && !input.includes("\t"))) return;
  const text = input.replace(/\r\n?/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let count = 0, i = 0;
  while (i <= text.length) {
    if (++count > 20_000) return;
    let value = "";
    if (text[i] === '"') {
      i++;
      for (;;) {
        const end = text.indexOf('"', i);
        if (end < 0) return;
        value += text.slice(i, end);
        i = end + 1;
        if (text[i] !== '"') break;
        value += '"';
        i++;
      }
      if (i < text.length && !/[\t\n]/.test(text[i])) return;
    } else {
      const from = i;
      while (i < text.length && text[i] !== "\t" && text[i] !== "\n") i++;
      value = text.slice(from, i);
    }
    row.push(escapeCell(value));
    if (text[i++] === "\t") continue;
    if (rows.length && row.length !== rows[0].length) return;
    rows.push(row);
    row = [];
    if (i >= text.length) break;
  }
  if (!explicit && (rows.length < 2 || rows[0].length < 2 || rows.every(cells => !cells[0].trim()))) return;
  if (rows.length === 1 && rows[0].length < 2) return;
  return rows;
}

export function pasteTable(state: EditorState, input: string, spreadsheet = false): TransactionSpec | undefined {
  if (state.readOnly || state.selection.ranges.length !== 1 || (!spreadsheet && !input.includes("\t"))) return;
  const current = tableCursor(state);
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  // Only create new tables on an empty, top-level line. All inline, code,
  // multi-selection and non-tabular pastes keep CodeMirror's normal behavior.
  if (!current) {
    if (line.length || from !== to) return;
    const tree = syntaxTree(state);
    if (tree.length < to || tree.resolve(from).name !== "Document") return;
    // A blank line splits Markdown paragraphs even within a LaTeX equation.
    const at = (n: number) => state.doc.line(n).text.trim();
    for (let i = line.number - 1; i >= 1 && from - state.doc.line(i).from <= 33_000; i--) {
      const block = displayMathAt(i, state.doc.lines + 1, at);
      if (block && block.last >= line.number) return;
    }
  }
  const values = parseTSV(input, spreadsheet || !!current);
  if (!values) return;
  if (current) return pasteCells(current, values);
  const lines = values.map(cells => "| " + cells.join(" | ") + " |");
  lines.splice(1, 0, "| --- ".repeat(values[0].length) + "|");
  const before = line.number > 1 && state.doc.line(line.number - 1).length ? "\n" : "";
  const after = line.number < state.doc.lines && state.doc.line(line.number + 1).length ? "\n" : "";
  const table = before + lines.join("\n");
  return {
    changes: { from, to, insert: table + after }, selection: { anchor: from + table.length - 2 },
    scrollIntoView: true, annotations: isolateHistory.of("full"), userEvent: "input.paste",
  };
}
