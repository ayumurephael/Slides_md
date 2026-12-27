import { frontMatter, parseSlideSections, type SlideSection } from "./sections";
import { parseMarkdown } from "./markdown-parser";
import { references } from "./document-references";

export type PageEdit = "up" | "down" | "copy";
const ambiguous = "无法安全调整这份稿件的页序。请先检查分页符、代码围栏和 LaTeX 环境。";

// Only definitions owned by the copied page acquire new keys. References to
// other pages, fenced examples, literal strings and image URLs stay untouched.
function copyPage(pages: SlideSection[], index: number, body: string, start: number) {
  const all = references(pages).marks;
  const local = all.filter(mark => mark.page === index + 1);
  const reserved = new Set(all.flatMap(mark => mark.keys));
  const renamed = new Map<string, string>();
  for (const mark of local) {
    if (mark.role === "reference") continue;
    const key = mark.keys[0];
    if (!mark.reliable || mark.duplicate.length || mark.missing.length) {
      throw new Error("无法安全复制标签「" + key + "」。请先检查重复定义和同一行的注释。");
    }
    let next = "", number = 1;
    do {
      const suffix = "-copy" + (number === 1 ? "" : number);
      next = key.slice(0, 120 - suffix.length) + suffix;
      number++;
    } while (reserved.has(next));
    reserved.add(next);
    renamed.set(mark.space + ":" + key, next);
  }
  const changes = local.flatMap(mark => mark.keys.flatMap((key, i) => {
    const text = renamed.get(mark.space + ":" + key);
    if (!text) return [];
    const from = mark.keyOffsets[i] - start;
    if (!mark.reliable || from < 0 || body.slice(from, from + key.length) !== key) throw new Error(ambiguous);
    return [{ from, to: from + key.length, text }];
  })).sort((a, b) => b.from - a.from);
  for (const change of changes) body = body.slice(0, change.from) + change.text + body.slice(change.to);
  return body;
}

/** Page bodies move. The document header and separator lines stay in their
 * original slots. Verify the result by parsing it again before committing. */
export function editPageOrder(source: string, index: number, action: PageEdit) {
  const prefix = frontMatter(source);
  const pages = parseSlideSections(source);
  const next = action === "up" ? index - 1 : index + 1;
  if (!pages[index] || (action !== "copy" && !pages[next])) throw new Error(ambiguous);
  const beamer = /^ {0,3}\\(?:begin|end)\{(?:frame|document)\}/m;
  if (beamer.test(source) && parseMarkdown(source).some(token =>
    token.type !== "fence" && token.type !== "code_block" && beamer.test(token.content))) {
    throw new Error("Beamer 文稿请在源码中移动完整的 frame 环境。");
  }
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const separators = pages.slice(1).map((page, i) => {
    const raw = source.slice(pages[i].endOffset, page.startOffset);
    if (!/^[ \t]*---[ \t]*(?:\r?\n)?$/.test(raw)) throw new Error(ambiguous);
    return raw.endsWith("\n") ? raw : raw + newline;
  });
  const bodies = pages.map((page, i) => {
    const body = page.source.slice(i === 0 ? prefix.length : 0);
    return i < pages.length - 1 ? body.replace(/\r?\n$/, "") : body;
  });
  if (action === "copy") {
    const start = pages[index].startOffset + (index === 0 ? prefix.length : 0);
    bodies.splice(next, 0, copyPage(pages, index, bodies[index], start));
  }
  else [bodies[index], bodies[next]] = [bodies[next], bodies[index]];
  const result = prefix + bodies.map((text, i) =>
    i ? newline + (separators[i - 1] ?? "---" + newline) + text : text).join("");
  const after = parseSlideSections(result);
  if (after.length !== bodies.length || frontMatter(result) !== prefix ||
      after.some((page, i) => page.source !== (i === 0 ? prefix : "") + bodies[i] +
        (i < after.length - 1 ? newline : ""))) throw new Error(ambiguous);
  return { source: result, offset: after[next].startOffset + (next === 0 ? prefix.length : 0) };
}
