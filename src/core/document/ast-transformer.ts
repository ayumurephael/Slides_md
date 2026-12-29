import type Token from "markdown-it/lib/token.mjs";
import { imageWidth } from "./image-width";
import type {
  SlideIR,
  SlideElement,
  InlineRun,
  TextRun,
  TableElement,
  ListItem,
  ListElement,
  TaskListElement,
  TaskListItem,
  AdmonitionType,
} from "../../types/ir";

/**
 * Transform markdown-it token stream into SlideIR[].
 * Uses `---` (hr) as slide separator.
 */
export function transformTokens(tokens: Token[], expandToc = false): SlideIR[] {
  const slides: SlideIR[] = [];
  const toc = new Set<SlideElement>();
  let currentElements: SlideElement[] = [];

  function pushSlide() {
    slides.push({ elements: currentElements });
    currentElements = [];
  }

  let i = 0;
  let noteNumber: number | undefined;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token.type === "footnote_open") {
      const number = token.meta.id + 1;
      if (tokens[i + 1]?.type === "paragraph_open") noteNumber = number;
      else currentElements.push({ type: "paragraph", runs: [{ type: "text", text: "[" + number + "]", bold: true }] });
    }

    if (token.type === "hr") {
      pushSlide();
      i++;
      continue;
    }

    if (token.type === "heading_open") {
      const level = parseInt(token.tag.slice(1), 10) as 1 | 2 | 3 | 4 | 5 | 6;
      const inlineToken = tokens[i + 1];
      const runs = inlineToken ? parseInlineRuns(inlineToken.children || []) : [];
      currentElements.push({ type: "heading", level, runs });
      i += 3; // heading_open, inline, heading_close
      continue;
    }

    if (token.type === "paragraph_open") {
      const inlineToken = tokens[i + 1];
      const runs = inlineToken ? parseInlineRuns(inlineToken.children || []) : [];
      if (noteNumber !== undefined) {
        runs.unshift({ type: "text", text: "[" + noteNumber + "] ", bold: true });
        noteNumber = undefined;
      }
      const single = runs.length === 1 ? runs[0] : undefined;
      if (single?.type === "inline_image") {
        currentElements.push({ type: "image", src: single.src, alt: single.alt, widthPx: single.widthPx });
      } else {
        const paragraph: SlideElement = { type: "paragraph", runs };
        if (expandToc && /^\[toc\]$/i.test(inlineToken?.content.trim()) && single?.type === "text") toc.add(paragraph);
        currentElements.push(paragraph);
      }
      i += 3;
      continue;
    }

    if (token.type === "fence") {
      const lang = token.info.trim().toLowerCase();
      if (lang === "tikz") {
        currentElements.push({
          type: "tikz",
          code: token.content,
        });
      } else if (lang === "algorithm" || lang === "pseudocode") {
        currentElements.push({
          type: "algorithm",
          code: token.content,
        });
      } else {
        currentElements.push({
          type: "code_block",
          language: token.info.trim(),
          code: token.content,
        });
      }
      i++;
      continue;
    }

    if (token.type === "code_block") {
      currentElements.push({
        type: "code_block",
        language: "",
        code: token.content,
      });
      i++;
      continue;
    }

    // Handle block-level math (display math) from various delimiters:
    // - $$...$$ (dollars)
    // - \\[...\\] (brackets)
    // - \\begin{...}...\\end{...} (beg_end)
    if (token.type === "math_block" || token.type === "math_block_eqno") {
      const content = token.content.trim();
      // Detect algorithm/algorithmic environments inside math blocks
      if (content.includes("\\begin{algorithm}") || content.includes("\\begin{algorithmic}")) {
        currentElements.push({ type: "algorithm", code: content });
      } else {
        currentElements.push({ type: "block_math", latex: content });
      }
      i++;
      continue;
    }

    if (token.type === "bullet_list_open" || token.type === "ordered_list_open") {
      const result = parseList(tokens, i);
      currentElements.push(result.element);
      i = result.nextIndex + 1;
      continue;
    }

    if (token.type === "blockquote_open") {
      const result = parseBlockquote(tokens, i + 1);
      // Check if this is a GitHub-style admonition: first element is paragraph starting with [!TYPE]
      const admonition = tryParseAdmonition(result.element);
      if (admonition) {
        currentElements.push(admonition);
      } else {
        currentElements.push(result.element);
      }
      i = result.nextIndex + 1;
      continue;
    }

    if (token.type === "table_open") {
      const result = parseTable(tokens, i + 1);
      currentElements.push(result.element);
      i = result.nextIndex + 1;
      continue;
    }

    i++;
  }

  // Push remaining content as last slide
  if (currentElements.length > 0) {
    pushSlide();
  }

  if (toc.size) {
    const headings = slides.flatMap(s => s.elements).filter(el => el.type === "heading");
    if (headings.length) {
      for (const slide of slides) {
        slide.elements = slide.elements.map(el => toc.has(el)
          ? { type: "list", ordered: false, items: headings.map(h => ({ runs: h.runs })) } : el);
      }
    }
  }
  return slides;
}

/** Parse inline tokens into InlineRun[] */
function parseInlineRuns(children: Token[]): InlineRun[] {
  const runs: InlineRun[] = [];
  let bold = 0, italic = 0, underline = 0, strikethrough = 0, highlight = 0;
  const scripts: TextRun["script"][] = [];
  let linkHref: string | null = null;

  for (const child of children) {
    switch (child.type) {
      case "footnote_ref":
        runs.push({ type: "text", text: "[" + (child.meta.id + 1) + "]", script: "sup" });
        break;
      case "mark_open": highlight++; break;
      case "mark_close": highlight--; break;
      case "sup_open": scripts.push("sup"); break;
      case "sub_open": scripts.push("sub"); break;
      case "sup_close":
      case "sub_close": scripts.pop(); break;
      case "strong_open": bold++; break;
      case "strong_close": bold--; break;
      case "em_open": italic++; break;
      case "em_close": italic--; break;
      case "ins_open": underline++; break;
      case "ins_close": underline--; break;
      case "s_open": strikethrough++; break;
      case "s_close": strikethrough--; break;
      case "link_open":
        linkHref = child.attrGet("href") || "";
        break;
      case "link_close":
        linkHref = null;
        break;
      case "emoji":
      case "text":
        if (!child.content) break;
        if (linkHref !== null) runs.push({ type: "link", href: linkHref, text: child.content });
        else runs.push({
          type: "text", text: child.content, bold: bold > 0 || undefined, italic: italic > 0 || undefined,
          underline: underline > 0 || undefined, strikethrough: strikethrough > 0 || undefined,
          highlight: highlight > 0 || undefined, script: scripts[scripts.length - 1],
        });
        break;
      case "softbreak":
        runs.push({ type: "text", text: "\n" });
        break;
      case "hardbreak":
        runs.push({ type: "explicit_break" });
        break;
      case "code_inline":
        runs.push({ type: "inline_code", code: child.content });
        break;
      case "math_inline":
        runs.push({ type: "inline_math", latex: child.content });
        break;
      case "math_inline_double":
        runs.push({ type: "inline_math", latex: child.content, displayMode: true });
        break;
      case "image":
        runs.push({
          type: "inline_image",
          src: child.attrGet("src") || "",
          alt: (child.content || child.attrGet("alt") || "").replace(/\\([\\[\]|])/g, "$1"),
          widthPx: imageWidth(child.attrGet("title")),
        });
        break;
      case "html_inline":
        break;
      default:
        if (child.content) runs.push({ type: "text", text: child.content });
    }
  }
  return runs;
}

/** One recursive parser for numbered lists, bullets, tasks, and mixtures of them. */
function parseList(tokens: Token[], start: number): {
  element: ListElement | TaskListElement;
  nextIndex: number;
} {
  const ordered = tokens[start].type === "ordered_list_open";
  const closeType = ordered ? "ordered_list_close" : "bullet_list_close";
  const items: ListItem[] = [];
  let i = start + 1;
  while (i < tokens.length && tokens[i].type !== closeType) {
    const token = tokens[i++];
    if (token.type !== "list_item_open") continue;
    const item: ListItem = { runs: [] };
    if (typeof token.meta?.checked === "boolean") item.checked = token.meta.checked;
    // Retain every continuation block, including display math and fenced code.
    // A sole sublist keeps the compact shape used by existing slide fingerprints.
    if (tokens[i]?.type === "paragraph_open" && tokens[i + 1]?.type === "inline") {
      item.runs = parseInlineRuns(tokens[i + 1].children ?? []);
      i += 3;
    }
    const body = i;
    while (i < tokens.length && !(tokens[i].type === "list_item_close" && tokens[i].level === token.level)) i++;
    if (i > body) {
      const blocks = transformTokens(tokens.slice(body, i)).flatMap(s => s.elements);
      if (blocks.length === 1 && (blocks[0].type === "list" || blocks[0].type === "task_list")) item.children = blocks[0];
      else if (blocks.length) item.blocks = blocks;
    }
    items.push(item);
    i++;
  }
  if (!ordered && items.length && items.every((item): item is TaskListItem => item.checked !== undefined)) {
    return { element: { type: "task_list", items }, nextIndex: i };
  }
  const first = ordered ? Number(tokens[start].attrGet("start") ?? 1) : undefined;
  return { element: { type: "list", ordered, items, start: first }, nextIndex: i };
}

/** Parse blockquote tokens */
function parseBlockquote(
  tokens: Token[],
  start: number
): { element: SlideElement; nextIndex: number } {
  const innerTokens: Token[] = [];
  let depth = 1;
  let i = start;

  while (i < tokens.length && depth > 0) {
    if (tokens[i].type === "blockquote_open") depth++;
    else if (tokens[i].type === "blockquote_close") {
      depth--;
      if (depth === 0) break;
    }
    innerTokens.push(tokens[i]);
    i++;
  }

  // Recursively transform inner tokens
  const innerSlides = transformTokens(innerTokens);
  const elements = innerSlides.flatMap((s) => s.elements);

  return {
    element: { type: "blockquote", elements },
    nextIndex: i,
  };
}

/** Parse table tokens */
function parseTable(
  tokens: Token[],
  start: number
): { element: SlideElement; nextIndex: number } {
  const headers: InlineRun[][] = [];
  const aligns: NonNullable<TableElement["aligns"]> = [];
  const rows: InlineRun[][][] = [];
  let i = start;
  let inHead = false;

  let currentRow: InlineRun[][] = [];

  while (i < tokens.length && tokens[i].type !== "table_close") {
    const t = tokens[i];
    if (t.type === "thead_open") { inHead = true; i++; continue; }
    if (t.type === "thead_close") { inHead = false; i++; continue; }


    if (t.type === "tr_open") { currentRow = []; i++; continue; }
    if (t.type === "tr_close") {
      if (inHead) {
        // Each cell is a header column
        for (const cell of currentRow) headers.push(cell);
      } else {
        rows.push(currentRow);
      }
      i++;
      continue;
    }
    if (t.type === "th_open" || t.type === "td_open") {
      if (t.type === "th_open") {
        const style = t.attrGet("style");
        aligns.push(style === "text-align:left" ? "left" : style === "text-align:center" ? "center" :
          style === "text-align:right" ? "right" : null);
      }
      const inline = tokens[i + 1];
      const runs = inline ? parseInlineRuns(inline.children || []) : [];
      currentRow.push(runs);
      i += 3; // open, inline, close
      continue;
    }
    i++;
  }

  return {
    element: { type: "table", headers, rows, aligns },
    nextIndex: i,
  };
}

/** Try to convert a blockquote into an admonition if it starts with [!TYPE] */
function tryParseAdmonition(bq: SlideElement): SlideElement | null {
  if (bq.type !== "blockquote" || bq.elements.length === 0) return null;

  const first = bq.elements[0];
  if (first.type !== "paragraph" || first.runs.length === 0) return null;

  const firstRun = first.runs[0];
  if (firstRun.type !== "text") return null;

  const match = firstRun.text.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i);
  if (!match) return null;

  const admonitionType = match[1].toUpperCase() as AdmonitionType;

  // Remove the [!TYPE] prefix from the first run
  const remainingText = firstRun.text.slice(match[0].length);
  const modifiedRuns = [...first.runs];
  if (remainingText) {
    modifiedRuns[0] = { ...firstRun, text: remainingText };
  } else {
    modifiedRuns.shift();
    if (modifiedRuns[0]?.type === "text" && modifiedRuns[0].text === "\n") modifiedRuns.shift();
  }

  // Build the admonition content
  const elements: SlideElement[] = [];
  if (modifiedRuns.length > 0) {
    elements.push({ type: "paragraph", runs: modifiedRuns });
  }
  elements.push(...bq.elements.slice(1));

  return { type: "admonition", admonitionType, elements };
}
