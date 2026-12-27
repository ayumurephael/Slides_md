import { displayMathAt, frontMatter, inlineMathAt, sourceLines, type SlideSection } from "./sections";
import { mapEquationLabels, reserveEquationTags } from "./equation-references";

type Counter = "figure" | "table" | "equation";
type Reference = { kind: Counter; value: string };
type Definition = { key: string; body: string; raw: string };
type Entry = Definition & { number?: number };
type Block =
  | { type: "literal" | "text"; raw: string }
  | { type: "math"; raw: string; tag: string }
  | ({ type: "caption" | "footnote" | "citation" } & Definition);

const CAPTION = /^:\s+(.+?)\s+\{#((?:fig|tbl|tab):[\w:.-]{1,120})\}$/;
const TEX_CAPTION = /^\\caption\{(.+)\}\s*\\label\{((?:fig|tbl|tab):[\w:.-]{1,120})\}$/;
const DEFINITION = /^ {0,3}\[([@^])([\w:.-]{1,128})\]:[ \t]*(.*)$/;
const BIBITEM = /^\\bibitem(?:\[[^\]]+\])?\{([\w:.-]{1,128})\}\s*(.*)$/;
const REF = /(?<!\\)\\(eqref|ref)\s*\{([\w:.-]{1,128})\}/g;
const INLINE = /\\(?:eqref|ref)\s*\{[\w:.-]{1,128}\}|\\cite\{[\w:., \t-]{1,512}\}|\[@[\w:.;@ \t-]{1,512}\]|\[\^[\w:.-]{1,128}\]|(?<![\w/@])@(?:fig|tbl|tab|eq):[\w:.-]{1,120}(?<![.])|\\./g;

/** Keep literal blocks, metadata, and the text of unsupported references intact. */
function readBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  const meta = frontMatter(source);
  if (meta) blocks.push({ type: "literal", raw: meta.trimEnd() });
  const lines = sourceLines(source.slice(meta.length));
  const lineAt = (i: number) => lines[i].trim();
  let frame = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], text = line.trim();
    if (/^\\begin\{frame\}/.test(text)) frame = true;
    if (text === "\\end{frame}") frame = false;
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(frame ? text : line)?.[1];
    if (fence) {
      const start = i;
      while (++i < lines.length && !(lineAt(i).startsWith(fence) && /^(?:`+|~+)$/.test(lineAt(i)))) { /* skip */ }
      blocks.push({ type: "literal", raw: lines.slice(start, i + 1).join("\n") });
      continue;
    }
    if (!frame && /^(?: {4}|\t)/.test(line)) { blocks.push({ type: "literal", raw: line }); continue; }
    // A complete standalone image has no document references in its URL.
    if (text.startsWith("![") && /^!\[[^\]\\[]{0,200}\]\(data:image\//i.test(text.slice(0, 256)) &&
        text.indexOf(")") === text.length - 1) {
      blocks.push({ type: "literal", raw: line });
      continue;
    }
    const math = displayMathAt(i, lines.length, lineAt);
    if (math) {
      const raw = lines.slice(i, math.last + 1).join("\n");
      if (math.open === "\\begin{tabular}") {
        blocks.push({ type: "text", raw });
      } else if (/^\\begin\{(?:tikzpicture|algorithm|algorithmic|verbatim\*?)\}/.test(math.open)) {
        blocks.push({ type: "literal", raw });
      } else blocks.push({ type: "math", raw, tag: math.tag });
      i = math.last;
      continue;
    }
    let caption = CAPTION.exec(text) ?? TEX_CAPTION.exec(text);
    let captionSource = line;
    if (!caption && text.startsWith("\\caption{") && lines[i + 1]?.trimStart().startsWith("\\label{")) {
      caption = TEX_CAPTION.exec(text + lineAt(i + 1));
      if (caption) captionSource += "\n" + lines[++i];
    }
    if (caption) {
      blocks.push({ type: "caption", raw: captionSource, key: caption[2], body: caption[1] });
      continue;
    }
    const definition = DEFINITION.exec(frame ? text : line);
    if (definition) {
      const start = i;
      const body = [definition[3]];
      while (!frame && /^(?: {4}|\t)/.test(lines[i + 1] ?? "")) body.push(lines[++i].replace(/^(?: {4}|\t)/, ""));
      blocks.push({ type: definition[1] === "^" ? "footnote" : "citation",
        key: definition[2], body: body.join("\n"), raw: lines.slice(start, i + 1).join("\n") });
      continue;
    }
    const book = BIBITEM.exec(text);
    if (book) {
      blocks.push({ type: "citation", raw: line, key: book[1], body: book[2] });
      continue;
    }
    if (/^\\begin\{thebibliography\}\{[^}]*\}$/.test(text)) {
      blocks.push({ type: "text", raw: "## 参考文献" });
    } else if (text === "\\end{thebibliography}") blocks.push({ type: "text", raw: "" });
    else blocks.push({ type: "text", raw: line });
  }
  return blocks;
}

function register<T>(map: Map<string, T | null>, name: string, value: T) {
  map.set(name, map.has(name) ? null : value);
}

function reference(ref: Reference, command?: string) {
  if (command === "ref") return ref.value;
  if (command === "eqref") return "(" + ref.value + ")";
  return ref.kind === "equation" ? "式 (" + ref.value + ")" :
    (ref.kind === "figure" ? "图 " : "表 ") + ref.value;
}

/** Derive display-only copies. Offsets always address the unmodified editor text. */
export function derivePages(sections: readonly SlideSection[]): SlideSection[] {
  if (!sections.some(s => /\\(?:label|bibitem|cite|begin\{thebibliography\})|\[[@^]|\{#(?:fig|tbl|tab):/.test(s.source))) {
    return sections.map(s => ({ ...s }));
  }
  const pages = sections.map(s => readBlocks(s.source));
  const labels = new Map<string, Reference | null>();
  const notes = new Map<string, Entry | null>();
  const books = new Map<string, Entry | null>();
  const reserved = new Set<string>();
  const counters = { figure: 0, table: 0, equation: 0, footnote: 0, citation: 0 };
  for (const blocks of pages) {
    for (const block of blocks) {
      if (block.type === "math") {
        if (block.tag) reserved.add(block.tag);
        reserveEquationTags(block.raw, reserved);
        mapEquationLabels(block.raw, (raw, name, tag) => {
          if (tag && !/^[\p{L}\p{N}.:+ -]{1,64}$/u.test(tag)) return raw;
          const value = tag ?? "";
          register(labels, name, { kind: "equation", value });
          return raw;
        }, block.tag);
      } else if (block.type === "caption") {
        const kind = block.key.startsWith("fig:") ? "figure" : "table";
        register(labels, block.key, { kind, value: String(++counters[kind]) });
      } else if (block.type === "citation" || block.type === "footnote") {
        register(block.type === "citation" ? books : notes, block.key, { ...block, number: undefined });
      }
    }
  }
  for (const target of labels.values()) {
    if (target?.kind === "equation" && !target.value) {
      do target.value = String(++counters.equation); while (reserved.has(target.value));
    }
  }

  function mathReferences(latex: string) {
    if (!latex.includes("\\ref") && !latex.includes("\\eqref")) return latex;
    return latex.replace(REF, (raw, command, key) => {
      const target = labels.get(key);
      return target ? "\\text{" + reference(target, command) + "}" : raw;
    });
  }
  function prose(line: string, localNotes: Set<Entry>) {
    if (!line.includes("@") && !line.includes("[^") && !line.includes("\\")) return line;
    const replace = (text: string) => text.replace(INLINE, raw => {
      if (raw.startsWith("[^")) {
        const note = notes.get(raw.slice(2, -1));
        if (!note) return raw;
        note.number ??= ++counters.footnote;
        localNotes.add(note);
        return "<sup>[" + note.number + "]</sup>";
      }
      if (raw.startsWith("[@") || raw.startsWith("\\cite{")) {
        const ids = raw.startsWith("[@") ? raw.slice(2, -1).split(/\s*;\s*@/) : raw.slice(6, -1).split(",");
        const entries = ids.map(id => books.get(id.trim()));
        if (entries.some(entry => !entry)) return raw;
        return "[" + entries.map(entry => entry!.number ??= ++counters.citation).join(", ") + "]";
      }
      if (raw.startsWith("@")) {
        const target = labels.get(raw.slice(1));
        return target ? reference(target) : raw;
      }
      return raw.replace(REF, (literal, command, key) => {
        const target = labels.get(key);
        return target ? reference(target, command) : literal;
      });
    });
    if (line.length < 4096 && !line.includes("`") && !line.includes("](") && !line.includes("$") &&
        !line.includes("\\(") && !line.includes("\\[")) return replace(line);
    let start = 0, result = "";
    for (let i = 0; i < line.length; i++) {
      if (line[i] === "`") {
        const ticks = /^`+/.exec(line.slice(i))![0];
        const close = line.indexOf(ticks, i + ticks.length);
        if (close === -1) { i += ticks.length - 1; continue; }
        const end = close + ticks.length;
        result += replace(line.slice(start, i)) + line.slice(i, end);
        start = end;
        i = end - 1;
      } else if (line.startsWith("](", i)) {
        const end = destinationEnd(line, i + 2);
        if (end < 0) return result + replace(line.slice(start));
        result += replace(line.slice(start, i + 1)) + line.slice(i + 1, end + 1);
        start = end + 1;
        i = end;
      } else if (line[i] === "$" || line[i] === "\\") {
        const formula = inlineMathAt(line, i);
        if (!formula) { if (line[i] === "\\") i++; continue; }
        result += replace(line.slice(start, i)) + mathReferences(line.slice(i, formula.end));
        start = formula.end;
        i = start - 1;
      }
    }
    return result + replace(line.slice(start));
  }

  // Establish the global numbering in document order before any page is read.
  // In particular, a footnote can cite a paper or reference a second note.
  // A Set expands nested notes only once, even for circular definitions.
  const local = pages.map(() => new Set<Entry>());
  const numbered = new Map<Block | Entry, string>();
  function number(block: Block | Entry, text: string, used: Set<Entry>) {
    if (text.includes("[^") || text.includes("[@") || text.includes("\\cite{")) {
      numbered.set(block, prose(text, used));
    }
  }
  for (const [i, blocks] of pages.entries()) {
    const used = local[i];
    for (const block of blocks) {
      if (block.type === "text") number(block, block.raw, used);
      if (block.type === "caption" && labels.get(block.key)) number(block, block.body, used);
      if (block.type === "citation") {
        const book = books.get(block.key);
        if (book) number(book, book.body, used);
      }
    }
    for (const note of used) number(note, note.body, used);
  }
  for (const entry of books.values()) if (entry) entry.number ??= ++counters.citation;

  function render(blocks: Block[], used: Set<Entry>) {
    function format(entry: Entry): string {
      const body = numbered.get(entry) ?? prose(entry.body, used);
      return "\n**[" + entry.number + "]** " + body + "\n";
    }
    const lines = blocks.map(block => {
      switch (block.type) {
        case "literal": return block.raw;
        case "text": return numbered.get(block) ?? prose(block.raw, used);
        case "math": return mathReferences(mapEquationLabels(block.raw, (raw, name, tag) => {
          const ref = labels.get(name);
          return ref ? tag ? "" : "\\tag{" + ref.value + "}" : raw;
        }, block.tag));
        case "caption": {
          const target = labels.get(block.key);
          if (!target) return block.raw;
          const caption = numbered.get(block) ?? prose(block.body, used);
          return "\n**" + reference(target) + "**　" + caption + "\n";
        }
        case "citation": {
          const book = books.get(block.key);
          return book ? format(book) : block.raw.replace(/^\s*\[/, "&#91;");
        }
        case "footnote":
          // Keep unused or ambiguous definitions visible to the author.
          return notes.get(block.key)?.number ? "" : block.raw.replace(/^\s*\[/, "&#91;");
      }
    });
    for (const note of used) lines.push(format(note));
    return lines.join("\n");
  }

  // Navigation reads only the active page. Defer expansion of its labels and
  // joining of embedded data until requested. Never cache across revisions.
  return sections.map((section, index) => {
    let compiled: string | undefined;
    return { ...section, get source() {
      if (compiled === undefined) {
        const result = render(pages[index], local[index]);
        compiled = section.source.includes("\r\n") ? result.replace(/\n/g, "\r\n") : result;
      }
      return compiled;
    } };
  });
}

/** Stop at the link's closing parenthesis, not parentheses embedded in a URL. */
function destinationEnd(line: string, from: number): number {
  if (line.startsWith("data:image/", from)) return line.indexOf(")", from);
  let depth = 0;
  for (let i = from; i < line.length; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === "(" && ++depth > 32) return -1;
    else if (line[i] === ")" && depth-- === 0) return i;
  }
  return -1;
}
