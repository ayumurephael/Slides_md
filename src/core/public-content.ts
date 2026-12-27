// Source remains the author's property. Project only public text for titles,
// references and rendering, retaining all line breaks (including CRLF).
export type PrivateMarker = { line: number; offset: number; message: string; blocking: boolean };

// Recognize a leading metadata mapping without evaluating YAML. A likely
// mapping with no closing delimiter is private until its author fixes it.
function metadata(md: string) {
  const opening = /^(?:\uFEFF)?---[ \t]*(?:\r\n?|\n)(?:[ \t]*(?:#[^\r\n]*)?(?:\r\n?|\n))*(?=[ \t]*(?:[\p{L}\p{N}_.-]+|"[^"\r\n]+"|'[^'\r\n]+')[ \t]*:(?!\/\/))/u.exec(md);
  if (!opening) return { value: "", closed: true };
  const delimiter = /^(?:---|\.\.\.)[ \t]*(?:\r\n?|\n|$)/gm;
  delimiter.lastIndex = opening[0].length;
  const end = delimiter.exec(md);
  return { value: end ? md.slice(0, end.index + end[0].length) : md, closed: !!end };
}

export function frontMatter(md: string) {
  return metadata(md).value;
}

function percentComment(line: string, i: number, tex: boolean) {
  // Keep encoded paths, percentages (including 50 %) and ordinary modulo
  // expressions outside TeX. TeX itself requires a backslash for literal %.
  if (/^[a-fA-F0-9]{2}/.test(line.slice(i + 1)) && /(?:https?:\/\/|\]\()[^\s)]*$/.test(line.slice(0, i))) return false;
  if (tex) return true;
  let before = i - 1;
  while (before >= 0 && /\s/.test(line[before])) before--;
  if (before < 0) return true;
  if (/\d/.test(line[before])) return false;
  return !/^\s*(?:\d|[|）)])/u.test(line.slice(i + 1));
}

export function publicSource(source: string, notices?: PrivateMarker[]): string {
  const { value: meta, closed } = metadata(source);
  if (!closed) {
    notices?.push({ line: 1, offset: 0, message: "稿首元数据未闭合，请在正文之前单独一行补上 ---。", blocking: true });
    return source.replace(/[^\r\n]+/g, "");
  }
  if (!source.includes("<!--") && !source.includes("%") && !source.includes("\\note") &&
      !source.includes("\\begin{note") && !source.includes("\\begin{comment}")) return source;
  const fragments = source.slice(meta.length).split(/(\r\n?|\n)/);
  let lineNumber = meta.split(/\r\n?|\n/).length;
  let offset = meta.length;
  let hidden: { end: string; marker: PrivateMarker; depth: number; pending?: boolean } | undefined;
  let fence = "", language = "", verbatim = "", frame = false, tex = false;
  function mark(message: string, position: number) {
    const marker = { line: lineNumber, offset: offset + position, message, blocking: false };
    notices?.push(marker);
    return marker;
  }

  function process(line: string) {
    const body = line.replace(/^(?: {0,3}>[ \t]?)+/, "");
    const text = body.trim();
    if (!hidden) {
      if (fence) {
        if (text.startsWith(fence) && /^(?:`+|~+)$/.test(text)) {
          fence = language = "";
          return line;
        }
        if (language === "mermaid" && /^%%(?!\s*\{)/.test(text)) {
          mark("已从成稿中省略 Mermaid 注释。", line.indexOf("%"));
          return "";
        }
        if (!/^(?:tikz|algorithm|pseudocode)$/.test(language)) return line;
      } else {
        if (verbatim) {
          if (text.includes(verbatim)) verbatim = "";
          return line;
        }
        const start = /^\\begin\{(verbatim\*?)\}/.exec(text);
        if (start) {
          const end = "\\end{" + start[1] + "}";
          if (!text.includes(end)) verbatim = end;
          return line;
        }
        if (/^\\(?:documentclass\b|begin\{document\})/.test(text)) tex = true;
        if (/^\\begin\{frame\}/.test(text)) frame = true;
        if (/^\\end\{frame\}/.test(text)) frame = false;
        if (/^\\end\{document\}/.test(text)) tex = false;
        const opening = /^ {0,3}(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})\s*(\S*)/.exec(frame ? text : body);
        if (opening) {
          fence = opening[1];
          language = opening[2].toLowerCase();
          return line;
        }
        if (!tex && !frame && /^(?: {4}|\t)/.test(body)) return line;
      }
    }

    if (!hidden && !line.includes("%") && !line.includes("<!--") && !line.includes("\\note") &&
        !line.includes("\\begin{note") && !line.includes("\\begin{comment}")) return line;
    let result = "", start = 0;
    // TeX comments also apply in display math and diagram source. In prose
    // keep literal percentages (97%), percent-encoded URLs and inline code.
    const latex = tex || frame || !!fence || /^(?:\\[a-zA-Z]+(?:\*?\{|\[)|\$\$|\\\[)/.test(text);
    for (let i = 0; i < line.length;) {
      if (hidden) {
        if (hidden.pending) {
          if (/\s/.test(line[i])) { i++; continue; }
          if (line[i] === "%") return result;
          if (line[i] !== "{") {
            hidden.marker.message = "备注格式不完整，请使用 \\note{…} 或在代码块中展示示例。";
            hidden.marker.blocking = true;
            return result;
          }
          hidden.pending = false;
          hidden.depth = 1;
          i++;
          continue;
        }
        if (hidden.depth) {
          if (line[i] === "\\") { i += 2; continue; }
          if (line[i] === "%") return result;
          if (line[i] === "{") hidden.depth++;
          if (line[i++] !== "}" || --hidden.depth) continue;
        } else {
          const end = line.indexOf(hidden.end, i);
          if (end < 0) return result;
          i = end + hidden.end.length;
        }
        start = i;
        hidden = undefined;
        continue;
      }
      if (line[i] === "`") {
        const ticks = /^`+/.exec(line.slice(i))![0];
        i += ticks.length;
        const end = line.indexOf(ticks, i);
        if (end !== -1) i = end + ticks.length;
        continue;
      }
      if (line.startsWith("<!--", i)) {
        result += line.slice(start, i);
        hidden = { end: "-->", depth: 0, marker: mark("已从成稿中省略 Markdown 注释。", i) };
        i += 4;
        continue;
      }
      if (line[i] === "\\") {
        const literal = /^\\verb\*?([^a-zA-Z\s])/.exec(line.slice(i));
        if (literal) {
          const end = line.indexOf(literal[1], i + literal[0].length);
          if (end >= 0) { i = end + 1; continue; }
        }
        const command = /^\\note\b(?:\s*(?:<[^>]*>|\[[^\]]*\]))*/.exec(line.slice(i));
        const env = /^\\begin\{(notes?|comment)\}/.exec(line.slice(i));
        if (command || env) {
          result += line.slice(start, i);
          hidden = { end: env ? "\\end{" + env[1] + "}" : "}", depth: 0, pending: !!command,
            marker: mark("已从成稿中省略 LaTeX 备注。", i) };
          i += (command ?? env)![0].length;
          continue;
        }
        // Escaped percentage signs and delimiters are literal.
        i += 2;
        continue;
      }
      if (line[i] === "%" && (text.startsWith("%") || percentComment(line, i, latex))) {
        mark("已从成稿中省略 TeX 百分号注释。显示百分号请写 \\% 。", i);
        return result + line.slice(start, i);
      }
      i++;
    }
    return hidden ? result : result + line.slice(start);
  }

  for (let i = 0; i < fragments.length; i += 2, lineNumber++) {
    const original = fragments[i];
    fragments[i] = process(original);
    offset += original.length + (fragments[i + 1]?.length ?? 0);
  }
  if (hidden) {
    hidden.marker.blocking = true;
    hidden.marker.message = "注释或讲者备注未闭合，已停止成稿。请补齐结束标记。";
  }
  return meta + fragments.join("");
}
