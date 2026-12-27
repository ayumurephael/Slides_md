import { type EditorState, Prec, type Range, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { completionStatus } from "@codemirror/autocomplete";
import { editTable, selectCell, tableCursor, visitCell } from "./table-model";

// Retain the native CodeMirror cursor, undo stack, keyboard shortcuts and IME.
// A cell is an outer mark over its original padded value. Nested syntax styles
// and math widgets cannot split that grid item into separate columns.
function cells(state: EditorState): DecorationSet {
  const table = tableCursor(state);
  if (!table || table.row === 1) return Decoration.none;
  const marks: Range<Decoration>[] = [];
  const gap = Decoration.mark({ class: "cm-grid-separator" });
  const first = state.doc.lineAt(table.from).number;
  const columns = "grid-template-columns:repeat(" + table.width + ",minmax(0,1fr))";
  for (const [r, row] of table.rows.entries()) {
    const line = state.doc.line(first + r);
    if (r === 1) {
      marks.push(Decoration.line({ class: "cm-grid-alignment" }).range(line.from));
      continue;
    }
    marks.push(Decoration.line({
      class: "cm-grid-row" + (!r ? " cm-grid-heading" : "") + (r === table.rows.length - 1 ? " cm-grid-bottom" : ""),
      attributes: { style: columns, "data-row": String(r) },
    }).range(line.from));
    let edge = line.from;
    for (const [c, cell] of row.cells.entries()) {
      const from = cell.end - cell.raw.length;
      if (from > edge) marks.push(gap.range(edge, from));
      const align = table.rows[1].cells[c].raw.trim();
      const justify = !align.endsWith(":") ? "left" : align.startsWith(":") ? "center" : "right";
      const active = r === table.row && c === table.col;
      // In compact syntax |a||b| the empty cell has no text. Use its own
      // trailing pipe as the invisible placeholder, without editing the file.
      const empty = from === cell.end;
      const end = cell.end + (empty ? 1 : 0);
      if (end > line.to) return Decoration.none;
      marks.push(Decoration.mark({
        class: "cm-grid-cell" + (active ? " cm-grid-active" : "") + (empty ? " cm-grid-empty" : ""),
        attributes: { "data-column": String(c), style: "text-align:" + justify },
      }).range(from, end));
      edge = end;
    }
    if (line.to > edge) marks.push(gap.range(edge, line.to));
  }
  return Decoration.set(marks, true);
}

const grid = StateField.define<DecorationSet>({
  create: cells,
  update(current, tr) {
    return tr.docChanged || tr.selection || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? cells(tr.state) : current;
  },
  provide: field => EditorView.outerDecorations.from(field),
});

function cellKey(view: EditorView, key: "Backspace" | "Delete" | "Enter") {
  const { state } = view;
  if (view.compositionStarted || state.readOnly || !state.field(grid).size) return false;
  if (key === "Enter" && completionStatus(state) === "active") return false;
  const table = tableCursor(state);
  if (!table || table.row === 1) return false;
  const { row, col, rows } = table;
  const current = rows[row].cells[col];
  const { empty, head } = state.selection.main;
  // The pipes are invisible in live mode. Deleting across either edge would
  // merge measurements. Structural deletion stays available in the toolbar.
  if (key === "Backspace") return empty && head <= current.end - current.raw.length;
  if (key === "Delete") return empty && head >= current.end;
  const next = rows[row === 0 ? 2 : row + 1];
  if (next) view.dispatch(visitCell(next, col));
  else view.dispatch(editTable(table, "row-after")!);
  return true;
}

export const liveTable = [
  grid,
  // Resolve cell boundaries before Markdown's list-continuation keymap.
  Prec.highest(keymap.of((["Backspace", "Delete", "Enter"] as const).map(key => ({
    key, run: view => cellKey(view, key),
  })))),
  EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button || event.shiftKey || view.compositionStarted || view.state.readOnly) return false;
      const cell = (event.target as Element).closest<HTMLElement>(".cm-grid-cell");
      const row = cell?.closest<HTMLElement>(".cm-grid-row");
      if (!cell || !row || cell.classList.contains("cm-grid-active")) return false;
      const table = tableCursor(view.state);
      const next = table?.rows[Number(row.dataset.row)];
      if (!next) return false;
      event.preventDefault();
      view.dispatch({ selection: selectCell(next, Number(cell.dataset.column)), scrollIntoView: true });
      view.focus();
      return true;
    },
  }),
];
