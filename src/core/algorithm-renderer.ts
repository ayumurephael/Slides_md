import katex from "katex";
import { encodeCanvas, type Media, rasterScale, renderCache } from "./media";
import { getRenderScale } from "./render-config";

const COMMANDS = new Map([
  ["If", "if"], ["ElsIf", "else if"], ["Else", "else"], ["EndIf", "end if"],
  ["For", "for"], ["ForAll", "for all"], ["EndFor", "end for"],
  ["While", "while"], ["EndWhile", "end while"], ["Repeat", "repeat"], ["Until", "until"],
  ["Function", "function"], ["EndFunction", "end function"],
  ["Procedure", "procedure"], ["EndProcedure", "end procedure"],
  ["Require", "Require:"], ["Ensure", "Ensure:"], ["Return", "return"], ["State", ""],
]);

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Only literal markup generated here and untrusted-mode KaTeX reach the capture surface. */
function formatInline(text: string): string {
  const pattern = /\$([^$\n]+)\$|\\(textbf|textit|texttt|Comment)\{([^{}]*)\}|\\(?:gets|leftarrow)\b/g;
  let html = "";
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    html += escapeText(text.slice(start, match.index));
    start = match.index! + match[0].length;
    if (match[1]) {
      html += katex.renderToString(match[1].trim(), {
        output: "html", trust: false, throwOnError: false, strict: false, maxSize: 50, maxExpand: 500,
      });
    } else {
      const content = escapeText(match[3] ?? "");
      switch (match[2]) {
        case "textbf": html += `<b>${content}</b>`; break;
        case "textit": html += `<i>${content}</i>`; break;
        case "texttt": html += `<code>${content}</code>`; break;
        case "Comment": html += `<i style="color:#536579">▷ ${content}</i>`; break;
        default: html += "←";
      }
    }
  }
  return html + escapeText(text.slice(start));
}

function keyword(value: string): string {
  return value ? `<b style="color:#154c91">${value}</b>` : "";
}

function statement(command: string, args: string): string {
  const label = keyword(COMMANDS.get(command) ?? "");
  const name = /^(?:Function|Procedure)$/.test(command) && args.match(/^\{([^{}]*)}\s*\{(.*)}$/);
  if (name) return `${label} <span style="color:#794982">${escapeText(name[1])}</span>(${formatInline(name[2])})`;
  const suffix = /^(If|ElsIf)$/.test(command) ? "then" : /^(For|ForAll|While)$/.test(command) ? "do" : "";
  const body = formatInline(command && command !== "State" ? args.replace(/^\{(.*)}$/, "$1") : args);
  return [label, body, keyword(suffix)].filter(Boolean).join(" ");
}

export function formatAlgorithm(code: string): string {
  if (!code.trim() || code.length > 32_768) throw new Error("伪代码为空或过长");
  const lines = code.replace(/\\(?:begin|end)\{algorithm(?:ic)?\}(?:\[[^\]\n]*\])?/g, "").split(/\r?\n/);
  const rows: string[] = [];
  let indent = 0;
  let caption = "";
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const title = line.match(/^\\caption\{(.*)}$/);
    if (title) {
      caption = `<div style="border-bottom:1px solid #bbcad8;padding-bottom:6px;margin-bottom:8px"><b>Algorithm</b> ${formatInline(title[1])}</div>`;
      continue;
    }
    const prefix = line.match(/^\\([a-zA-Z]+)\s*/);
    const command = prefix && COMMANDS.has(prefix[1]) ? prefix[1] : "";
    if (/^(End|Else|ElsIf|Until)/.test(command)) indent = Math.max(0, indent - 1);
    const html = statement(command, command && prefix ? line.slice(prefix[0].length) : line);
    rows.push(`<div style="display:flex"><span style="width:2em;text-align:right;color:#65758a;margin-right:0.9em">${rows.length + 1}</span><span style="padding-left:${indent * 1.2}em">${html}</span></div>`);
    if (/^(If|ElsIf|Else|For|ForAll|While|Repeat|Function|Procedure)$/.test(command)) indent++;
    if (indent > 32 || rows.length > 250) throw new Error("伪代码层级过深或行数过多");
  }
  if (!rows.length) throw new Error("伪代码没有可渲染的语句");
  return caption + rows.join("");
}

export async function renderAlgorithm(code: string, fontSize = 16): Promise<Media> {
  if (!Number.isFinite(fontSize) || fontSize <= 0 || fontSize > 256) throw new Error("伪代码字号无效");
  const requested = getRenderScale();
  const key = `algorithm:${fontSize}:${requested}:${code}`;
  const cached = renderCache.get(key);
  if (cached) return cached;
  const html = formatAlgorithm(code);
  const { default: html2canvas } = await import("html2canvas");
  const container = document.createElement("div");
  container.style.cssText = `position:absolute;left:-10000px;top:0;width:max-content;max-width:900px;
    overflow-wrap:anywhere;padding:14px 20px;background:white;color:#182839;border:1px solid #bbcad8;
    font:${fontSize}pt/1.7 'Segoe UI','Microsoft YaHei',sans-serif;`;
  container.setAttribute("aria-hidden", "true");
  container.innerHTML = html;
  document.body.appendChild(container);
  try {
    container.getBoundingClientRect(); // trigger layout before awaiting actually used fonts
    await document.fonts.ready;
    const width = Math.max(container.offsetWidth, container.scrollWidth);
    const height = Math.max(container.offsetHeight, container.scrollHeight);
    const canvas = await html2canvas(container, {
      backgroundColor: "#fff", logging: false, allowTaint: false, width, height,
      scale: rasterScale(width, height, requested),
    });
    const result: Media = { kind: "png", data: encodeCanvas(canvas), widthPt: width * 0.75, heightPt: height * 0.75 };
    renderCache.set(key, result);
    return result;
  } finally {
    container.remove();
  }
}
