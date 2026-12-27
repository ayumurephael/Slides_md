import type { Drawing, Span } from "../office/contract";
import type { RenderOptions } from "../types/ir";
import { parseSlideSections } from "./sections";
import { derivePages } from "./document-references";
import { slideTheme } from "./slide-theme";
import { playerDocument } from "./html-player";
import { parsePage } from "./markdown-parser";
import { layoutPage, renderers } from "./layout-engine";
import { pageSize } from "./workspace";

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const color = (value: string) => /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value) ? value : "#222222";

function richText(s: Span): string {
  const font = s.font.replace(/[^\p{L}\p{M}\p{N} ._()-]/gu, "");
  const decoration = [s.underline && "underline", s.strikethrough && "line-through"].filter(Boolean).join(" ");
  const style = `font:${s.italic ? "italic" : "normal"} ${s.bold ? "700" : "400"} ${s.size}px/1.4 "${font}",sans-serif;color:${color(s.color)};text-decoration:${decoration || "none"}`;
  const text = `<span style="${escape(style)}">${escape(s.text)}</span>`;
  return s.href && /^(?:https?:\/\/|mailto:)/i.test(s.href)
    ? `<a href="${escape(s.href)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text;
}

function content(item: Drawing) {
  const style = `left:${item.left}px;top:${item.top}px;width:${item.width}px;height:${item.height}px`;
  if (item.type === "rect") return `<div aria-hidden="true" style="${style};background:${color(item.fill)}"></div>`;
  if (item.type === "text") return `<div style="${style}">${item.spans.map(richText).join("")}</div>`;
  const { data, kind } = item.media;
  const src = kind === "svg" ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(data) :
    "data:image/png;base64," + data;
  return `<img style="${style}" src="${escape(src)}" alt="${escape(item.alt)}">`;
}

// Existing media jobs may already be running when the author changes pages.
// Stop scheduling more work from that revision. Offline previews still lay
// out local images, the local math engine and text via the usual fallbacks.
function previewRenderers(signal: AbortSignal): typeof renderers {
  function check(remote = false) {
    signal.throwIfAborted();
    if (remote && navigator.onLine === false) throw new Error("网络不可用");
  }
  return {
    measure(span) { check(); return renderers.measure(span); },
    math(...args) { check(); return renderers.math(...args); },
    algorithm(...args) { check(); return renderers.algorithm(...args); },
    mermaid(code) { check(); return renderers.mermaid(code); },
    image(url) { check(!/^data:/i.test(url)); return renderers.image(url); },
    tikz(code) { check(true); return renderers.tikz(code); },
  };
}

/** Static drawing markup only. No player, raw Markdown, or inline SVG DOM. */
export async function buildSlideHTML(
  source: string, options: RenderOptions, size = pageSize(options), signal?: AbortSignal
) {
  signal?.throwIfAborted();
  const tools = signal ? previewRenderers(signal) : renderers;
  const layout = await layoutPage(parsePage(source).elements, options, size, [], tools);
  signal?.throwIfAborted();
  const bottom = layout.items.reduce((h, el) => Math.max(h, el.top + el.height), 0);
  const exportScale = bottom > size.height ? (size.height - 20) / bottom : 1;
  return { html: layout.items.map(content).join(""), warnings: layout.warnings, exportScale };
}

/** The exported deck contains no CDN references, source files, or runtime typesetters. */
export async function buildHTML(md: string, options: RenderOptions) {
  const pages = derivePages(parseSlideSections(md));
  const size = pageSize(options);
  const html: string[] = [];
  const warnings: string[] = [];
  for (const page of pages) {
    const slide = await buildSlideHTML(page.source, options, size);
    if (slide.warnings.length) warnings.push(`第 ${page.index + 1} 页：${slide.warnings.join("，")}`);
    html.push(`<section hidden aria-label="${escape(page.title)}"><article style="transform:scale(${slide.exportScale})">${slide.html}</article></section>`);
  }
  const document = playerDocument(escape(pages[0].title), html, size, color(slideTheme(options).paper));
  return { document, warnings };
}

export async function downloadHTML(md: string, options: RenderOptions) {
  const deck = await buildHTML(md, options);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([deck.document], { type: "text/html;charset=utf-8" }));
  link.download = "Slides-MD.html";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
  return deck.warnings;
}
