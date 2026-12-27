import { normalizeLatexInput } from "./latex-input";
import { resolveEquationReferences } from "./equation-references";
import { parsePage } from "./markdown-parser";
import { parseSlideSections } from "./sections";

describe("LaTeX text mixed with Markdown", () => {
  test("converts plain tabular rows and Beamer alerts, keeping unsupported tables intact", () => {
    const source = String.raw`\begin{alertblock}{注意}
请核对单位。
\end{alertblock}
\begin{table}
  \begin{tabular}{|l|c|r|}
   \toprule
   项目 & A & B \\
   \midrule
   测量值 & $x^2$ & 1 \\
   \bottomrule
  \end{tabular}
\end{table}`;
    const result = parsePage(source).elements;
    expect(result[0]).toMatchObject({ type: "admonition", admonitionType: "WARNING" });
    expect(result[1]).toMatchObject({ type: "table", rows: [[expect.anything(), [{ type: "inline_math", latex: "x^2" }], expect.anything()]] });
    const unsupported = "\\begin{tabular}{cc}\n\\multicolumn{2}{c}{Data}\n\\end{tabular}";
    expect(normalizeLatexInput(unsupported)).toBe(unsupported);
  });
  test("imports an indented Beamer frame, resolves a forward reference and recognizes raw TikZ", () => {
    const source = String.raw`\documentclass{beamer}
\usepackage{amsmath}
\begin{document}
\begin{frame}{实验数据}
    参见 \eqref{rate}。
    $$\dv{c}{t} = -kc \tag{A.1}\label{rate}$$
\end{frame}
\begin{frame}{几何}
\begin{tikzpicture}
  \draw[->] (0,0) -- (2,0);
\end{tikzpicture}
\end{frame}
\end{document}`;
    const pages = parseSlideSections(source).map(section => parsePage(section.source).elements);
    expect(pages).toHaveLength(2);
    expect(pages[0].map(el => el.type)).toEqual(["heading", "paragraph", "block_math"]);
    expect(pages[0][1]).toMatchObject({ runs: [{ type: "text", text: "参见 (A.1)。" }] });
    expect(pages[1][1]).toMatchObject({ type: "tikz", code: expect.stringContaining("\\draw[->]") });
  });
  test("handles frames, heading hierarchy, formatting, lists and math", () => {
    const source = String.raw`\begin{frame}[fragile]{实验记录}{结果}
\section{实验 \textbf{A}}
已有 **Markdown** 和 \textit{斜体}、\underline{重点}。

\begin{itemize}
  \item 第一条 \textbf{加粗}
  \item 第二条
  \begin{enumerate}
    \item 测量 $x^2$
    \item 验证
  \end{enumerate}
\end{itemize}
\end{frame}`;
    const normalized = normalizeLatexInput(source);
    expect(normalized).toContain("# 实验记录\n## 结果");
    expect(normalized).toContain("# 实验 **A**");
    expect(normalized).toContain("已有 **Markdown** 和 *斜体*、++重点++。");
    expect(normalized).toContain("    1. 测量 $x^2$\n    2. 验证");
    expect(parsePage(normalized).elements).toContainEqual(expect.objectContaining({
      type: "list", items: [expect.anything(), expect.objectContaining({ children: expect.objectContaining({ ordered: true }) })],
    }));
  });

  test("protects literal code, math and unsupported commands", () => {
    const literal = [
      "```tex", "\\section{A}", "```", "~~~", "\\textbf{A}", "~~~", "    \\emph{code}",
      "`\\textit{code}`", "$\\textbf{x}$", "$$", "\\textbf{x}\\\\y", "$$",
      "\\begin{aligned}", "a & = b \\\\", "c & = d", "\\end{aligned}", "\\unknown{A}", "\\textbf{missing",
    ].join("\n");
    expect(normalizeLatexInput(literal)).toBe(literal);
  });

  test("supports standalone frame titles and fences verbatim safely", () => {
    const source = "\\frametitle{Title}\n\\begin{verbatim}\n```\n\\textbf{x}\n\\end{verbatim}";
    expect(normalizeLatexInput(source)).toBe("# Title\n````\n```\n\\textbf{x}\n````");
  });

  test("only translates full HTTPS links and preserves the original source elsewhere", () => {
    expect(normalizeLatexInput("\\href{https://example.org/a}{A}")).toBe("[A](<https://example.org/a>)");
    expect(normalizeLatexInput("\\includegraphics[width=1in]{https://example.org/a.png}")).toBe("![](<https://example.org/a.png>)");
    expect(normalizeLatexInput("\\includegraphics{local.png}")).toBe("\\includegraphics{local.png}");
  });
});

describe("explicit equation references", () => {
  test("resolves forward references in text and math without changing source or code", () => {
    const resolved = resolveEquationReferences([
      { type: "paragraph", runs: [
        { type: "text", text: "如式 \\eqref{mass}，\\ref{missing}" },
        { type: "inline_math", latex: "x + \\ref{mass}" },
        { type: "inline_code", code: "\\ref{mass}" },
      ] },
      { type: "block_math", latex: "E=mc^2\\tag{A.1}\\label{mass}" },
    ]);
    expect(resolved).toEqual([
      { type: "paragraph", runs: [
        { type: "text", text: "如式 (A.1)，\\ref{missing}" },
        { type: "inline_math", latex: "x + \\text{A.1}" },
        { type: "inline_code", code: "\\ref{mass}" },
      ] },
      { type: "block_math", latex: "E=mc^2\\tag{A.1}" },
    ]);
  });

  test("leaves duplicate labels unresolved", () => {
    const source = [
      { type: "block_math" as const, latex: "a\\tag{1}\\label{x}" },
      { type: "block_math" as const, latex: "b\\tag{2}\\label{x}" },
      { type: "paragraph" as const, runs: [{ type: "text" as const, text: "\\ref{x}" }] },
    ];
    expect(resolveEquationReferences(source)).toEqual(source);
  });
});
