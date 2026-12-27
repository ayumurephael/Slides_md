import { displayMathAt, frontMatter, inlineMathAt, sourceLines, type SlideSection } from "./sections";
import { publicSource } from "./public-content";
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
function readBlocks(source: string) {
  const blocks: (Block & { line: number })[] = [];
  let current = 1;
  function push(block: Block) { blocks.push({ ...block, line: current }); }
  const meta = frontMatter(source);
  if (meta) push({ type: "literal", raw: meta.trimEnd() });
  const lines = sourceLines(source.slice(meta.length));
  const first = meta ? sourceLines(meta).length : 1;
  const lineAt = (i: number) => lines[i].trim();
  let frame = false;
  for (let i = 0; i < lines.length; i++) {
    current = first + i;
    const line = lines[i], text = line.trim();
    if (/^\\begin\{frame\}/.test(text)) frame = true;
    if (text === "\\end{frame}") frame = false;
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(frame ? text : line)?.[1];
    if (fence) {
      const start = i;
      while (++i < lines.length && !(lineAt(i).startsWith(fence) && /^(?:`+|~+)$/.test(lineAt(i)))) { /* skip */ }
      push({ type: "literal", raw: lines.slice(start, i + 1).join("\n") });
      continue;
    }
    if (!frame && /^(?: {4}|\t)/.test(line)) { push({ type: "literal", raw: line }); continue; }
    // A complete standalone image has no document references in its URL.
    if (text.startsWith("![") && /^!\[[^\]\\[]{0,200}\]\(data:image\//i.test(text.slice(0, 256)) &&
        text.indexOf(")") === text.length - 1) {
      push({ type: "literal", raw: line });
      continue;
    }
    const math = displayMathAt(i, lines.length, lineAt);
    if (math) {
      const raw = lines.slice(i, math.last + 1).join("\n");
      if (math.open === "\\begin{tabular}") {
        push({ type: "text", raw });
      } else if (/^\\begin\{(?:tikzpicture|algorithm|algorithmic|verbatim\*?)\}/.test(math.open)) {
        push({ type: "literal", raw });
      } else push({ type: "math", raw, tag: math.tag });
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
      push({ type: "caption", raw: captionSource, key: caption[2], body: caption[1] });
      continue;
    }
    const definition = DEFINITION.exec(frame ? text : line);
    if (definition) {
      const start = i;
      const body = [definition[3]];
      while (!frame && /^(?: {4}|\t)/.test(lines[i + 1] ?? "")) body.push(lines[++i].replace(/^(?: {4}|\t)/, ""));
      push({ type: definition[1] === "^" ? "footnote" : "citation",
        key: definition[2], body: body.join("\n"), raw: lines.slice(start, i + 1).join("\n") });
      continue;
    }
    const book = BIBITEM.exec(text);
    if (book) {
      push({ type: "citation", raw: line, key: book[1], body: book[2] });
      continue;
    }
    if (/^\\begin\{thebibliography\}\{[^}]*\}$/.test(text)) {
      push({ type: "text", raw: "## 参考文献" });
    } else if (text === "\\end{thebibliography}") push({ type: "text", raw: "" });
    else push({ type: "text", raw: line });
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

function mapInline(line: string, replace: (raw: string, from: number) => string,
  mathReferences: (raw: string, from: number) => string) {
  if (line.length < 4096 && !line.includes("`") && !line.includes("](") && !line.includes("$") &&
      !line.includes("\\(") && !line.includes("\\[")) return replace(line, 0);
  let start = 0, result = "";
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "`") {
      const ticks = /^`+/.exec(line.slice(i))![0];
      const close = line.indexOf(ticks, i + ticks.length);
      if (close === -1) { i += ticks.length - 1; continue; }
      const end = close + ticks.length;
      result += replace(line.slice(start, i), start) + line.slice(i, end);
      start = end;
      i = end - 1;
    } else if (line.startsWith("](", i)) {
      const end = destinationEnd(line, i + 2);
      if (end < 0) return result + replace(line.slice(start), start);
      result += replace(line.slice(start, i + 1), start) + line.slice(i + 1, end + 1);
      start = end + 1;
      i = end;
    } else if (line[i] === "$" || line[i] === "\\") {
      const formula = inlineMathAt(line, i);
      if (!formula) { if (line[i] === "\\") i++; continue; }
      result += replace(line.slice(start, i), start) + mathReferences(line.slice(i, formula.end), i);
      start = formula.end;
      i = start - 1;
    }
  }
  return result + replace(line.slice(start), start);
}

// All clients use the same numbering and the same public text. Speaker notes
// never contribute labels or citations, even while the author is still editing.
function compile(sections: readonly SlideSection[]) {
  const original = sections;
  sections = sections.map(s => ({ ...s, source: publicSource(s.source) }));
  const hasReferences = sections.some(s => /\\(?:label|bibitem|cite|begin\{thebibliography\}|(?:eq)?ref\s*\{)|\[[@^]|(?:\{#|@)(?:fig|tbl|tab|eq):/.test(s.source));
  const pages = sections.map(s => hasReferences ? readBlocks(s.source) : []);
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
    return mapInline(line, replace, mathReferences);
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
  const display = sections.map((section, index) => {
    if (!hasReferences) return section;
    let compiled: string | undefined;
    return { ...section, get source() {
      if (compiled === undefined) {
        const result = render(pages[index], local[index]);
        compiled = section.source.includes("\r\n") ? result.replace(/\n/g, "\r\n") : result;
      }
      return compiled;
    } };
  });
  let marks: ReferenceMark[] | undefined;
  return {
    display,
    get marks() {
      return marks ??= hasReferences ? collectMarks(original, pages, labels, notes, books,
        block => numbered.get(block) ?? prose(block.body, new Set())) : [];
    },
    table(raw: string) {
      if (!hasReferences) return raw;
      return sourceLines(raw).map(line => prose(line, new Set())).join("\n");
    },
    equation(source: string) {
      return mathReferences(mapEquationLabels(source, (raw, key, tag) => {
        const ref = labels.get(key);
        return ref ? tag ? "" : "\\tag{" + ref.value + "}" : raw;
      }));
    },
  };
}

const revisions = new WeakMap<readonly SlideSection[], ReturnType<typeof compile>>();
export function references(sections: readonly SlideSection[]) {
  let result = revisions.get(sections);
  if (!result) { result = compile(sections); revisions.set(sections, result); }
  return result;
}

/** Derive display-only copies. Offsets always address the unmodified editor text. */
export function derivePages(sections: readonly SlideSection[]): SlideSection[] {
  return references(sections).display;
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

type Space = "label" | "citation" | "footnote";
export interface ReferenceMark {
  page: number;
  line: number;
  from: number;
  to: number;
  raw: string;
  space: Space;
  role: "caption" | "definition" | "reference" | "equation";
  keys: string[];
  keyOffsets: number[];
  text: string;
  caption?: string;
  inMath?: boolean;
  target?: number;
  reliable: boolean;
  missing: string[];
  duplicate: string[];
}

function collectMarks(
  sections: readonly SlideSection[], pages: ReturnType<typeof readBlocks>[],
  labels: Map<string, Reference | null>, notes: Map<string, Entry | null>, books: Map<string, Entry | null>,
  captionText: (block: Block & Definition) => string,
) {
  const marks: ReferenceMark[] = [];
  const locations = new Map<string, number>();
  for (const [index, blocks] of pages.entries()) {
    const section = sections[index];
    const lines = sourceLines(section.source);
    const starts = [section.startOffset];
    for (const line of lines) {
      const next = starts[starts.length - 1] + line.length;
      starts.push(next + (section.source.startsWith("\r\n", next - section.startOffset) ? 2 : 1));
    }
    for (const block of blocks) {
      if (block.type === "literal") continue;
      const rawLines = sourceLines(block.raw);
      for (const [row, value] of rawLines.entries()) {
        const line = block.line + row;
        const start = starts[line - 1];
        const emit = (role: ReferenceMark["role"], space: Space, raw: string, at: number,
          keys: string[], keyAt: number, inMath = false) => {
          const registry = space === "label" ? labels : space === "citation" ? books : notes;
          const missing = keys.filter(k => !registry.has(k));
          const duplicate = keys.filter(k => registry.get(k) === null);
          const from = start + at;
          const keyOffsets = keys.map(key => {
            const offset = raw.indexOf(key, keyAt);
            keyAt = offset + key.length;
            return from + offset;
          });
          let text = "";
          if (!missing.length && !duplicate.length) {
            if (space === "label") text = reference(labels.get(keys[0])!, /^\\(eqref|ref)/.exec(raw)?.[1]);
            else {
              const numbers = keys.map(k => (space === "citation" ? books : notes).get(k)?.number);
              if (numbers.every(Boolean)) text = "[" + numbers.join(", ") + "]";
            }
          }
          const mark: ReferenceMark = {
            page: index + 1, line, raw, space, role, keys, keyOffsets, from, to: from + raw.length,
            missing, duplicate, text, inMath,
            reliable: lines[line - 1].slice(0, at) === value.slice(0, at) &&
              section.source.slice(from - section.startOffset, from - section.startOffset + raw.length) === raw,
          };
          if (role === "caption" && block.type === "caption" && text) mark.caption = captionText(block);
          if (role !== "reference" && mark.reliable && !duplicate.length) locations.set(space + ":" + keys[0], from);
          marks.push(mark);
        };
        function formula(raw: string, offset: number) {
          for (const ref of raw.matchAll(REF)) {
            emit("reference", "label", ref[0], offset + ref.index!, [ref[2]], ref[0].indexOf("{") + 1, true);
          }
          return raw;
        }
        if (block.type === "math") {
          for (const match of value.matchAll(/(?<!\\)\\label\s*\{([\w:.-]{1,128})\}/g)) {
            emit("equation", "label", match[0], match.index!, [match[1]], match[0].indexOf("{") + 1, true);
          }
          formula(value, 0);
          continue;
        }
        let offset = 0, body = value;
        if (block.type === "caption") {
          if (row) continue;
          const raw = rawLines.join(section.source.includes("\r\n") ? "\r\n" : "\n");
          emit("caption", "label", raw, 0, [block.key], raw.lastIndexOf(block.key));
          offset = value.indexOf(block.body);
          body = block.body;
        } else if ((block.type === "citation" || block.type === "footnote") && row === 0) {
          const marker = /^\s*(?:\[[\^@][\w:.-]+\]:|\\bibitem(?:\[[^\]]+\])?\{[\w:.-]+\})/.exec(value)?.[0];
          if (!marker) continue;
          emit("definition", block.type, marker, 0, [block.key], marker.lastIndexOf(block.key));
          offset = marker.length;
          body = value.slice(offset);
        }
        if (!/[@\\]|\[\^/.test(body)) continue;
        mapInline(body, (part, origin) => {
          for (const match of part.matchAll(INLINE)) {
            const raw = match[0], at = offset + origin + match.index!;
            if (raw.startsWith("[^")) emit("reference", "footnote", raw, at, [raw.slice(2, -1)], 2);
            else if (raw.startsWith("[@") || raw.startsWith("\\cite{")) {
              const bib = raw.startsWith("[@");
              const ids = bib ? raw.slice(2, -1).split(/\s*;\s*@/) : raw.slice(6, -1).split(",");
              emit("reference", "citation", raw, at, ids.map(id => id.trim()), bib ? 2 : 6);
            } else if (raw.startsWith("@")) emit("reference", "label", raw, at, [raw.slice(1)], 1);
            else if (raw.endsWith("}") && raw.includes("{")) {
              const begin = raw.indexOf("{") + 1;
              emit("reference", "label", raw, at, [raw.slice(begin, -1)], begin);
            }
          }
          return part;
        }, (part, origin) => formula(part, origin + offset));
      }
    }
  }
  for (const mark of marks) {
    if (mark.role === "reference") mark.target = locations.get(mark.space + ":" + mark.keys[0]);
  }
  return marks;
}

export interface ReferenceIssue {
  page: number;
  line: number;
  offset: number;
  key: string;
  reason: "missing" | "duplicate";
  message: string;
}

/** Page and line are one-based, relative to the unmodified input section. */
export function referenceIssues(sections: readonly SlideSection[]): ReferenceIssue[] {
  const issues: ReferenceIssue[] = [];
  const seen = new Set<string>();
  for (const { page, line, from, missing, duplicate, space, role } of references(sections).marks) {
    const title = space === "label" ? "标签" : space === "footnote" ? "脚注" : "文献";
    const add = (reason: ReferenceIssue["reason"], key: string) => {
      const id = [page, line, space, reason, key].join(":");
      if (seen.has(id)) return;
      seen.add(id);
      const detail = reason === "missing" ? "找不到" + title : title + "重复";
      issues.push({ page, line, key, reason, offset: from,
        message: "第 " + page + " 页第 " + line + " 行，" + detail + "「" + key + "」。" });
    };
    if (role === "reference") for (const key of missing) add("missing", key);
    else for (const key of duplicate) add("duplicate", key);
  }
  return issues;
}
