import { parseMarkdown, parsePage, TableOverflowError } from "./markdown-parser";
import { normalizeLatexInput } from "./latex-input";
import { frontMatter, publicSource, type PrivateMarker } from "./public-content";
import type { SlideSection } from "./sections";

export { publicSource };

/** Page and line are one-based. Offset addresses the unmodified editor buffer. */
export interface PublicationIssue {
  page: number;
  line: number;
  offset: number;
  message: string;
  blocking: boolean;
}

function rowOffsets(text: string) {
  const offsets = [0];
  for (const newline of text.matchAll(/\r\n?|\n/g)) offsets.push(newline.index! + newline[0].length);
  return offsets;
}

// Unsupported image paths and Beamer overlay commands may survive the TeX
// adapter as plain text. Flag them before delivery, excluding literal code.
const unsupported = /\\(includegraphics|only|pause|uncover|onslide|visible)\b/;
function literalCommands(body: string, section: SlideSection): PublicationIssue[] {
  if (!unsupported.test(body)) return [];
  const meta = frontMatter(body);
  const first = rowOffsets(meta).length;
  const rows: number[] = [];
  const starts = rowOffsets(section.source);
  const issues: PublicationIssue[] = [];
  const tokens = parseMarkdown(normalizeLatexInput(body.slice(meta.length), rows));
  for (const token of tokens) {
    if (token.type !== "inline" || !token.children) continue;
    let row = token.map?.[0] ?? 0;
    for (const child of token.children) {
      if (child.type === "softbreak" || child.type === "hardbreak") row++;
      if (child.type !== "text") continue;
      const match = unsupported.exec(child.content);
      if (!match) continue;
      const line = (rows[row] ?? row) + first;
      issues.push({ page: section.index + 1, line, blocking: false,
        offset: section.startOffset + (starts[line - 1] ?? 0),
        message: match[1] === "includegraphics" ? "图片路径无法读取，将显示原始命令。请嵌入图片或使用 HTTPS 地址。" :
          match[0] + " 的分步展示未生效，将显示原始命令。请检查公开内容。" });
    }
  }
  return issues;
}

export function inspectPublication(sections: readonly SlideSection[]): PublicationIssue[] {
  const issues: PublicationIssue[] = [];
  for (const section of sections) {
    const { source, index, startOffset } = section;
    const markers: PrivateMarker[] = [];
    const body = publicSource(source, markers);
    const notices = new Set<string>();
    for (const marker of markers) {
      if (!marker.blocking && notices.has(marker.message)) continue;
      notices.add(marker.message);
      issues.push({ ...marker, page: index + 1, offset: startOffset + marker.offset });
    }
    for (const issue of literalCommands(body, section)) issues.push(issue);
    if (body.includes("|")) {
      try {
        parsePage(body);
      } catch (error) {
        if (!(error instanceof TableOverflowError)) throw error;
        const starts = rowOffsets(source);
        for (const { line, expected, actual } of error.rows) {
          issues.push({ page: index + 1, line, offset: startOffset + (starts[line - 1] ?? 0), blocking: true,
            message: "表格有 " + actual + " 列，表头只有 " + expected + " 列。请补齐表头和对齐行，或用 \\| 表示单元格中的竖线。" });
        }
      }
    }
  }
  return issues.sort((a, b) => a.offset - b.offset);
}

export function issueLabel(issue: PublicationIssue) {
  return "第 " + issue.page + " 页 · 第 " + issue.line + " 行：" + issue.message;
}
