import { derivePages } from "./document-references";
import { parsePage, renderMarkdownHTML } from "./markdown-parser";
import { parseSlideSections } from "./sections";

function derive(source: string) {
  return derivePages(parseSlideSections(source)).map(page => page.source);
}

describe("cross-page references", () => {
  test("retains raw editor offsets, source and CRLF with forward equation references", () => {
    const source = "参见 \\eqref{eq:rate}，行内 $x+\\ref{eq:rate}$。\r\n---\r\n$$x=42\\label{eq:rate}$$";
    const sections = parseSlideSections(source);
    sections.forEach(Object.freeze);
    const pages = derivePages(Object.freeze(sections));
    expect(pages[0]).toEqual({ ...sections[0], source: "参见 (1)，行内 $x+\\text{1}$。\r\n" });
    expect(pages[1]).toEqual({ ...sections[1], source: "$$x=42\\tag{1}$$" });
    expect(sections.map(p => p.source).join("---\r\n")).toBe(source);
    expect(parsePage(pages[1].source).elements).toEqual([{ type: "block_math", latex: "x=42\\tag{1}" }]);
  });

  test("supports aligned rows, avoids explicit numbers, and resolves Beamer table references", () => {
    const source = String.raw`\begin{frame}{引用}
    \begin{tabular}{lc}
    项 & 编号 \\
    A & \eqref{a} \\
    B & \ref{b} \\
    \end{tabular}
\end{frame}
\begin{frame}{计算}
    \begin{align}
      x&=a\label{a}\\
      y&=b\tag{1}\label{b}
    \end{align}
\end{frame}`;
    const [first, last] = derive(source);
    const html = renderMarkdownHTML(first);
    expect(html).toContain('<td style="text-align:center">(2)</td>');
    expect(html).toContain('<td style="text-align:center">1</td>');
    expect(last).toContain("x&=a\\tag{2}");
    expect(last).toContain("y&=b\\tag{1}");
    expect(last).not.toContain("\\label");
  });

  test("labels chart, Mermaid and table captions independently without editing code", () => {
    const source = [
      "结果见 @fig:plot、@fig:model 和 @tbl:data，另见 \\ref{fig:model}。", "---",
      "```chart", "line", "| t | y |", "|---|---|", "| 0 | 1 |", "```", ": 趋势 {#fig:plot}",
      "~~~mermaid", "flowchart LR", "A --> B", "~~~", "\\caption{流程}", "\\label{fig:model}",
      "", "| t | y |", "|---|---|", "| 0 | 1 |", ": 原始记录 {#tbl:data}",
    ].join("\n");
    const [refs, charts] = derive(source);
    expect(refs).toBe("结果见 图 1、图 2 和 表 1，另见 2。\n");
    expect(parsePage(charts).elements.map(e => e.type)).toEqual([
      "code_block", "paragraph", "code_block", "paragraph", "table", "paragraph",
    ]);
    const html = renderMarkdownHTML(charts);
    expect(html).toContain('<pre data-chart><code>line\n| t | y |');
    expect(html).toContain("<strong>图 1</strong>　趋势");
    expect(html).toContain("<strong>图 2</strong>　流程");
    expect(html).toContain("<strong>表 1</strong>　原始记录");
  });

  test("orders bibliography numbers by first citation even when definitions appear earlier", () => {
    const [list, first, second] = derive([
      "\\begin{thebibliography}{9}", "\\bibitem{li} 李，2021。", "\\end{thebibliography}",
      "[@xu]: **徐**，2020。", "---", "见 [@xu; @li]，及 [@xu]。", "---", "\\cite{li,xu}",
    ].join("\n"));
    expect(first).toBe("见 [1, 2]，及 [1]。\n");
    expect(second).toBe("[2, 1]");
    const html = renderMarkdownHTML(list);
    expect(html).toContain("参考文献");
    expect(html).toContain("<strong>[1]</strong> <strong>徐</strong>");
    expect(html).toContain("<strong>[2]</strong> 李");
  });

  test("uses global footnote numbers and displays each note once per citing page", () => {
    const [a, b] = derive([
      "甲[^first]、乙[^second]，再提[^first]。", "---", "乙[^second]。",
      "", "[^second]: **说明乙**，包含 $x$。", "[^first]: 说明甲。",
    ].join("\n")).map(renderMarkdownHTML);
    expect(a.match(/<sup>\[1\]<\/sup>/g)).toHaveLength(2);
    expect(a.match(/说明甲/g)).toHaveLength(1);
    expect(b).not.toContain("说明甲");
    for (const html of [a, b]) {
      expect(html).toContain("<sup>[2]</sup>");
      expect(html.match(/<strong>说明乙<\/strong>/g)).toHaveLength(1);
      expect(html).toContain('class="katex"');
    }
  });

  test("leaves missing, ambiguous and escaped references recognizable, including definitions", () => {
    const [source, definitions] = derive([
      "[@missing] \\ref{missing} @fig:missing \\eqref{a} [^none] [@dup]", "",
      "`@fig:one`，\\@fig:one，\\[@k]，`\\cite{k}`", "~~~tex", "\\ref{fig:one}", "~~~",
      "---", ": 图片 {#fig:one}", "[@k]: 参考", "[@dup]: 甲", "[@dup]: 乙",
      "$$x\\label{a}$$", "$$y\\label{a}$$", "[^unread]: 未被引用",
    ].join("\n"));
    expect(source).toContain("[@missing] \\ref{missing} @fig:missing \\eqref{a} [^none] [@dup]");
    expect(source).toContain("`@fig:one`，\\@fig:one，\\[@k]，`\\cite{k}`");
    expect(source).toContain("~~~tex\n\\ref{fig:one}\n~~~");
    const html = renderMarkdownHTML(definitions);
    for (const value of ["甲", "乙", "未被引用"]) expect(html).toContain(value);
  });
});
