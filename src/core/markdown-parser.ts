import MarkdownIt from "markdown-it";
import ins from "markdown-it-ins";
import { displayMathAt, inlineMathAt, frontMatter } from "./sections";
import { full as emoji } from "markdown-it-emoji";
import mark from "markdown-it-mark";
import sub from "markdown-it-sub";
import sup from "markdown-it-sup";
import footnote from "markdown-it-footnote";
import { resolveEquationReferences } from "./equation-references";
import { normalizeLatexInput } from "./latex-input";
import { transformTokens } from "./ast-transformer";
import { protectTablePipes } from "./table-pipes";
import { previewHTML } from "./preview-html";
import type { SlideIR } from "../types/ir";

const parser = new MarkdownIt({ html: false, linkify: true })
  .use(ins)
  .use(mark).use(sub).use(sup).use(footnote).use(emoji, { shortcuts: {} });

parser.core.ruler.before("block", "table_pipes", state => {
  state.src = protectTablePipes(state.src);
});

// Run after real links but before text escapes have been merged. Validation of
// a surrounding link must see the original brackets in e.g. [A[br]B](url).
parser.inline.ruler.after("link", "explicit_break", (state, silent) => {
  if (silent || state.src[state.pos] !== "[" || state.pos + 4 > state.posMax ||
      state.src.slice(state.pos, state.pos + 4).toLowerCase() !== "[br]") return false;
  state.push("hardbreak", "br", 0);
  state.pos += 4;
  return true;
});

// Store each checkbox on its own item before inline parsing. No HTML form controls
// are needed, and plain items can coexist with tasks at any nesting level.
parser.core.ruler.before("inline", "task_markers", ({ tokens }) => {
  for (let i = 2; i < tokens.length; i++) {
    const token = tokens[i];
    const item = tokens[i - 2];
    if (token.type !== "inline" || tokens[i - 1].type !== "paragraph_open" || item.type !== "list_item_open") continue;
    const marker = /^\[([ xX])\][ \t]+/.exec(token.content);
    if (!marker) continue;
    item.meta = { ...item.meta, checked: marker[1] !== " " };
    token.content = token.content.slice(marker[0].length);
  }
});

// Support Typora's formatting tags without enabling arbitrary HTML or attributes.
parser.inline.ruler.before("escape", "formatting", (state, silent) => {
  if (state.src[state.pos] !== "<") return false;
  const m = /^<(\/?)(u|sub|sup|mark|br)[ \t]*(\/?)>/i.exec(state.src.slice(state.pos, Math.min(state.pos + 12, state.posMax)));
  if (!m) return false;
  const tag = m[2].toLowerCase();
  if (tag === "br" ? m[1] : m[3]) return false;
  if (!silent) state.push(tag === "br" ? "hardbreak" : "format_marker", tag, 0).content = m[0];
  state.pos += m[0].length;
  return true;
});

// A partial or mismatched tag stays visible. An unclosed marker must not
// change the formatting of the rest of the paragraph while the author types.
parser.inline.ruler2.push("pair_formatting", state => {
  const stack: typeof state.tokens = [];
  for (const token of state.tokens) {
    if (token.type !== "format_marker") continue;
    token.type = "text";
    if (!token.content.startsWith("</")) { stack.push(token); continue; }
    const open = stack[stack.length - 1];
    if (open?.tag !== token.tag) continue;
    stack.pop();
    const key = token.tag === "u" ? "ins" : token.tag;
    open.type = key + "_open";
    token.type = key + "_close";
    open.content = token.content = "";
  }
  return true;
});

// Keep math as source tokens until each output chooses its own renderer.
// Avoid mutating a plugin-global engine when switching between preview and PPT.
parser.inline.ruler.before("escape", "inline_math", (state, silent) => {
  const match = inlineMathAt(state.src, state.pos, state.posMax);
  if (!match) return false;
  if (!silent) state.push(match.display ? "math_inline_double" : "math_inline", "math", 0).content = match.latex;
  state.pos = match.end;
  return true;
});

parser.block.ruler.before("fence", "display_math", (state, first, end, silent) => {
  const getLine = (i: number) => state.src.slice(state.bMarks[i] + state.tShift[i], state.eMarks[i]);
  const block = displayMathAt(first, end, getLine);
  if (!block) return false;
  if (silent) return true;
  const { open, close, last, stop, tag } = block;
  const lines: string[] = [];
  for (let i = first; i < last; i++) lines.push(getLine(i));
  lines.push(getLine(last).slice(0, stop));
  const body = lines.join("\n");
  const token = state.push("math_block", "math", 0);
  token.content = open.startsWith("\\begin") ? body : body.slice(open.length, -close.length);
  if (tag) token.content += "\\tag{" + tag + "}";
  token.map = [first, last + 1];
  state.line = last + 1;
  return true;
}, { alt: ["paragraph", "blockquote", "list"] });

export function parseMarkdown(src: string) {
  return parser.parse(src, {});
}

// Keep large raster attachments out of the LaTeX, URL, emoji and linkify
// passes. Restore data on typed image tokens only. Any unmatched or ambiguous
// substitution (including examples inside code) requires a normal parse.
function pageTokens(source: string) {
  const parse = (text: string) => parseMarkdown(normalizeLatexInput(text));
  if (source.length < 4096 || !source.includes("](data:image/")) return parse(source);
  const prefix = "data:image/png;base64,SlideMdImage";
  if (source.includes(prefix)) return parse(source);
  const images = new Map<string, string>();
  const compact = source.replace(/(!\[[^\n\\[\]]{0,200}\]\()(data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+)\)/g,
    (whole, alt, url) => {
      if (url.length < 4096) return whole;
      const key = prefix + images.size;
      images.set(key, url);
      return alt + key + ")";
    });
  if (!images.size) return parse(source);
  const tokens = parse(compact);
  const restored = new Set<string>();
  for (const token of tokens) {
    for (const child of token.children ?? []) {
      if (child.type !== "image") continue;
      const key = child.attrGet("src") ?? "";
      const url = images.get(key);
      if (!url) continue;
      if (restored.has(key)) return parse(source);
      child.attrSet("src", url);
      restored.add(key);
    }
  }
  return restored.size === images.size ? tokens : parse(source);
}

export function parsePage(src: string): SlideIR {
  const tokens = pageTokens(src.slice(frontMatter(src).length));
  const elements = transformTokens(tokens, true).flatMap(page => page.elements);
  return { elements: resolveEquationReferences(elements) };
}

export function renderMarkdownHTML(src: string): string {
  return previewHTML(parsePage(src).elements);
}
