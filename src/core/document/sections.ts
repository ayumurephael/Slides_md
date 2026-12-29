import { frontMatter, publicSource } from "./public-content";
export { frontMatter };

export interface SlideSection {
  index: number;
  title: string;
  startOffset: number;
  endOffset: number;
  /** Verbatim body, excluding the separator line. Do not trim indented code. */
  source: string;
}

// Only complete, standalone display blocks can protect page breaks. Text
// environments (document, frame, lists, etc.) still participate in pagination.
const ENVIRONMENTS = /^(?:equation|align|aligned|alignat|alignedat|flalign|gather|gathered|multline|split|eqnarray|displaymath|math|array|[bpBvV]?matrix|smallmatrix|cases|subarray|subequations|algorithm|algorithmic|tikzpicture|verbatim|tabular)\*?$/;

function mathDelimiter(line: string): [string, string] | undefined {
  if (line.startsWith("$$")) return ["$$", "$$"];
  if (line.startsWith("\\[")) return ["\\[", "\\]"];
  const env = /^\\begin\{([a-zA-Z]+\*?)\}/.exec(line);
  if (env && ENVIRONMENTS.test(env[1])) return [env[0], "\\end{" + env[1] + "}"];
}

function closingAt(line: string, close: string, start: number): number {
  for (let i = line.indexOf(close, start); i !== -1; i = line.indexOf(close, i + 1)) {
    let slash = i;
    while (slash > 0 && line[slash - 1] === "\\") slash--;
    if ((i - slash) % 2 === 0) return i;
  }
  return -1;
}

/** Keep editor navigation, LaTeX normalization and markdown-it on the same boundaries. */
export function displayMathAt(first: number, end: number, lineAt: (i: number) => string) {
  const initial = lineAt(first);
  const delimiters = mathDelimiter(initial);
  if (!delimiters) return;
  const [open, close] = delimiters;
  const literal = open.startsWith("\\begin{verbatim");
  let scanned = 0;
  for (let i = first; i < end; i++) {
    const line = i === first ? initial : lineAt(i);
    scanned += line.length + 1;
    // Bound speculation for an unfinished block during typing. The largest
    // supported standalone input (TikZ/algorithm) is 32 Ki UTF-16 units.
    if (scanned > 33_000) return;
    if (i > first && !literal && (/^(?:#{1,6}\s|\\begin\{frame\}|`{3,}|~{3,})/.test(line.trimStart()) ||
        open !== "$$" && line.trimStart().startsWith(open))) return;
    const pos = closingAt(line, close, i === first ? open.length : 0);
    if (pos < 0) continue;
    const stop = pos + close.length;
    const suffix = line.slice(stop).trim();
    if (suffix && !/^\([^\r\n()]+\)$/.test(suffix)) return;
    return { open, close, last: i, stop, tag: suffix.slice(1, -1) };
  }
}

/** Page names appear outside the editor in navigation, export and write prompts.
 * Never use an image destination as a label, even in an incomplete draft. */
function pageLabel(line: string): string {
  const prefix = line.slice(0, 256);
  const image = /!\[((?:\\.|[^\]\\])*)\](?:\(|\[)/.exec(prefix);
  const text = image
    ? prefix.slice(0, image.index) + (image[1].replace(/\\([\[\]\\])/g, "$1").trim() || "图片")
    : prefix;
  return text.replace(/(?:data:image\/|\\includegraphics\b).*/i, "图片")
    .trim().slice(0, 64).replace(/[\uD800-\uDBFF]$/, "");
}

// Chromium's String.split scans large two-byte data URLs byte by byte. Keep
// the editor LF hot path on native substring searches, preserving CR-only input.
export function sourceLines(source: string): string[] {
  if (source.length < 4096) return source.split(/\r\n?|\n/);
  const result: string[] = [];
  let start = 0, cr = source.indexOf("\r"), lf = source.indexOf("\n");
  while (cr >= 0 || lf >= 0) {
    const end = cr < 0 ? lf : lf < 0 ? cr : Math.min(cr, lf);
    result.push(source.slice(start, end));
    start = end + (cr === end && lf === end + 1 ? 2 : 1);
    if (cr === end) cr = source.indexOf("\r", start);
    if (lf >= 0 && lf < start) lf = source.indexOf("\n", start);
  }
  result.push(source.slice(start));
  return result;
}

/** One scanner for navigation, preview, source restoration and both write paths. */
export function parseSlideSections(md: string): SlideSection[] {
  const sections: SlideSection[] = [];
  let start = 0;
  let heading = "", firstLine = "";
  let fence: string | undefined;
  const metaEnd = frontMatter(md).length;
  let frameSeen = false;

  function push(end: number) {
    const source = md.slice(start, end);
    const index = sections.length;
    const title = pageLabel(heading || firstLine) || `未命名幻灯片 ${index + 1}`;
    sections.push({ index, title, startOffset: start, endOffset: end, source });
    heading = firstLine = "";
  }

  // Native LF splitting avoids constructing a RegExpMatchArray for every line
  // or matching the contents of large Base64 attachments on every keystroke.
  // A hidden heading or frame must never reach the outline or start a new
  // slide. Keep positions and editable bodies in original UTF-16 coordinates.
  const projection = publicSource(md);
  const lines = sourceLines(projection);
  const original = projection === md ? lines : sourceLines(md);
  const lineAt = (index: number) => lines[index].trim();
  let offset = 0, mathLast = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const position = offset;
    offset += original[i].length;
    if (offset < md.length) offset += md.startsWith("\r\n", offset) ? 2 : 1;
    if (position < metaEnd || i <= mathLast) continue;
    const content = line.trim();
    if (!firstLine && content && content !== "---") firstLine = content;
    if (fence) {
      if (content.startsWith(fence) && !content.split(fence[0]).join("")) fence = undefined;
      continue;
    }
    fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) continue;
    if (/^(?: {4}|\t)/.test(line)) continue;
    if (/^\\begin\{frame\}/.test(content)) {
      if (frameSeen || (heading && !md.slice(start, position).includes("\\documentclass"))) {
        push(position);
        start = position;
        firstLine = content;
      }
      frameSeen = true;
      heading = /^\\begin\{frame\}(?:\[[^\]]*\])?\{([^}]*)\}/.exec(content)?.[1] ?? "";
      continue;
    }
    const math = displayMathAt(i, lines.length, lineAt);
    if (math) {
      mathLast = math.last;
    } else if (content === "---") {
      push(position);
      start = offset;
      frameSeen = false;
    } else if (!heading) {
      heading = /^#{1,6}\s+(.+)/.exec(content.slice(0, 256))?.[1] ?? "";
      if (!heading) heading = /^\\frametitle\{([^}]*)\}/.exec(content)?.[1] ?? "";
    }
  }
  push(md.length);
  return sections;
}

export function activeSection(sections: SlideSection[], offset: number): SlideSection {
  let low = 0, high = sections.length;
  while (low + 1 < high) {
    const mid = (low + high) >> 1;
    if (sections[mid].startOffset <= offset) low = mid;
    else high = mid;
  }
  return sections[low];
}

export function inlineMathAt(src: string, pos: number, posMax = src.length) {
  const open = src.startsWith("\\(", pos) ? "\\(" : src.startsWith("\\[", pos) ? "\\[" :
    src.startsWith("$$", pos) ? "$$" : src[pos] === "$" ? "$" : "";
  if (!open || (open === "$" && /\s/.test(src[pos + 1] ?? ""))) return undefined;
  const start = pos + open.length;
  const close = open === "\\(" ? "\\)" : open === "\\[" ? "\\]" : open;
  for (let i = start; i < posMax && src[i] !== "\n"; i++) {
    if (open[0] === "\\" && src.startsWith(open, i)) return undefined;
    if (src.startsWith(close, i)) {
      if (i === start || i + close.length > posMax ||
        (open === "$" && (/\s/.test(src[i - 1]) || /\d/.test(src[i + 1] ?? "")))) return undefined;
      const latex = src.slice(start, i);
      // In "$10。$x$" the middle dollar starts the formula. Preserve "$10$元" and "$2x$".
      if (open === "$" && /^\d[\d,.]*(?:元|美元|美金)?[，。！？；：、]/.test(latex)) return undefined;
      return { latex, display: open === "$$" || open === "\\[", end: i + close.length };
    }
    if (src[i] === "\\") i++;
  }
  return undefined;
}
