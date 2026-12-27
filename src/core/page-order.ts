import { frontMatter, parseSlideSections } from "./sections";
import { parseMarkdown } from "./markdown-parser";

export type PageEdit = "up" | "down" | "copy";
const ambiguous = "无法安全调整这份稿件的页序。请先检查分页符、代码围栏和 LaTeX 环境。";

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
  if (action === "copy") bodies.splice(next, 0, bodies[index]);
  else [bodies[index], bodies[next]] = [bodies[next], bodies[index]];
  const result = prefix + bodies.map((text, i) =>
    i ? newline + (separators[i - 1] ?? "---" + newline) + text : text).join("");
  const after = parseSlideSections(result);
  if (after.length !== bodies.length || frontMatter(result) !== prefix ||
      after.some((page, i) => page.source !== (i === 0 ? prefix : "") + bodies[i] +
        (i < after.length - 1 ? newline : ""))) throw new Error(ambiguous);
  return { source: result, offset: after[next].startOffset + (next === 0 ? prefix.length : 0) };
}
