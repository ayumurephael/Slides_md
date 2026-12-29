import { markdown } from "@codemirror/lang-markdown";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { history, undo, redo } from "@codemirror/commands";
import { syntax } from "../editor/live-markdown";
import { tableCursor, editTable, moveCell, chartTable } from "./table-model";
import { parseTSV, pasteTable } from "./table-paste";

const table = "| A | B |\n| --- | --- |\n| 1 | 2 |";
function editor(doc: string, anchor = 0) {
  return EditorState.create({
    doc, selection: { anchor }, extensions: [markdown({ extensions: syntax }), history()],
  });
}
function selected(state: EditorState) {
  const { from, to } = state.selection.main;
  return state.sliceDoc(from, to);
}

test("Tab skips the alignment row, Shift+Tab reverses and the last cell extends the table", () => {
  let state = editor(table);
  const move = (back = false) => {
    state = state.update(moveCell(tableCursor(state)!, back)!).state;
    return selected(state);
  };
  expect(moveCell(tableCursor(state)!, true)).toBeUndefined();
  expect(move()).toBe("B");
  expect(move()).toBe("1");
  expect(move(true)).toBe("B");
  move();
  expect(move()).toBe("2");
  expect(move()).toBe("");
  expect(state.sliceDoc()).toBe(table + "\n|  |  |");
  expect(tableCursor(state)).toMatchObject({ row: 3, col: 0 });
});

test("formulas, escaped pipes and code in headers and rows never shift a column", () => {
  const source = "标题\n\n| $x|y$ | \u0060a|b\u0060 |\n| :--- | ---: |\n| a\\|b | \\(u|v\\) |\n---\n# 其他页";
  let state = editor(source, source.indexOf("x|y"));
  const cursor = tableCursor(state)!;
  expect(cursor.width).toBe(2);
  expect(cursor.rows.map(r => r.cells.map(c => c.raw.trim()))).toEqual([
    ["$x|y$", "\u0060a|b\u0060"], [":---", "---:"], ["a\\|b", "\\(u|v\\)"],
  ]);
  state = state.update(editTable(cursor, "column-after")!).state;
  expect(state.sliceDoc()).toContain("| a\\|b |  | \\(u|v\\) |");
  state = state.update(editTable(tableCursor(state)!, "column-delete")!).state;
  expect(state.sliceDoc()).toBe(source);
});

test("row edits and alignment preserve surrounding text, the header and original cell padding", () => {
  const doc = "开头\n\n" + table + "\n\n末尾";
  let state = editor(doc, doc.indexOf("B"));
  const apply = (spec: TransactionSpec) => { state = state.update(spec).state; };
  apply(editTable(tableCursor(state)!, "center")!);
  expect(state.sliceDoc()).toBe(doc.replace("| --- | --- |", "| --- | :---: |"));
  apply(editTable(tableCursor(state)!, "row-before")!);
  expect(state.sliceDoc()).toContain("|  |  |\n| --- | :---: |\n| A | B |");
  apply(editTable(tableCursor(state)!, "row-delete")!);
  apply(editTable(tableCursor(state)!, "right")!);
  expect(state.sliceDoc()).toBe(doc.replace("--- |\n| 1", "---: |\n| 1"));
});

test("protect the last column, header, malformed rows, fenced code and nested quotes", () => {
  const cursor = tableCursor(editor("| A |\n| --- |"))!;
  expect(editTable(cursor, "row-delete")).toBeUndefined();
  expect(editTable(cursor, "column-delete")).toBeUndefined();
  for (const doc of [table + " extra |", "~~~\n" + table + "\n~~~", table.replace(/^/gm, "> ")]) {
    expect(tableCursor(editor(doc, doc.indexOf("B")))).toBeUndefined();
  }
});

test("promoting a short first row keeps every column and Excel paste skips display equations", () => {
  const state = editor("| A | B | C |\n|---|---|---|\n| 1 | 2 |");
  const next = state.update(editTable(tableCursor(state)!, "row-delete")!).state;
  expect(next.sliceDoc()).toBe("| 1 | 2 |  |\n|---|---|---|");
  expect(tableCursor(next)?.width).toBe(3);
  expect(pasteTable(editor("$$\n\n$$", 3), "one\ttwo\n1\t2")).toBeUndefined();
  const short = editor(state.sliceDoc(), state.sliceDoc().indexOf("2"));
  const empty = short.update(moveCell(tableCursor(short)!, false)!).state;
  expect(selected(empty)).toBe("");
  expect(empty.sliceDoc()).toContain("| 1 | 2 |  |");
  expect(tableCursor(empty)?.col).toBe(2);
});

test.each(["line", "bar"] as const)("chart conversion preserves original source and requires numeric data (%s)", kind => {
  const data = table.replace("1 | 2", "Jan | -2.3e-2");
  const state = editor(data + "\n\n正文");
  const result = state.update(chartTable(tableCursor(state)!, kind)!).state;
  const fence = "\x60\x60\x60";
  expect(result.sliceDoc()).toBe(fence + "chart\n" + kind + "\n" + data + "\n" + fence + "\n\n正文");
  for (const value of ["", "NaN", "$x$", "1.5mm", "Infinity"]) {
    expect(() => chartTable(tableCursor(editor(table.replace("2", value)))!, kind)).toThrow(/数值/);
  }
});

test("TSV parses doubled quotes, CRLF, tabs, embedded line breaks, literal pipes and empty fields", () => {
  const tsv = 'A\tB\tC\r\n"x\t""y"""\t"z\r\nw"\t\r\n1|2\t![alt](https://example.org/img.jpg)\t<i>\r\n';
  expect(parseTSV(tsv)).toEqual([
    ["A", "B", "C"], ['x&#9;"y"', "z<br>w", ""],
    ["1\\|2", "&#33;[alt](https://example.org/img.jpg)", "&lt;i>"],
  ]);
  expect(parseTSV("A\tB")).toBeUndefined();
  expect(parseTSV("A\tB", true)).toEqual([["A", "B"]]);
  for (const text of ["普通文本", "1\t2\n3", 'A\tB\n"bad\tword', "\tcode\n\tcode"]) {
    expect(parseTSV(text)).toBeUndefined();
  }
});

test("pasting at a cell expands a rectangular region and undo/redo keep it atomic", () => {
  let state = editor(table, table.indexOf("2"));
  state = state.update(pasteTable(state, "3\t4\n5\t6")!).state;
  const result = "| A | B |  |\n| --- | --- | --- |\n| 1 | 3 | 4 |\n|  | 5 | 6 |";
  expect(state.sliceDoc()).toBe(result);
  expect(selected(state)).toBe("6");
  expect(undo({ state, dispatch: tr => { state = tr.state; } })).toBe(true);
  expect(state.sliceDoc()).toBe(table);
  expect(redo({ state, dispatch: tr => { state = tr.state; } })).toBe(true);
  expect(state.sliceDoc()).toBe(result);
});

test("only blank document lines become new tables, leaving ordinary pastes to CodeMirror", () => {
  const tsv = "A\tB\n1\t2\n";
  const state = editor("前\n\n后", 2);
  expect(state.update(pasteTable(state, tsv)!).state.sliceDoc()).toBe("前\n\n" + table + "\n\n后");
  expect(pasteTable(editor("已有文字", 2), tsv)).toBeUndefined();
  expect(pasteTable(editor("~~~\n\n~~~", 4), tsv)).toBeUndefined();
  expect(pasteTable(editor(""), "   plain")).toBeUndefined();
});
