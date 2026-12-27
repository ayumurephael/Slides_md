import { inlineMathAt } from "./sections";

/** UTF-16 offsets used by both table editing and the GFM parser. */
export function tablePipes(line: string): number[] {
  const pipes: number[] = [];
  if (!line.includes("|")) return pipes;
  for (let i = 0; i < line.length;) {
    if (line[i] === "|") {
      // markdown-it treats a pipe immediately after a slash as literal.
      if (line[i - 1] !== "\\") pipes.push(i);
    } else if (line[i] === "`") {
      let end = i + 1;
      while (line[end] === "`") end++;
      const size = end - i;
      i = end;
      while ((end = line.indexOf("`", end)) !== -1) {
        const start = end;
        while (line[end] === "`") end++;
        if (end - start === size) { i = end; break; }
      }
      continue;
    } else if (line[i] === "$" || line[i] === "\\") {
      const math = inlineMathAt(line, i);
      if (math) { i = math.end; continue; }
      if (line[i] === "\\") i++;
    }
    i++;
  }
  return pipes;
}

function protectRow(line: string): string {
  if (!line.includes("|") || !/[`$\\]/.test(line)) return line;
  const boundaries = new Set(tablePipes(line));
  return line.replace(/\|/g, (_, offset) =>
    boundaries.has(offset) || line[offset - 1] === "\\" ? "|" : "\\|");
}

/** Escape only inside candidate table rows. Leave ordinary prose and source code intact. */
export function protectTablePipes(source: string): string {
  if (!source.includes("|") || !/[`$\\]/.test(source)) return source;
  const lines = source.split("\n");
  let fence = "", inTable = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const body = line.replace(/^(?: {0,3}>[ \t]?)+/, "");
    if (fence) {
      if (body.trim().startsWith(fence) && /^ {0,3}(?:`+|~+)\s*$/.test(body)) fence = "";
      continue;
    }
    fence = /^ {0,3}(`{3,}|~{3,})/.exec(body)?.[1] ?? "";
    if (fence || !body.includes("|") || /^(?: {4}|\t)/.test(body)) { inTable = false; continue; }
    if (!inTable) {
      const delimiter = lines[i + 1]?.replace(/^(?: {0,3}>[ \t]?)+/, "").trim() ?? "";
      if (!delimiter.includes("|") || !delimiter.split("|").every((col, index, cells) =>
        /^:?-+:?$/.test(col.trim()) || !col.trim() && (index === 0 || index === cells.length - 1))) continue;
      inTable = true;
    }
    lines[i] = protectRow(line);
  }
  return lines.join("\n");
}
