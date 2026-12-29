import { renderMath } from "./math-renderer";
import { renderMermaid } from "./mermaid-renderer";
import { renderChart } from "./chart";
import { getRenderOptions } from "../../fonts/font-manager";

/** Upgrade failed KaTeX previews with the same local SVG renderer that writes to PowerPoint. */
export async function enhanceMathPreview(container: HTMLElement): Promise<void> {
  const selector = '[data-math="inline"],[data-math="block"],pre[data-mermaid],pre[data-chart]';
  const nodes = container.matches(selector) ? [container] : Array.from(container.querySelectorAll<HTMLElement>(selector));
  for (const node of nodes) {
    if (!container.contains(node)) continue;
    const source = node.textContent ?? "";
    const display = node.dataset.math === "block";
    const chart = node.hasAttribute("data-chart");
    const diagram = chart || node.hasAttribute("data-mermaid");
    try {
      const image = chart ? renderChart(source, getRenderOptions()) :
        diagram ? await renderMermaid(source) : await renderMath(source, display, 16);
      if (!container.contains(node) || node.textContent !== source) continue;
      const img = document.createElement("img");
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(image.data);
      img.alt = source;
      if (chart) img.dataset.chart = "";
      img.style.width = diagram ? `${image.widthPt}pt` : `${image.widthPt / 16}em`;
      if (diagram) img.style.display = "block";
      img.style.maxWidth = "100%";
      img.style.height = "auto";
      img.style.verticalAlign = `${-(image.depthPt ?? 0) / 16}em`;
      node.replaceWith(img);
    } catch (error) {
      if (chart && node.textContent === source && error instanceof Error) {
        node.title = error.message;
        const warning = document.createElement("p");
        warning.textContent = error.message;
        node.before(warning);
        continue;
      }
      if (node.textContent === source) node.title = diagram ? "Mermaid 图表无法渲染，已保留源码" :
        "公式语法错误或当前不支持，已保留源码";
    }
  }
}
