import DOMPurify from "dompurify";
import type { Media } from "./media";

const TAGS = [
  "svg", "g", "path", "rect", "line", "circle", "ellipse", "polygon", "polyline", "text",
  "#text", "tspan", "title", "desc", "defs", "use", "clippath", "lineargradient", "radialgradient", "stop", "marker",
];
export const STYLE_ATTRS = [
  "color", "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity",
  "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit",
  "clip-path", "clip-rule", "opacity", "font-size", "font-family", "font-style", "font-weight",
  "text-anchor", "dominant-baseline", "stop-color", "stop-opacity", "marker-end", "marker-start",
  "alignment-baseline", "letter-spacing", "text-decoration", "paint-order",
];
const ATTRS = [
  "id", "xmlns", "xmlns:xlink", "viewbox", "preserveaspectratio", "href", "xlink:href", "style",
  "x", "y", "dx", "dy", "x1", "y1", "x2", "y2", "width", "height", "cx", "cy", "r", "rx", "ry",
  "transform", "d", "points", "offset", "gradientunits", "gradienttransform", "spreadmethod",
  "markerwidth", "markerheight", "orient", "refx", "refy", ...STYLE_ATTRS,
];
const LOCAL_ID = /^#[\w:.-]+$/;
const LOCAL_URL = /^url\(\s*["']?#[\w:.-]+["']?\s*\)$/i;
const PLAIN_STYLE = /^[a-zA-Z0-9#.,%+ '"\s_-]+$/;
const COLOR_FUNCTION = /^(?:rgb|hsl)a?\([\d\s.%+,-]+\)$/i;

function cleanAttributes(element: Element): void {
  // Convert presentation styles into plain attributes for Office. Reject external references.
  const style = (element as SVGElement).style;
  if (style) {
    for (const attr of STYLE_ATTRS) {
      const value = style.getPropertyValue(attr);
      if (value) element.setAttribute(attr, value);
    }
  }
  element.removeAttribute("style");
  for (const { name, value } of Array.from(element.attributes)) {
    if ((name === "href" || name === "xlink:href") && !LOCAL_ID.test(value)) {
      element.removeAttribute(name);
    } else if (STYLE_ATTRS.includes(name) &&
      !PLAIN_STYLE.test(value) && !LOCAL_URL.test(value) && !COLOR_FUNCTION.test(value)) {
      element.removeAttribute(name);
    }
  }
}

const POINTS: Record<string, number> = {
  px: 0.75, pt: 1, pc: 12, in: 72, mm: 72 / 25.4, cm: 72 / 2.54, bp: 1,
};

function points(length: string | null): number {
  const match = length?.trim().match(/^(\d*\.?\d+)(px|pt|pc|in|mm|cm|bp)?$/i);
  return match ? Number(match[1]) * POINTS[match[2]?.toLowerCase() || "px"] : 0;
}

/** Keep only portable SVG geometry, never mount the source in the document. */
export function parseSvg(source: string): Media {
  if (!source || source.length > 4 * 1024 * 1024 || /<!ENTITY/i.test(source)) {
    throw new Error("SVG 图形为空、过大或不受支持");
  }
  const fragment = DOMPurify.sanitize(source, {
    RETURN_DOM_FRAGMENT: true, ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRS,
    ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, KEEP_CONTENT: false,
  });
  const svg = fragment?.firstElementChild;
  if (!svg || svg.localName !== "svg" || svg.namespaceURI !== "http://www.w3.org/2000/svg" ||
      !svg.querySelector("path,rect,line,circle,ellipse,polygon,polyline,text")) {
    throw new Error("找不到可显示的 SVG 图形");
  }
  cleanAttributes(svg);
  svg.querySelectorAll("*").forEach(cleanAttributes);
  const box = (svg.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0;
  let widthPt = points(svg.getAttribute("width"));
  let heightPt = points(svg.getAttribute("height"));
  if (hasBox) {
    widthPt ||= heightPt ? heightPt * box[2] / box[3] : box[2] * 0.75;
    heightPt ||= widthPt * box[3] / box[2];
  }
  if (![widthPt, heightPt].every(n => n > 0 && n <= 16_384)) throw new Error("SVG 图形尺寸无效");
  if (!hasBox) svg.setAttribute("viewBox", `0 0 ${widthPt / 0.75} ${heightPt / 0.75}`);
  svg.setAttribute("width", `${widthPt}pt`);
  svg.setAttribute("height", `${heightPt}pt`);
  return { kind: "svg", data: new XMLSerializer().serializeToString(svg), widthPt, heightPt };
}
