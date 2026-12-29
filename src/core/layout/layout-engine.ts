import { tableLayout } from "./table-layout";
import { renderChart } from "../media/chart";
import { slideTheme } from "./slide-theme";
import type { Drawing, PageSize } from "../../office/contract";
import type { InlineRun, RenderOptions, SlideElement } from "../../types/ir";
import { renderMath } from "../media/math-renderer";
import { renderImage } from "../media/image-utils";
import { renderAlgorithm } from "../media/algorithm-renderer";
import { renderTikZ } from "../media/tikz-renderer";
import { renderMermaid } from "../media/mermaid-renderer";
import { layoutText, measureSpan, type TextContext, type TextStyle } from "./text-layout";

export interface Layout {
  items: Array<Drawing & { element: number }>;
  nextYs: number[];
  warnings: string[];
  retry: boolean;
}
const headings = [0, 2, 1.6, 1.35, 1.18, 1, .92];
const accents = { NOTE: "#954124", TIP: "#186850", WARNING: "#99510C", IMPORTANT: "#693F76", CAUTION: "#A22F25" };
const label = (text: string): InlineRun => ({ type: "text", text });

export const renderers = {
  mermaid: renderMermaid,
  measure: measureSpan, math: renderMath, image: renderImage, algorithm: renderAlgorithm, tikz: renderTikZ,
};

/** Layout has no Office side effects. All rasterization and all warnings precede the first edit. */
export async function layoutPage(
  elements: SlideElement[], options: RenderOptions, page: PageSize,
  prefix: number[] = [], tools = renderers
): Promise<Layout> {
  const size = options.fontSize;
  const theme = slideTheme(options);
  const designed = !!options.theme;
  if (designed && prefix.length) {
    // On a balanced page earlier blocks influence all later coordinates.
    const full = await layoutPage(elements, options, page, [], tools);
    return { ...full, items: full.items.filter(item => item.element >= prefix.length) };
  }
  const spacious = designed && elements.length <= 5 && !elements.some(e =>
    (e.type === "table" && e.rows.length > 4) || (e.type === "list" && e.items.length > 5));
  const margin = Math.min(56, page.width * .058, page.height * .1);
  const top = Math.min(36, page.height * .07);
  const usable = page.width - margin * 2;
  const hasTitle = elements[0]?.type === "heading" && elements[0].level <= 2;
  const items: Layout["items"] = [];
  const nextYs = prefix.slice();
  const warnings = new Set<string>();
  let retry = false, element = prefix.length;
  // Column sizing and final table composition must use identical image bytes.
  // Scope the cache to this page so a subsequent write can refresh external URLs.
  const images = new Map<string, ReturnType<typeof renderImage>>();
  const context: TextContext = {
    ...tools, options,
    image(url) {
      let pending = images.get(url);
      if (!pending) {
        pending = tools.image(url);
        images.set(url, pending);
      }
      return pending;
    },
    warn(message) { warnings.add(message); retry = true; },
  };

  function draw(item: Drawing) {
    if (items.length >= 1800) throw new Error("单页对象过多，请用 --- 拆分后再写入。");
    if (![item.left, item.top, item.width, item.height].every(Number.isFinite) || item.width <= 0 || item.height <= 0) {
      throw new Error("排版对象尺寸无效，请检查图片或简化内容。");
    }
    if (item.left < -.01 || item.top < -.01 ||
        item.left + item.width > page.width + .01 || item.top + item.height > page.height + .01) {
      warnings.add("内容超出幻灯片边界，建议用 --- 拆页或缩小字号");
    }
    items.push({ ...item, element });
  }

  function rect(left: number, top: number, width: number, height: number, fill: string) {
    draw({ type: "rect", left, top, width, height, fill });
  }

  async function block(el: SlideElement, x: number, y: number, width: number, style: TextStyle): Promise<number> {
    if (width < 1) throw new Error("嵌套层级或表格列数过多，请简化后重试。");
    async function text(runs: InlineRun[], format = style, pad = 0) {
      const line = await layoutText(context, runs, x + pad, y + pad, width - 2 * pad, format);
      line.items.forEach(draw);
      return y + line.height + 2 * pad;
    }
    switch (el.type) {
      case "heading": {
        const title = element === 0 && hasTitle && x === margin;
        const end = await text(el.runs, {
          ...style, bold: true, color: designed ? theme.ink : style.color,
          size: Math.round((title && designed ? 2.05 : headings[el.level]) * size),
        });
        if (title && designed && options.theme !== "minimal") {
          const industrial = options.theme === "industry";
          const mark = Math.min(industrial ? 104 : 54, width * .2);
          rect(x, end + 6, mark, industrial ? 4 : 2.4, theme.accent);
          rect(x + mark + 6, end + 6.6, width - mark - 6, .9, theme.rule);
          return end + 26;
        }
        if (title && !designed) rect(x, y - 8, Math.min(48, width), 2.4, accents.NOTE);
        return end + 12;
      }
      case "paragraph": return await text(el.runs) + (spacious ? 13 : 8);
      case "code_block": {
        const language = el.language.trim().toLowerCase();
        const chart = language === "chart";
        if (language === "mermaid" || chart) {
          try {
            const media = chart ? renderChart(el.code, options) : await tools.mermaid(el.code);
            const available = page.height - y - top - (elements.length - element - 1) * size * 2.25;
            const scale = Math.min(width / media.widthPt, Math.max(page.height * .36, available) / media.heightPt, 1);
            const w = media.widthPt * scale, h = media.heightPt * scale;
            draw({ type: "media", left: x + (width - w) / 2, top: y, width: w, height: h, media,
              alt: chart ? el.code.trim() : "Mermaid" });
            return y + h + 14;
          } catch (error) {
            context.warn(chart && error instanceof Error ? error.message + "，将保留源码" : "Mermaid 图表排版失败，将改用源代码");
          }
        }
        const format = { size: Math.max(9, size * .82), code: true, color: "#2B3E38" };
        const code = await layoutText(context, [label(el.code.replace(/\n$/, ""))], x + 12, y + 9, width - 24, format);
        rect(x, y, width, code.height + 18, theme.code);
        code.items.forEach(draw);
        return y + code.height + 30;
      }
      case "list":
      case "task_list": {
        for (const [i, item] of el.items.entries()) {
          const prefix = "checked" in item ? item.checked ? "☑ " : "☐ " :
            el.type === "list" && el.ordered ? `${(el.start ?? 1) + i}. ` : "• ";
          const indent = Math.max(size * 1.45, tools.measure({
            text: prefix, size, font: options.enFontFamily, color: theme.accent, bold: true,
          }) + 5);
          const marker = await layoutText(context, [label(prefix.trim())], x, y, indent,
            { size, color: theme.accent, bold: true });
          marker.items.forEach(draw);
          const line = await layoutText(context, item.runs, x + indent, y, width - indent, style);
          line.items.forEach(draw);
          y += Math.max(line.height, marker.height) + (spacious ? 10 : 4);
          if (item.children) y = await block(item.children, x + indent, y, width - indent, style);
          for (const child of item.blocks ?? []) {
            y = await block(child, x + indent, y, width - indent, style);
          }
        }
        return y + 6;
      }
      case "blockquote":
      case "admonition": {
        const start = y;
        const note = el.type === "admonition";
        const color = note ? accents[el.admonitionType] : theme.accent;
        if (note) {
          const heading = await layoutText(context, [label(el.admonitionType)], x + 16, y, width - 16,
            { size: size * .8, color, bold: true });
          heading.items.forEach(draw);
          y += heading.height + 4;
        }
        for (const child of el.elements) {
          y = await block(child, x + 15, y, width - 15, note ? style : { ...style, color: "#495A72", italic: true });
        }
        rect(x, start, 3, Math.max(12, y - start), color);
        return y + 6;
      }
      case "table": return tableLayout(context, el, x, y, width, style, draw, spacious);
      case "image":
      case "algorithm":
      case "tikz":
      case "block_math": {
        const alt = el.type === "image" ? el.alt || "图片" :
          el.type === "block_math" ? el.latex : el.type === "tikz" ? "TikZ" : "算法";
        const display = el.type === "block_math" && designed && x === margin;
        const inset = display && spacious && options.theme !== "minimal";
        const pad = inset ? Math.min(34, page.height * .062) : display ? 6 : 0;
        let media;
        try {
          media = el.type === "image" ? await context.image(el.src) :
            el.type === "block_math" ? await tools.math(el.latex, true, size * (display && spacious ? 1.6 : 1), inset ? theme.ink : options.fontColor) :
            el.type === "tikz" ? await tools.tikz(el.code) : await tools.algorithm(el.code, size);
        } catch {
          if (el.type === "image") {
            context.warn("图片加载失败，将改用替代文字");
            return await text([label("[" + alt + "]")], { ...style, color: "#A34516" }) + 10;
          }
          context.warn((el.type === "block_math" ? "公式" : alt) + "排版失败，将改用源代码");
          return block({ type: "code_block", code: el.type === "block_math" ? el.latex : el.code, language: "" },
            x, y, width, style);
        }
        const available = page.height - top - y - 2 * pad;
        const limit = available > page.height * .36 && element === elements.length - 1 ? available : page.height - 2 * top;
        const preferred = el.type === "image" && el.widthPx ? .75 * el.widthPx / media.widthPt : 1;
        const factor = Math.min(preferred, (width - 2 * pad) / media.widthPt, limit / media.heightPt);
        const w = media.widthPt * factor, h = media.heightPt * factor;
        if (inset) {
          rect(x, y, width, h + 2 * pad, theme.inset);
          rect(x, y, 2.4, h + 2 * pad, theme.accent);
        }
        draw({ type: "media", left: x + (width - w) / 2, top: y + pad, width: w, height: h, media, alt });
        return y + h + 2 * pad + 14;
      }
    }
  }

  if (designed && elements.length && !prefix.length) {
    draw({ type: "rect", backdrop: true, ...page, left: 0, top: 0, fill: theme.paper });
  }
  let y = prefix[prefix.length - 1] ?? top;
  for (; element < elements.length; element++) {
    y = await block(elements[element], margin, y, usable, { size });
    nextYs.push(y);
  }
  if (designed && !prefix.length && elements.length) {
    // Leave the title anchored. Spread only the space the actual content
    // did not need, so dense pages never pay for decorative whitespace.
    const first = hasTitle && elements.length > 1 ? 1 : 0;
    const count = elements.length - first;
    const free = Math.max(0, page.height - top - y);
    const step = Math.min(free / (count + 1), page.height * .08);
    const lift = (index: number) => index < first ? 0 :
      count === 1 ? free * .4 : step * (index - first + 1);
    for (const item of items) {
      if (item.type !== "rect" || !item.backdrop) item.top += lift(item.element);
    }
    for (let i = 0; i < nextYs.length; i++) nextYs[i] += lift(i);
  }
  return { items, nextYs, warnings: [...warnings], retry };
}
