import { mathjax } from "@mathjax/src/js/mathjax.js";
import { MathJaxNewcmFont } from "@mathjax/mathjax-newcm-font/js/svg.js";
import { MathJaxMhchemFontExtension } from "@mathjax/mathjax-mhchem-font-extension/js/svg.js";
import { TeX } from "@mathjax/src/js/input/tex.js";
import { SVG } from "@mathjax/src/js/output/svg.js";
import { liteAdaptor } from "@mathjax/src/js/adaptors/liteAdaptor.js";
import type { LiteElement } from "@mathjax/src/js/adaptors/lite/Element.js";
import { RegisterHTMLHandler } from "@mathjax/src/js/handlers/html.js";
import "@mathjax/src/js/input/tex/ams/AmsConfiguration.js";
import "@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js";
import "@mathjax/src/js/input/tex/braket/BraketConfiguration.js";
import "@mathjax/src/js/input/tex/cancel/CancelConfiguration.js";
import "@mathjax/src/js/input/tex/color/ColorConfiguration.js";
import "@mathjax/src/js/input/tex/physics/PhysicsConfiguration.js";
import "@mathjax/src/js/input/tex/units/UnitsConfiguration.js";
import "@mathjax/src/js/input/tex/mhchem/MhchemConfiguration.js";
import "@mathjax/src/js/input/tex/newcommand/NewcommandConfiguration.js";
import type { Media } from "./media";
import { inlineEquationTags } from "../document/equation-references";
import { loadGlyphs } from "./math-fonts";

mathjax.asyncLoad = loadGlyphs;
MathJaxNewcmFont.addExtension(MathJaxMhchemFontExtension);
const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

const SHAPES = new Set(["svg", "g", "path", "rect", "line", "polygon", "polyline", "circle", "ellipse", "text"]);
const ATTRIBUTES = new Set([
  "xmlns", "viewBox", "transform", "d", "width", "height", "x", "y", "x1", "y1", "x2", "y2",
  "cx", "cy", "r", "rx", "ry", "points", "fill", "stroke", "stroke-width", "stroke-linecap",
  "stroke-dasharray", "stroke-linejoin", "font-size", "font-family", "font-style", "font-weight",
]);

/** Remove MathJax metadata and keep only self-contained drawing primitives. */
function normalize(node: LiteElement, color: string): void {
  if (!SHAPES.has(node.kind)) throw new Error("公式包含不支持的图形元素");
  for (const { name, value } of adaptor.allAttributes(node)) {
    if (!ATTRIBUTES.has(name)) {
      adaptor.removeAttribute(node, name);
    } else if (name === "stroke" || name === "fill") {
      if (value === "currentColor") adaptor.setAttribute(node, name, color);
      else if (!/^(?:#[0-9a-f]{3,8}|[a-z]+)$/i.test(value)) throw new Error("公式颜色格式不受支持");
    }
  }
  for (const child of node.children) {
    if ("children" in child) normalize(child, color);
  }
}

export async function typeset(latex: string, display: boolean, fontSize: number, color: string): Promise<Media> {
  // A fresh input jax isolates local commands, colors and labels. Keep HTML,
  // autoload and require disabled and cap macro expansion per formula.
  const input = new TeX({
    packages: ["base", "ams", "boldsymbol", "physics", "braket", "cancel", "color", "units", "mhchem", "newcommand"],
    maxBuffer: 8192,
    maxMacros: 1000,
    formatError: () => { throw new Error("公式语法错误或包含不支持的命令"); },
  });
  const output = new SVG({ fontCache: "none" });
  const doc = mathjax.document("", { InputJax: input, OutputJax: output });
  const [svg] = adaptor.tags(await doc.convertPromise(inlineEquationTags(latex), { display }), "svg");
  const viewBox = svg && adaptor.getAttribute(svg, "viewBox");
  const [x, y, width, height] = String(viewBox).split(/\s+/).map(Number);
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new Error("无法确定公式尺寸");
  }
  // MathJax uses 1000 units per em with the baseline at y=0. Leave room for ink overhang.
  const pad = 35;
  const unit = fontSize / 1000;
  const widthPt = (width + 2 * pad) * unit;
  const heightPt = (height + 2 * pad) * unit;
  const depthPt = Math.max(0, Math.min(heightPt, (height + y + pad) * unit));
  if (Math.max(widthPt, heightPt) > 8192) throw new Error("公式尺寸过大");
  normalize(svg, color);
  adaptor.setAttribute(svg, "viewBox", [x - pad, y - pad, width + 2 * pad, height + 2 * pad].join(" "));
  adaptor.setAttribute(svg, "width", `${widthPt.toFixed(4)}pt`);
  adaptor.setAttribute(svg, "height", `${heightPt.toFixed(4)}pt`);
  const data = adaptor.serializeXML(svg);
  if (data.length > 4 * 1024 * 1024) throw new Error("公式过于复杂");
  return { kind: "svg", data, widthPt, heightPt, depthPt };
}
