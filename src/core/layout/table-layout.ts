import type { InlineRun, TableElement } from "../../types/ir";
import type { Drawing } from "../../office/contract";
import { layoutText, type TextContext, type TextStyle } from "./text-layout";
import { slideTheme } from "./slide-theme";

// Start with enough space for the widest cell in each column. Long text
// shares the remaining width after short identifiers and measurements fit.
export function columnSizes(ideal: number[], width: number, min: number) {
  if (min * ideal.length > width) throw new Error("表格列数过多，请拆分表格或减小字号。");
  const target = ideal.map(w => Math.max(min, w));
  const total = target.reduce((sum, x) => sum + x, 0);
  if (total <= width) return target.map(w => w + (width - total) / target.length);
  const factor = (width - min * target.length) / (total - min * target.length);
  return target.map(w => min + (w - min) * factor);
}

function numeric(cell: InlineRun[]) {
  const value = cell.map(run => run.type === "text" ? run.text : "?").join("").trim();
  return !value || /^[+−-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?\s*(?:%|‰|°C|℃)?$/u.test(value);
}

export async function tableLayout(
  ctx: TextContext, el: TableElement, x: number, y: number, width: number, style: TextStyle,
  draw: (item: Drawing) => void, spacious: boolean
) {
  const theme = slideTheme(ctx.options);
  const size = Math.max(8, style.size * (spacious ? 1 : .9));
  const cols = Math.max(el.headers.length, ...el.rows.map(row => row.length), 1);
  const pad = size * .62;
  const vpad = size * (spacious ? .52 : .3);
  const min = size + 2 * pad;
  if (cols * min > width) throw new Error("表格列数过多，请拆分表格或减小字号。");
  if ((el.rows.length + 1) * cols > 1800) throw new Error("表格过大，请分页写入。");
  const rows = [el.headers, ...el.rows];
  const ideal = Array<number>(cols).fill(min);
  for (const [r, row] of rows.entries()) {
    for (const [i, runs] of row.entries()) {
      const line = await layoutText(ctx, runs, 0, 0, width - 2 * pad, { ...style, size, bold: !r });
      for (const item of line.items) ideal[i] = Math.max(ideal[i], item.left + item.width + 2 * pad);
    }
  }
  const sizes = columnSizes(ideal, width, min);
  const aligns = sizes.map((_, i) => el.aligns?.[i] ??
    (el.rows.length && el.rows.every(row => numeric(row[i] ?? [])) ? "right" : "left"));

  function rule(top: number, height: number, fill: string) {
    draw({ type: "rect", left: x, top, width, height, fill });
  }

  for (const [r, row] of rows.entries()) {
    let left = x;
    const cells = [];
    for (const [i, runs] of row.entries()) {
      const cell = await layoutText(ctx, runs, left + pad, y + vpad, sizes[i] - pad * 2, {
        ...style, size, bold: r === 0, align: aligns[i], color: r === 0 ? theme.ink : style.color,
      });
      cells.push(cell);
      left += sizes[i];
    }
    const highest = Math.max(size, ...cells.map(c => c.height));
    const height = highest + 2 * vpad;
    if (r === 0) {
      rule(y, height, theme.inset);
      rule(y, 1.6, theme.ink);
    } else if (r % 2 === 0 && rows.length > 4) rule(y, height, theme.stripe);
    for (const cell of cells) {
      for (const item of cell.items) draw({ ...item, top: item.top + (highest - cell.height) / 2 });
    }
    y += height;
    if (r === 0) rule(y - .8, .8, theme.ink);
    if (r === el.rows.length) rule(y - 1.4, 1.4, theme.ink);
  }
  return y + 14;
}
