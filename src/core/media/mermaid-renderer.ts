import { type Media, renderCache } from "./media";
import { parseSvg, STYLE_ATTRS } from "./svg-media";

const MAX_SOURCE = 16_384;
const MAX_EDGES = 180;
const DIAGRAM = /^(?:graph|flowchart|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|mindmap|timeline|gitGraph)\b/i;
const DIRECTIVES = /%%\s*\{|^\s*---\s*$|(?:^|;)\s*(?:click|link|links|callback|classDef|linkStyle|style|cssClass)\b/im;
const EXTERNAL = /(?:https?|ftp|javascript|file|data|blob):|<\s*\/?[a-z][^>]*>|url\s*\(|@import|@\s*\{|\]\s*\(|!\[|&#?\w+;|#(?:x[\da-f]+|\d+);/i;

function validate(source: string): void {
  if (!source || source.length > MAX_SOURCE || source.split(/[\n;]/).length > 400) {
    throw new Error("Mermaid 图表为空或过大");
  }
  const first = source.replace(/^\s*%%[^\n]*\n/gm, "").trimStart();
  if (!DIAGRAM.test(first)) throw new Error("当前不支持这种 Mermaid 图表");
  if (DIRECTIVES.test(source) || EXTERNAL.test(source)) {
    throw new Error("请移除 Mermaid 的配置、样式、HTML、链接和交互命令");
  }
}

async function loadMermaid() {
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({
    startOnLoad: false, securityLevel: "strict", suppressErrorRendering: true,
    maxTextSize: MAX_SOURCE, maxEdges: MAX_EDGES, htmlLabels: false, theme: "base",
    fontFamily: "Segoe UI, Microsoft YaHei, sans-serif",
    themeVariables: {
      primaryColor: "#e9f1ff", primaryTextColor: "#182844", primaryBorderColor: "#547ab3",
      lineColor: "#435e81", secondaryColor: "#dff5ef", tertiaryColor: "#fdf0d8",
    },
  });
  return mermaid;
}

let runtime: ReturnType<typeof loadMermaid> | undefined;
let counter = 0;

/** Convert Mermaid's scoped theme CSS to presentation attributes on a detached SVG.
 *  Only the allowlisted properties survive the subsequent SVG sanitization. */
function flattenTheme(source: string): Media {
  if (source.length > 4 * 1024 * 1024) throw new Error("Mermaid 图表过大");
  const doc = new DOMParser().parseFromString(source, "image/svg+xml");
  if (doc.documentElement.localName !== "svg" || doc.querySelector("foreignObject, image, a, script")) {
    throw new Error("图表包含无法转换为静态 SVG 的标签");
  }
  for (const style of doc.querySelectorAll("style")) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(style.textContent ?? "");
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSStyleRule)) continue;
      const attrs = STYLE_ATTRS.filter(name => rule.style.getPropertyValue(name));
      if (!attrs.length) continue;
      for (const node of doc.querySelectorAll(rule.selectorText)) {
        for (const name of attrs) node.setAttribute(name, rule.style.getPropertyValue(name));
      }
    }
    style.remove();
  }
  return parseSvg(new XMLSerializer().serializeToString(doc.documentElement));
}

export async function renderMermaid(code: string): Promise<Media> {
  const source = code.trim();
  validate(source);
  const key = "mermaid:" + source;
  const cached = renderCache.get(key);
  if (cached) return cached;
  const mermaid = await (runtime ??= loadMermaid().catch(error => { runtime = undefined; throw error; }));
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;left:-10000px;top:0;width:1200px;pointer-events:none";
  host.setAttribute("aria-hidden", "true");
  document.body.appendChild(host);
  try {
    const { svg } = await mermaid.render(`slides-md-mermaid-${++counter}`, source, host);
    const media = flattenTheme(svg);
    renderCache.set(key, media);
    return media;
  } finally {
    host.remove();
  }
}
