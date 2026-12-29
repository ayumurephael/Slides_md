import type { Drawing, Span } from "../../office/contract";
import type { InlineRun, RenderOptions } from "../../types/ir";
import type { Media } from "../media/media";

type StyledSpan = Span & { script?: "sup" | "sub"; highlight?: boolean };
type Fragment = { width: number; span: StyledSpan } | { width: number; media: Media; alt: string };
export interface TextContext {
  options: RenderOptions;
  measure: (span: Span) => number;
  warn: (message: string) => void;
  math: (latex: string, display: boolean, size: number, color: string) => Promise<Media>;
  image: (url: string) => Promise<Media>;
}
export interface TextStyle {
  size: number;
  align?: "left" | "center" | "right";
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  color?: string;
}

let canvas: CanvasRenderingContext2D | null;
export function measureSpan(span: Span): number {
  canvas ??= document.createElement("canvas").getContext("2d");
  if (!canvas) throw new Error("无法测量当前字体。");
  canvas.font = `${span.italic ? "italic " : ""}${span.bold ? "bold " : ""}${span.size}pt "${span.font}"`;
  return canvas.measureText(span.text).width * 72 / 96;
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u;
const words = /(\n|[^\S\n]+|[\p{Script=Latin}\p{N}_]+(?:['’.-][\p{Script=Latin}\p{N}_]+)*|.\p{M}*)/gu;
const opening = /[（〔［【《〈「『“‘(\[{]$/u;
const closing = /^[，。、；：？！…％）〕］】》〉」』”’),.!?;:%\]}]/u;
const characters = new Intl.Segmenter("zh", { granularity: "grapheme" });
const textOf = (fragment: Fragment) => "span" in fragment ? fragment.span.text : "";

function sameStyle(a: Span, b: Span): boolean {
  return a.font === b.font && a.size === b.size && a.color === b.color && a.href === b.href &&
    a.bold === b.bold && a.italic === b.italic && a.underline === b.underline &&
    a.strikethrough === b.strikethrough;
}

/** Each line shares a baseline. Adjacent text stays editable in a single native box. */
export async function layoutText(
  ctx: TextContext, runs: InlineRun[], left: number, top: number, width: number, style: TextStyle
): Promise<{ items: Drawing[]; height: number }> {
  const items: Drawing[] = [];
  const { options, measure } = ctx;
  const size = style.size;
  const color = style.color ?? options.fontColor;
  const limit = Math.max(1, width);
  let y = top;
  let line: Fragment[] = [];
  let used = 0;

  function flush() {
    if (!style.code && style.align) {
      while (line.length && /^\s+$/u.test(textOf(line[line.length - 1]))) used -= line.pop()!.width;
    }
    let ascent = size * 1.06;
    let descent = size * .34;
    for (const part of line) {
      if ("media" in part) {
        const depth = part.media.depthPt ?? 0;
        ascent = Math.max(ascent, part.media.heightPt - depth);
        descent = Math.max(descent, depth);
      }
    }
    const free = Math.max(0, limit - used);
    let x = left + (style.align === "right" ? free : style.align === "center" ? free / 2 : 0);
    let box: Extract<Drawing, { type: "text" }> | undefined;
    for (const part of line) {
      if ("media" in part) {
        const { media, alt } = part;
        items.push({ type: "media", media, alt, left: x,
          top: y + ascent - media.heightPt + (media.depthPt ?? 0),
          width: part.width, height: media.heightPt });
        box = undefined;
      } else {
        const { script, highlight } = part.span;
        const textTop = y + ascent - size * (script === "sub" ? .56 : 1.06);
        if (highlight) items.unshift({ type: "rect", left: x, top: textTop + 1,
          width: part.width, height: size * 1.35, fill: "#FFED96" });
        if (!box || box.top !== textTop || box.spans[0].size !== part.span.size) {
          box = { type: "text", spans: [], left: x, top: textTop,
            width: 0, height: part.span.size * 1.4 };
          items.push(box);
        }
        box.width += part.width;
        const prev = box.spans[box.spans.length - 1];
        if (prev && sameStyle(prev, part.span)) prev.text += part.span.text;
        else box.spans.push({ ...part.span });
      }
      x += part.width;
    }
    y += ascent + descent + size * .10;
    line = [];
    used = 0;
  }

  function add(part: Fragment) {
    if (line.length && used + part.width > limit) {
      // Keep CJK opening marks with the word that follows and punctuation
      // with the preceding word, even across inline emphasis boundaries.
      const carry: Fragment[] = [];
      let needed = part.width;
      while (!style.code && line.length > 1) {
        const tail = line[line.length - 1];
        if (!opening.test(textOf(tail)) && !closing.test(textOf(carry[0] ?? part))) break;
        if (needed + tail.width > limit) break;
        needed += tail.width;
        used -= tail.width;
        carry.unshift(line.pop()!);
      }
      flush();
      line = carry;
      used = needed - part.width;
      if ("span" in part && !style.code && !part.span.text.trim()) return;
    }
    line.push(part);
    used += part.width;
  }

  function text(value: string, extra: Partial<StyledSpan> = {}) {
    const source = value.replace(/\t/g, "    ");
    const tokens = source.matchAll(words);
    let segments: Intl.Segments | undefined;
    let through = 0;
    for (const match of tokens) {
      if (match.index! < through) continue;
      let word = match[0];
      if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(word)) {
        segments ??= characters.segment(source);
        word = segments.containing(match.index!)?.segment ?? word;
        through = match.index! + word.length;
      }
      if (word === "\n") { flush(); continue; }
      const font = style.code ? options.codeFontFamily :
        CJK.test(word) ? options.zhFontFamily : options.enFontFamily;
      const span: Span = { text: word, font, size, color, bold: style.bold, italic: style.italic, ...extra };
      const measured = Math.max(.1, measure(span));
      if (measured > limit && [...word].length > 1) {
        for (const { segment: char } of characters.segment(word)) {
          const sub = { ...span, text: char };
          add({ span: sub, width: Math.max(.1, measure(sub)) });
        }
      } else add({ span, width: measured });
    }
  }

  for (const run of runs) {
    switch (run.type) {
      case "text":
        text(run.text, { bold: style.bold || run.bold, italic: style.italic || run.italic,
          highlight: run.highlight, script: run.script, size: run.script ? size * .67 : size,
          strikethrough: run.strikethrough, underline: run.underline });
        break;
      case "link": text(run.text, { color: "#1759AD", underline: true, href: run.href }); break;
      case "inline_code": text(run.code, { font: options.codeFontFamily, color: "#98355C" }); break;
      case "explicit_break": flush(); break;
      case "inline_image":
      case "inline_math": {
        const formula = run.type === "inline_math";
        const alt = formula ? run.latex : run.alt || "图片";
        try {
          const original = formula ? await ctx.math(run.latex, !!run.displayMode, size, color)
            : await ctx.image(run.src);
          const preferred = !formula && run.widthPx ? .75 * run.widthPx / original.widthPt : 1;
          const factor = Math.min(preferred, limit / original.widthPt, formula ? 1 : size * 3 / original.heightPt);
          const media = { ...original, widthPt: original.widthPt * factor, heightPt: original.heightPt * factor,
            depthPt: (original.depthPt ?? 0) * factor };
          add({ media, alt, width: media.widthPt });
        } catch {
          ctx.warn(formula ? "行内公式排版失败，将保留 LaTeX 源码" : "行内图片不可用，将显示替代文字");
          text(formula ? "$" + alt + "$" : "[" + alt + "]", { color: "#A34516" });
        }
        break;
      }
    }
  }
  if (line.length || !items.length || runs[runs.length - 1]?.type === "explicit_break") flush();
  return { items, height: y - top };
}
