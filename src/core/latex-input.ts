import { inlineMathAt, displayMathAt } from "./sections";

const HEADINGS: Record<string, number> = {
  title: 1, chapter: 1, section: 1, subsection: 2, subsubsection: 3, paragraph: 4,
  frametitle: 1, framesubtitle: 2,
};
const MARKERS: Record<string, string> = {
  textbf: "**", textit: "*", emph: "*", underline: "++", sout: "~~", alert: "**",
};

function groupAt(text: string, at: number): { value: string; end: number } | undefined {
  if (text[at] !== "{") return;
  let depth = 1;
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return { value: text.slice(at + 1, i), end: i + 1 };
  }
}

function ticks(text: string, min = 1): string {
  const length = (text.match(/`+/g) ?? []).reduce((n, t) => Math.max(n, t.length + 1), min);
  return "`".repeat(length);
}

/** Convert only rectangular, simple tables. Preserve complex constructs for source fallback. */
function simpleTable(body: string, columns: string): string | undefined {
  if (/\\(?:multi(?:row|column)|begin|end|cline)\b/.test(body)) return;
  const align = columns.replace(/[\s|]/g, "").split("");
  if (!align.length) return;
  const rows = body.replace(/\\(?:hline|toprule|midrule|bottomrule)\b/g, "")
    .split(/\\\\/).map(row => row.trim()).filter(Boolean)
    .map(row => row.split(/(?<!\\)&/).map(cell => inline(cell.trim().replace(/\s*\n\s*/g, " ")).replace(/\|/g, "\\|")));
  if (!rows.length || rows.some(row => row.length !== align.length)) return;
  rows.splice(1, 0, align.map(column => column === "c" ? ":---:" : column === "r" ? "---:" : ":---"));
  return rows.map(row => "| " + row.join(" | ") + " |").join("\n");
}

/** Keep code spans and TeX math opaque while translating complete text commands. */
function inline(src: string, depth = 0): string {
  if (depth > 16 || !src.includes("\\")) return src;
  let out = "";
  for (let i = 0; i < src.length;) {
    const char = src[i];
    if (char === "`") {
      const close = /^`+/.exec(src.slice(i))![0];
      const end = src.indexOf(close, i + close.length);
      if (end < 0) return out + src.slice(i);
      out += src.slice(i, end + close.length);
      i = end + close.length;
      continue;
    }
    const math = inlineMathAt(src, i);
    if (math) { out += src.slice(i, math.end); i = math.end; continue; }
    if (char === "\\" && src[i + 1] === "\\") {
      // Retain Markdown escapes and UNC paths. A trailing TeX line break is
      // already followed by the physical newline that starts the next line.
      out += i + 2 === src.length ? "  " : /\s/.test(src[i + 2]) ? "[br]" : "\\\\";
      i += 2;
      continue;
    }
    if (char === "\\" && src[i + 1] === "$") { out += "\\$"; i += 2; continue; }
    if (char !== "\\") { out += char; i++; continue; }
    const match = /^\\(textbf|textit|texttt|underline|emph|sout|alert|href|url|includegraphics)(?:\[[^\]]*\])?\s*/.exec(src.slice(i));
    const arg = match && groupAt(src, i + match[0].length);
    if (match && !arg && src[i + match[0].length] === "{") return out + src.slice(i);
    if (!match || !arg) { out += char; i++; continue; }
    const name = match[1];
    const value = arg.value;
    if (name === "texttt") {
      const fence = ticks(value);
      out += `${fence} ${value} ${fence}`;
    } else if (MARKERS[name]) {
      out += MARKERS[name] + inline(value, depth + 1) + MARKERS[name];
    } else {
      const title = name === "href" ? groupAt(src, arg.end) : undefined;
      const safeAddress = /^https:\/\/[^\s<>"\\]+$/i.test(value);
      if (!safeAddress || (name === "href" && !title)) {
        out += src.slice(i, arg.end);
      } else if (name === "includegraphics") {
        out += `![](<${value}>)`;
      } else if (title) {
        out += `[${inline(title.value, depth + 1)}](<${value}>)`;
        i = title.end;
        continue;
      } else {
        out += `<${value}>`;
      }
    }
    i = arg.end;
  }
  return out;
}

/**
 * Map a bounded LaTeX/Beamer text subset into Markdown before tokenization.
 * The editor, slide mapping and persisted source always keep the original input.
 */
export function normalizeLatexInput(src: string, originalRows?: number[]): string {
  if (!src.includes("\\")) return src;
  const lines = src.split(/\r\n?|\n/);
  const output: string[] = [];
  let row = 0;
  // Preserve page-relative source lines for diagnostics even when TeX
  // wrappers disappear or a single command expands to several Markdown rows.
  function append(...parts: string[]) {
    if (originalRows) {
      for (const part of parts) {
        originalRows.push(row);
        for (const _ of part.matchAll(/\n/g)) originalRows.push(row);
      }
    }
    output.push(...parts);
  }
  const lists: { kind: string; index: number }[] = [];
  let fence = "";
  const lineAt = (index: number) => lines[index].trim();
  let quoteDepth = 0;
  let frameBody = false;
  let preamble = false;
  for (let i = 0; i < lines.length; i++) {
    row = i;
    const line = frameBody && !fence ? lines[i].trimStart() : lines[i];
    const text = line.trim();
    if (fence) {
      append(line);
      if (fence && text.startsWith(fence) && !text.split(fence[0]).join("")) fence = "";
      continue;
    }
    fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? "";
    if (fence || (!lists.length && /^(?: {4}|\t)/.test(line))) { append(line); continue; }
    const math = displayMathAt(i, lines.length, lineAt);
    const columns = /^\\begin\{tabular\}\s*\{([lcr|\s]+)\}$/.exec(text);
    if (columns && math) {
      const end = math.last;
      if (end > i && lineAt(end) === "\\end{tabular}") {
        const table = simpleTable(lines.slice(i + 1, end).join("\n"), columns[1]);
        if (table) {
          append("", table, "");
          i = end;
          continue;
        }
      }
    }
    const raw = /^\\begin\{(verbatim\*?|tikzpicture)\}(?:\[[^\]]*\])?$/.exec(text);
    if (raw && math) {
      const tikz = raw[1] === "tikzpicture";
      const close = "\\end{" + raw[1] + "}";
      const end = math.last;
      if (lineAt(end) !== close) { append(line); continue; }
      const code = tikz ? lines.slice(i, end + 1) : lines.slice(i + 1, end);
      const delimiter = ticks(code.join("\n"), 3);
      append(delimiter + (tikz ? "tikz" : ""), code.join("\n"), delimiter);
      i = end;
      continue;
    }
    if (/^\\documentclass(?:\[[^\]]*\])?\{[^}]+\}$/.test(text)) { preamble = true; continue; }
    if (preamble && /^\\(?:usepackage|usetheme|usecolortheme)(?:\[[^\]]*\])?\{[^}]+\}$/.test(text)) continue;
    if (text === "\\begin{document}") { preamble = false; continue; }
    if (text === "\\end{frame}") { frameBody = false; continue; }
    if (/^\\(?:begin|end)\{(?:center|figure|table|abstract|document)\}(?:\[[^\]]*\])?$|^\\(?:maketitle|titlepage|centering)$/.test(text)) continue;
    const info = /^\\(caption|author|date|institute)\{(.*)\}$/.exec(text);
    if (info) { append(info[1] === "caption" ? "*" + inline(info[2]) + "*" : inline(info[2])); continue; }
    const block = /^\\begin\{(block|exampleblock|alertblock)\}\{(.*)\}$/.exec(text);
    if (block) {
      const tag = block[1] === "alertblock" ? "WARNING" : block[1] === "exampleblock" ? "TIP" : "NOTE";
      append("", "> [!" + tag + "]", "> **" + inline(block[2]) + "**");
      quoteDepth++;
      continue;
    }
    if (/^\\end\{(?:block|exampleblock|alertblock)\}$/.test(text)) {
      quoteDepth = Math.max(0, quoteDepth - 1);
      append("");
      continue;
    }
    const frame = /^\\begin\{frame\}(?:\[[^\]]*\])?\s*/.exec(text);
    if (frame) {
      frameBody = true;
      const title = groupAt(text, frame[0].length);
      const subtitle = title && groupAt(text, title.end);
      if (title) append("# " + inline(title.value));
      if (subtitle) append("## " + inline(subtitle.value));
      const rest = text.slice(subtitle?.end ?? title?.end ?? frame[0].length);
      if (rest) append(inline(rest));
      continue;
    }
    const heading = /^\\([a-z]+)\*?(?:\[[^\]]*\])?\s*/.exec(text);
    if (heading && Object.prototype.hasOwnProperty.call(HEADINGS, heading[1])) {
      const arg = groupAt(text, heading[0].length);
      if (arg && arg.end === text.length) {
        append("#".repeat(HEADINGS[heading[1]]) + " " + inline(arg.value));
        continue;
      }
    }
    const quote = /^\\(begin|end)\{(?:quote|quotation)\}$/.exec(text);
    if (quote) { quoteDepth = Math.max(0, quoteDepth + (quote[1] === "begin" ? 1 : -1)); continue; }
    const list = /^\\(begin|end)\{(itemize|enumerate)\}(?:\[[^\]]*\])?$/.exec(text);
    if (list) {
      if (list[1] === "begin") lists.push({ kind: list[2], index: 0 });
      else if (lists[lists.length - 1]?.kind === list[2]) lists.pop();
      else append(line);
      if (!lists.length) append("");
      continue;
    }
    if (math) {
      const prefix = "> ".repeat(quoteDepth) + "    ".repeat(lists.length);
      for (let j = i; j <= math.last; j++) {
        append(prefix + (frameBody || lists.length ? lines[j].trimStart() : lines[j]));
      }
      i = math.last;
      continue;
    }
    let content = line;
    if (lists.length) {
      const current = lists[lists.length - 1];
      const item = /^\\item(?:\[([^\]]*)\])?(?=\s|$)\s*/.exec(text);
      const indent = "    ".repeat(lists.length - 1);
      if (item) {
        const prefix = current.kind === "enumerate" ? `${++current.index}. ` : "- ";
        content = indent + prefix + (item[1] ? `**${item[1]}** ` : "") + text.slice(item[0].length);
      } else content = indent + "    " + text;
    }
    append("> ".repeat(quoteDepth) + inline(content));
  }
  return output.join("\n");
}
