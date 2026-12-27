import { hasNextSnippetField, hasPrevSnippetField } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { StateField } from "@codemirror/state";
import { EditorView, keymap, showPanel, type Panel } from "@codemirror/view";
import { canEdit, chartTable, editTable, moveCell, tableCursor, type TableAction, type TableCursor } from "./table-model";
import { pasteTable } from "./table-paste";
import "./table.css";

const controls: [TableAction | "line" | "bar", string, string][] = [
  ["row-before", "在上方插入行", "M3 10H21V20H3ZM9 5H15M12 2V8"],
  ["row-after", "在下方插入行", "M3 4H21V14H3ZM9 19H15M12 16V22"],
  ["row-delete", "删除当前行", "M3 6H21V18H3ZM8 12H16"],
  ["column-before", "在左侧插入列", "M10 3H20V21H10ZM2 12H8M5 9V15"],
  ["column-after", "在右侧插入列", "M4 3H14V21H4ZM16 12H22M19 9V15"],
  ["column-delete", "删除当前列", "M6 3H18V21H6ZM9 12H15"],
  ["left", "本列左对齐", "M3 5H21M3 10H15M3 15H21M3 20H13"],
  ["center", "本列居中对齐", "M3 5H21M6 10H18M3 15H21M7 20H17"],
  ["right", "本列右对齐", "M3 5H21M9 10H21M3 15H21M11 20H21"],
  ["line", "转换为折线图", "M3 3V21H21M6 15L11 10L15 13L21 6"],
  ["bar", "转换为柱状图", "M3 3V21H21M7 17V12H9V17ZM13 17V5H15V17ZM19 17V9H21V17Z"],
];

const context = StateField.define<TableCursor | undefined>({
  create: tableCursor,
  update(current, tr) {
    if (!tr.docChanged && !tr.selection && syntaxTree(tr.startState) === syntaxTree(tr.state)) return current;
    return tableCursor(tr.state);
  },
  provide: field => showPanel.from(field, current => current ? tablePanel : null),
});

function tablePanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-table-tools";
  dom.setAttribute("role", "group");
  dom.setAttribute("aria-label", "表格编辑");
  const position = document.createElement("span");
  position.className = "table-position";
  dom.append(position);
  const error = document.createElement("div");
  error.setAttribute("role", "status");
  error.hidden = true;
  const buttons = controls.map(([action, label, path]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.title = label;
    button.dataset.table = action;
    button.setAttribute("aria-label", label);
    // Paths are fixed UI assets, independent of the table or clipboard.
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
    button.onmousedown = event => event.preventDefault();
    button.onclick = () => {
      const cursor = view.state.field(context);
      if (!cursor || view.compositionStarted || view.state.readOnly) return;
      let spec;
      try {
        spec = action === "line" || action === "bar" ? chartTable(cursor, action) : editTable(cursor, action);
      } catch (issue) {
        error.textContent = issue instanceof Error ? issue.message : "请核对图表数据。";
        error.hidden = false;
        return;
      }
      if (spec) view.dispatch(spec);
      view.focus();
    };
    dom.append(button);
    return button;
  });
  const hint = document.createElement("span");
  hint.className = "table-hint";
  hint.textContent = "Tab 换格 · 末格加行";
  dom.append(hint, error);

  function update() {
    const cursor = view.state.field(context);
    if (!cursor) return;
    error.hidden = true;
    const { row, col, rows } = cursor;
    const marker = rows[1].cells[col].raw.trim();
    const alignment = !marker.endsWith(":") ? "left" : marker.startsWith(":") ? "center" : "right";
    position.textContent = (row === 0 ? "表头" : row === 1 ? "对齐" : "第 " + row + " 行") +
      " · 第 " + (col + 1) + " 列";
    for (const [i, button] of buttons.entries()) {
      const action = controls[i][0];
      button.disabled = view.state.readOnly || (action !== "line" && action !== "bar" && !canEdit(cursor, action));
      if (["left", "center", "right"].includes(action)) button.setAttribute("aria-pressed", String(action === alignment));
    }
  }
  update();
  return { dom, update };
}

function tab(view: EditorView, backwards: boolean) {
  const { state } = view;
  if (view.compositionStarted || state.readOnly) return false;
  // LaTeX snippet fields within a cell keep their own Tab order.
  if (backwards ? hasPrevSnippetField(state) : hasNextSnippetField(state)) return false;
  const cursor = state.field(context);
  const spec = cursor && moveCell(cursor, backwards);
  if (!spec) return false;
  view.dispatch(spec);
  return true;
}

export const tableTools = [
  context,
  keymap.of([{ key: "Tab", run: view => tab(view, false), shift: view => tab(view, true) }]),
  EditorView.domEventHandlers({
    paste(event, view) {
      const data = event.clipboardData;
      if (!data || view.compositionStarted || view.state.readOnly) return false;
      const explicit = data.getData("text/tab-separated-values");
      const text = explicit || data.getData("text/plain");
      if (!text) return false;
      // Check for an Excel table marker without parsing, inserting or loading HTML.
      const spreadsheet = !!explicit || /<table[\s>]/i.test(data.getData("text/html").slice(0, 32768));
      const spec = pasteTable(view.state, text, spreadsheet);
      if (!spec) return false;
      event.preventDefault();
      view.dispatch(spec);
      return true;
    },
  }),
];
