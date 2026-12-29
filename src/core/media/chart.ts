import { tablePipes } from "../document/table-pipes";
import { slideTheme } from "../layout/slide-theme";
import type { RenderOptions } from "../../types/ir";
import type { Media } from "./media";

function row(value: string): string[] {
  const line = value.trim();
  const result: string[] = [];
  let start = 0;
  for (const end of tablePipes(line)) {
    if (end) result.push(line.slice(start, end).trim());
    start = end + 1;
  }
  if (start < line.length) result.push(line.slice(start).trim());
  return result.map(cell => cell.replace(/\\\|/g, "|"));
}

export function chartData(source: string) {
  const [kind, ...lines] = source.trim().split(/\r?\n/);
  const type = kind.trim().toLowerCase();
  if (type !== "line" && type !== "bar") throw new Error("图表第一行请输入 line 或 bar");
  if (lines.length < 3 || lines.length > 122) throw new Error("图表需要表头、分隔线和 1 至 120 行数据");
  const [headers, separator, ...data] = lines.map(row);
  if (headers.length < 2 || headers.length > 5 || separator.length !== headers.length ||
      !separator.every(item => /^:?-+:?$/.test(item)) || headers.slice(1).some(h => !h)) {
    throw new Error("图表使用 Markdown 表格，第一列为分类，后面为 1 至 4 列带表头的数值");
  }
  const labels: string[] = [];
  const series = headers.slice(1).map(name => ({ name, values: [] as number[] }));
  for (const [i, cells] of data.entries()) {
    if (cells.length !== headers.length || !cells[0]) throw new Error("图表数据第 " + (i + 1) + " 行缺少分类或列数不一致");
    labels.push(cells[0]);
    for (const [j, column] of series.entries()) {
      const value = cells[j + 1].replace(/^−/, "-");
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) ||
          !Number.isFinite(Number(value)) || Math.abs(Number(value)) > 1e100 ||
          (Math.abs(Number(value)) < 1e-100 && /[1-9]/.test(value.split(/[eE]/)[0]))) {
        throw new Error("图表第 " + (i + 1) + " 行「" + column.name + "」需要有效数值，请把单位移到表头");
      }
      column.values.push(Number(value));
    }
  }
  return { type, labels, series, category: headers[0] };
}

const escapeXML = (value: string) => value.replace(/[\u0000-\u001f]/g, " ").replace(/&/g, "&amp;")
  .replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const numberLabel = (n: number) => Number(n.toPrecision(9)).toString();
function scaleFor(values: number[]) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const gap = (high - low || 1) / 4;
  const base = 10 ** Math.floor(Math.log10(gap));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(n => n * base >= gap)! * base;
  const min = low < 0 ? Math.min(-1, Math.floor(low / step + 1e-10)) : 0;
  const max = high > 0 || !low ? Math.max(1, Math.ceil((high || 1) / step - 1e-10)) : 0;
  const ticks = Array.from({ length: max - min + 1 }, (_, i) => (min + i) * step);
  return { ticks, min: min * step, max: max * step };
}

/** Data is never interpreted as markup, styles or SVG geometry. Both axes
 * include zero and categories stay in source order, even for negative values. */
export function renderChart(source: string, options: RenderOptions): Media {
  const { type, labels, series, category } = chartData(source);
  const theme = slideTheme(options);
  const palette = [theme.accent, theme.ink, "#318777", "#9D6C27"];
  const { ticks, min, max } = scaleFor(series.flatMap(s => s.values));
  const top = 55, bottom = 259;
  const y = (value: number) => bottom - (value - min) / (max - min) * (bottom - top);
  const left = Math.max(68, 21 + 9 * Math.max(...ticks.map(n => numberLabel(n).length)));
  const right = 836;
  const pitch = (right - left) / labels.length;
  const x = (index: number) => left + (index + .5) * pitch;
  const svg: string[] = [];
  const addText = (text: string, left: number, baseline: number, size = 15, anchor = "middle", color = theme.ink) =>
    svg.push(`<text x="${left}" y="${baseline}" font-size="${size}" text-anchor="${anchor}" fill="${color}">${escapeXML(text)}</text>`);
  const font = [options.enFontFamily, options.zhFontFamily, "serif"].join(", ");
  svg.push(`<svg xmlns="http://www.w3.org/2000/svg" width="860pt" height="322pt" viewBox="0 0 860 322" font-family="${escapeXML(font)}">`);
  svg.push(`<title>${escapeXML([category, ...series.map(s => s.name)].join(" · "))}</title>`);
  const axisWidth = right - left;
  const keyWidth = axisWidth / series.length;
  const estimate = (label: string) => [...label].reduce((w, char) => w + (/[\u0000-\u007f]/.test(char) ? 9 : 17), 0);
  const maxLabel = Math.max(...labels.map(estimate));
  if (maxLabel > 170 || estimate(category) > 700 || series.some(s => estimate(s.name) > keyWidth - 50)) {
    throw new Error("图例或分类过长，请缩短标签");
  }
  for (const tick of ticks) {
    svg.push(`<path d="M${left} ${y(tick)}H${right}" stroke="${tick ? theme.rule : theme.ink}" stroke-width="${tick ? .8 : 1.2}"/>`);
    addText(numberLabel(tick), left - 12, y(tick) + 5, 15, "end");
  }
  const every = Math.ceil((maxLabel + 18) / pitch);
  labels.forEach((label, i) => {
    if (i % every === 0) addText(label, Math.min(850 - maxLabel / 2, Math.max(10 + maxLabel / 2, x(i))), bottom + 25);
  });
  addText(category, (left + right) / 2, 314);
  series.forEach(({ name, values }, j) => {
    const color = palette[j];
    const start = left + j * keyWidth;
    svg.push(`<path d="M${start} 20h25" stroke="${color}" stroke-width="4"/>`);
    addText(name, start + 34, 25, 16, "start");
    if (type === "line") {
      const points = values.map((v, i) => x(i) + "," + y(v)).join(" ");
      svg.push(`<polyline points="${points}" fill="none" stroke="${color}" stroke-width="2.8" stroke-linejoin="round"/>`);
    }
    const slot = Math.min(96, pitch * .67) / series.length;
    values.forEach((value, i) => {
      const pos = x(i) + (type === "bar" ? (j - (series.length - 1) / 2) * slot : 0);
      if (type === "bar") {
        svg.push(`<rect x="${pos - slot * .45}" y="${Math.min(y(0), y(value))}" width="${slot * .9}" height="${Math.abs(y(value) - y(0))}" fill="${color}"/>`);
      } else if (values.length <= 32) {
        svg.push(`<circle cx="${pos}" cy="${y(value)}" r="4.4" fill="${theme.paper}" stroke="${color}" stroke-width="2.6"/>`);
      }
      const label = String(value);
      if (series.length === 1 && estimate(label) + 22 < pitch) {
        addText(label, pos, y(value) + (value >= 0 || y(value) > bottom - 20 ? -12 : 22), 15, "middle", color);
      }
    });
  });
  return { kind: "svg", data: svg.join("") + "</svg>", widthPt: 860, heightPt: 322 };
}
