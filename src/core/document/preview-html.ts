import katex from "katex";
import type { InlineRun, SlideElement } from "../../types/ir";

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function math(latex: string, displayMode = false): string {
  try {
    return katex.renderToString(latex, {
      displayMode, trust: false, maxExpand: 500, maxSize: 20, strict: "ignore",
      output: "htmlAndMathml", throwOnError: true,
    });
  } catch {
    return `<code data-math="${displayMode ? "block" : "inline"}" title="正在尝试矢量排版">${escape(latex)}</code>`;
  }
}

function image(src: string, alt: string, widthPx?: number) {
  if (!/^https:\/\/|^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(src)) return escape(alt || "图片");
  const width = widthPx && Number.isInteger(widthPx) ? ' width="' + widthPx + '"' : "";
  return `<img loading="lazy" referrerpolicy="no-referrer" src="${escape(src)}" alt="${escape(alt)}"${width}>`;
}

function inline(runs: InlineRun[]): string {
  return runs.map(run => {
    switch (run.type) {
      case "text": {
        let html = escape(run.text).replace(/\n/g, "<br>");
        if (run.bold) html = `<strong>${html}</strong>`;
        if (run.italic) html = `<em>${html}</em>`;
        if (run.underline) html = `<u>${html}</u>`;
        if (run.strikethrough) html = `<s>${html}</s>`;
        if (run.highlight) html = "<mark>" + html + "</mark>";
        if (run.script) html = "<" + run.script + ">" + html + "</" + run.script + ">";
        return html;
      }
      case "explicit_break": return "<br>";
      case "link": return /^(?:https?:\/\/|mailto:)/i.test(run.href)
        ? `<a href="${escape(run.href)}" target="_blank" rel="noopener noreferrer">${escape(run.text)}</a>`
        : escape(run.text);
      case "inline_math": return math(run.latex, run.displayMode);
      case "inline_image": return image(run.src, run.alt, run.widthPx);
      case "inline_code": return `<code>${escape(run.code)}</code>`;
    }
  }).join("");
}

/** Render the same typed document as the slide builder. Raw HTML never enters the DOM. */
export function previewHTML(elements: SlideElement[]): string {
  return elements.map(el => {
    switch (el.type) {
      case "heading": return `<h${el.level}>${inline(el.runs)}</h${el.level}>`;
      case "paragraph": return `<p>${inline(el.runs)}</p>`;
      case "blockquote": return `<blockquote>${previewHTML(el.elements)}</blockquote>`;
      case "admonition": return `<blockquote class="admonition ${el.admonitionType}"><strong>${el.admonitionType}</strong>${previewHTML(el.elements)}</blockquote>`;
      case "task_list":
      case "list": {
        const ordered = el.type === "list" && el.ordered;
        const tag = ordered ? "ol" : "ul";
        const attr = ordered ? ` start="${el.start ?? 1}"` : el.type === "task_list" ? ' class="task-list"' : "";
        return `<${tag}${attr}>` + el.items.map(item => {
          const prefix = "checked" in item ? item.checked ? "☑ " : "☐ " : "";
          const blocks = item.blocks ?? (item.children ? [item.children] : []);
          return `<li>${prefix}${inline(item.runs)}${previewHTML(blocks)}</li>`;
        }).join("") + `</${tag}>`;
      }
      case "image": return image(el.src, el.alt, el.widthPx);
      case "block_math": return `<div class="math-block">${math(el.latex, true)}</div>`;
      case "tikz":
      case "algorithm":
      case "code_block": {
        const lang = el.type === "code_block" ? el.language.trim().toLowerCase() : "";
        const attr = lang === "mermaid" ? " data-mermaid" : lang === "chart" ? " data-chart" : "";
        return `<pre${attr}><code>${escape(el.code)}</code></pre>`;
      }
      case "table": {
        const row = (cells: InlineRun[][], tag: "th" | "td") =>
          "<tr>" + cells.map((cell, i) => {
            const align = el.aligns?.[i];
            const style = align === "left" || align === "center" || align === "right"
              ? ' style="text-align:' + align + '"' : "";
            return `<${tag}${style}>${inline(cell)}</${tag}>`;
          }).join("") + "</tr>";
        return `<table><thead>${row(el.headers, "th")}</thead><tbody>${el.rows.map(r => row(r, "td")).join("")}</tbody></table>`;
      }
    }
  }).join("");
}
