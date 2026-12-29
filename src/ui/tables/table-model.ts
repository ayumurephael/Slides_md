import { syntaxTree } from "@codemirror/language";
import { isolateHistory } from "@codemirror/commands";
import type { EditorState, Text, TransactionSpec } from "@codemirror/state";
import type { Element as MarkdownElement, MarkdownExtension } from "@lezer/markdown";
import { tablePipes } from "../../core/document/table-pipes";
import { chartData } from "../../core/media/chart";

interface Cell {
  raw: string;          // Include padding so unrelated cells round-trip.
  from: number;
  to: number;
  end: number;          // Source position at the right delimiter.
}
interface Row {
  source: string;
  offset: number;
  cells: Cell[];
}
interface Table {
  from: number;
  to: number;
  rows: Row[];          // Source order: header, alignment markers, data.
  width: number;
}

export interface TableCursor extends Table {
  row: number;
  col: number;
}
export type TableAction = "row-before" | "row-after" | "row-delete" |
  "column-before" | "column-after" | "column-delete" | "left" | "center" | "right";

export function readRow(source: string, offset = 0): Row | undefined {
  const pipes = tablePipes(source);
  if (!pipes.length) return;
  const cells: Cell[] = [];
  let start = source.slice(0, pipes[0]).trim() ? 0 : pipes.shift()! + 1;
  if (!pipes.length || source.slice(pipes[pipes.length - 1] + 1).trim()) pipes.push(source.length);
  for (const end of pipes) {
    const raw = source.slice(start, end);
    const value = raw.trim();
    const padding = value ? raw.indexOf(value) : Math.floor(raw.length / 2);
    const from = offset + start + padding;
    cells.push({ raw, from, to: from + value.length, end: offset + end });
    start = end + 1;
  }
  return { source, offset, cells };
}

function validHeader(text: string, next: string) {
  if (!text.includes("|") || !/^[ \t|:-]+$/.test(next) || next.trim() === "---") return false;
  const rules = readRow(next);
  return !!rules && rules.cells.every(c => /^:?-+:?$/.test(c.raw.trim())) &&
    readRow(text)?.cells.length === rules.cells.length;
}

// GFM's built-in block matcher counts pipes even inside formulas. Match only
// top-level tables here and reuse the core parser's source offsets. Fences,
// lists and quotes retain their own Markdown parsing and editing behavior.
export const tableSyntax: MarkdownExtension = {
  parseBlock: [{
    name: "SlideTable",
    parse(cx, line) {
      if (cx.parentType().name !== "Document" || !line.text.includes("|") ||
          !validHeader(line.text, cx.peekLine())) return false;
      const from = cx.lineStart;
      const rows: MarkdownElement[] = [];
      do {
        if (rows.length >= 2 && (line.indent >= 4 || /^(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s|~{3,}|\x60{3,})/.test(line.text.trimStart()))) break;
        const row = readRow(line.text, cx.lineStart);
        if (!row) break;
        const kind = rows.length === 0 ? "TableHeader" : rows.length === 1 ? "TableDelimiter" : "TableRow";
        const cells = rows.length === 1 ? [] : row.cells.map(cell => cx.elt("TableCell", cell.from, cell.to,
          cx.parser.parseInline(cell.raw.trim(), cell.from)));
        rows.push(cx.elt(kind, cx.lineStart, cx.lineStart + line.text.length, cells));
      } while (cx.nextLine());
      cx.addElement(cx.elt("Table", from, cx.prevLineEnd(), rows));
      return true;
    },
  }],
};

function tableAt(doc: Text, from: number, to: number): Table | undefined {
  const first = doc.lineAt(from), last = doc.lineAt(to);
  const rows: Row[] = [];
  for (let i = first.number; i <= last.number; i++) {
    const line = doc.line(i);
    const row = readRow(line.text, line.from);
    // GFM discards excess cells. Do not make this lossy behavior permanent.
    if (!row || (i > first.number && row.cells.length > rows[0].cells.length)) return;
    rows.push(row);
  }
  if (rows.length < 2 || !validHeader(first.text, rows[1].source)) return;
  return { from: first.from, to: last.to, width: rows[0].cells.length, rows };
}

export function tableCursor(state: EditorState): TableCursor | undefined {
  const { main, ranges } = state.selection;
  const line = state.doc.lineAt(main.head);
  if (ranges.length !== 1 || main.from < line.from || main.to > line.to || !line.text.includes("|")) return;
  const block = syntaxTree(state).topNode.childAfter(line.from);
  if (block?.name !== "Table" || block.from > line.to || block.to < line.from) return;
  const table = tableAt(state.doc, block.from, block.to);
  if (!table) return;
  const row = line.number - state.doc.lineAt(table.from).number;
  const cells = table.rows[row].cells;
  const columnAt = (offset: number) => {
    const col = cells.findIndex(cell => offset <= cell.end);
    return col === -1 ? cells.length - 1 : col;
  };
  const col = columnAt(main.head);
  if (columnAt(main.anchor) !== col) return;
  return { ...table, row, col };
}

export function selectCell(row: Row, col: number) {
  const cell = row.cells[Math.min(col, row.cells.length - 1)];
  return { anchor: cell.from, head: cell.to };
}

function change({ from, to, rows }: Table, lines: string[], row: number, col: number): TransactionSpec {
  const offset = lines.slice(0, row).reduce((n, line) => n + line.length + 1, from);
  const target = readRow(lines[row], offset)!;
  // Preserve selection mappings for unaffected cells during undo and redo.
  const before = rows.map(r => r.source).join("\n"), after = lines.join("\n");
  let start = 0, tail = 0;
  const common = Math.min(before.length, after.length);
  while (start < common && before[start] === after[start]) start++;
  while (tail < common - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return {
    changes: { from: from + start, to: to - tail, insert: after.slice(start, after.length - tail) },
    selection: selectCell(target, col),
    annotations: isolateHistory.of("full"), scrollIntoView: true, userEvent: "input.table",
  };
}

const blank = (width: number) => "|  ".repeat(width) + "|";
function rowSource(cells: string[], original = "") {
  const indent = /^ {0,3}(?=\|)/.exec(original)?.[0] ?? "";
  return indent + "|" + cells.join("|") + "|";
}

/** GFM pads short rows visually. Selecting a synthetic trailing cell must
 * never select and overwrite the previous measurement. */
export function visitCell(row: Row, column: number): TransactionSpec {
  if (column < row.cells.length) return { selection: selectCell(row, column), scrollIntoView: true };
  const raw = row.cells.map(c => c.raw);
  while (raw.length <= column) raw.push("  ");
  const insert = rowSource(raw, row.source);
  return {
    changes: { from: row.offset, to: row.offset + row.source.length, insert },
    selection: selectCell(readRow(insert, row.offset)!, column), scrollIntoView: true,
    annotations: isolateHistory.of("full"), userEvent: "input.table",
  };
}

export function moveCell(cursor: TableCursor, backwards: boolean): TransactionSpec | undefined {
  const { rows, row, col } = cursor;
  let next = row;
  let column = col;
  if (row === 1) next = backwards ? 0 : 2;
  else if (backwards && col === 0) {
    if (row === 0) return;
    next = row === 2 ? 0 : row - 1;
    column = rows[next].cells.length - 1;
  } else if (!backwards && col === cursor.width - 1) {
    next = row === 0 ? 2 : row + 1;
    column = 0;
  } else column += backwards ? -1 : 1;
  if (next >= rows.length) return editTable({ ...cursor, col: column }, "row-after");
  return visitCell(rows[next], column);
}

export function canEdit({ rows, width, row }: TableCursor, action: TableAction) {
  if (action === "row-delete") return row !== 1 && rows.length > 2;
  if (action === "column-delete") return width > 1;
  return true;
}

export function editTable(cursor: TableCursor, action: TableAction): TransactionSpec | undefined {
  if (!canEdit(cursor, action)) return;
  const { rows, width } = cursor;
  let { row, col } = cursor;
  const lines = rows.map(r => r.source);
  switch (action) {
    case "row-after":
    case "row-before": {
      row = row === 1 || (row === 0 && action === "row-after") ? 2 :
        row + (action === "row-after" ? 1 : 0);
      if (!row) lines.splice(2, 0, lines[0]);
      else lines.splice(row, 0, "");
      lines[row] = blank(width);
      break;
    }
    case "row-delete":
      if (row === 0) {
        lines[0] = lines.splice(2, 1)[0];
        const cells = rows[2].cells.map(c => c.raw);
        if (cells.length < width) {
          while (cells.length < width) cells.push("  ");
          lines[0] = rowSource(cells, lines[0]);
        }
      }
      else {
        lines.splice(row, 1);
        if (row === lines.length) row = row === 2 ? 0 : row - 1;
      }
      break;
    case "column-after":
    case "column-before":
    case "column-delete": {
      if (action === "column-after") col++;
      for (const [i, current] of rows.entries()) {
        const cells = current.cells.map(c => c.raw);
        while (cells.length < width) cells.push("  ");
        if (action === "column-delete") cells.splice(col, 1);
        else cells.splice(col, 0, i === 1 ? " --- " : "  ");
        lines[i] = rowSource(cells, current.source);
      }
      break;
    }
    default: {
      const marker = rows[1].cells[col];
      const dashes = marker.raw.trim().replace(/:/g, "");
      const insert = (action === "right" ? "" : ":") + dashes + (action === "left" ? "" : ":");
      return {
        changes: { from: marker.from, to: marker.to, insert },
        annotations: isolateHistory.of("full"), userEvent: "input.table",
      };
    }
  }
  return change(cursor, lines, row, col);
}

export function pasteCells(cursor: TableCursor, values: string[][]): TransactionSpec | undefined {
  const { rows, row, col } = cursor;
  if (row === 1) return;
  const width = Math.max(cursor.width, col + values[0].length);
  const matrix = rows.map(r => r.cells.map(c => c.raw));
  let target = row;
  for (const [i, cells] of values.entries()) {
    target = row + i + (row === 0 && i ? 1 : 0);
    const dest = matrix[target] ??= [];
    cells.forEach((cell, c) => dest[col + c] = " " + cell + " ");
  }
  const lines = matrix.map((cells, r) => {
    const raw = Array.from({ length: width }, (_, c) => cells[c] ?? (r === 1 ? " --- " : "  "));
    return rowSource(raw, rows[r]?.source);
  });
  return change(cursor, lines, target, col + values[0].length - 1);
}

export function chartTable(cursor: TableCursor, kind: "line" | "bar"): TransactionSpec {
  const { from, to, rows } = cursor;
  // Validate using exactly the same rules as the chart renderer.
  chartData(kind + "\n" + rows.map(r => r.source).join("\n"));
  const fence = "\x60\x60\x60";
  const open = fence + "chart\n" + kind + "\n";
  return {
    changes: [{ from, insert: open }, { from: to, insert: "\n" + fence }],
    selection: { anchor: from + open.length }, scrollIntoView: true,
    annotations: isolateHistory.of("full"), userEvent: "input.chart",
  };
}
