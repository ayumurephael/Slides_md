import { DEFAULT_RENDER_OPTIONS as options } from "../../types/ir";
import { derivePages } from "./document-references";
import { buildHTML, saveHTML } from "../export/html-export";
import { parsePage, renderMarkdownHTML, TableOverflowError } from "./markdown-parser";
import { renderMath } from "../media/math-renderer";
import { inspectPublication, publicSource } from "./publication";
import { parseSlideSections } from "./sections";

describe("public render projection", () => {
  test("speaker notes and HTML comments hide internal separators, aliases and links without changing offsets", () => {
    const raw = [
      "<!-- PRIVATE", "# PRIVATE", "---", "\\begin{frame}{PRIVATE}", "-->",
      "# 公开<!-- PRIVATE -->标题", "![图<!-- PRIVATE -->一](https://example.org/photo.jpg)",
      "\\note<2>[item]{PRIVATE\\textbf{内文} \\} 之后", "---", "[@ref]: PRIVATE", "}",
      "说明 [@ref]", "---", "# 二", "[@ref]: 公开引用",
    ].join("\r\n");
    const pages = parseSlideSections(raw);
    expect(pages.map(p => p.title)).toEqual(["公开标题", "二"]);
    expect(pages.map(p => raw.slice(p.startOffset, p.endOffset))).toEqual(pages.map(p => p.source));
    expect(pages[0].source).toContain("PRIVATE");
    const display = derivePages(pages);
    expect(display.map(p => p.source).join("")).not.toContain("PRIVATE");
    expect(display[0].source).toContain("说明 [1]");
    expect(renderMarkdownHTML(display[0].source)).toContain('alt="图一"');
    expect(inspectPublication(pages)).toMatchObject([
      { page: 1, line: 1, offset: 0, blocking: false },
      { page: 1, line: 8, offset: raw.indexOf("\\note"), blocking: false },
    ]);
  });

  test("TeX comments and note environments disappear while escaped percentage signs and public text remain", () => {
    const raw = [
      "\\documentclass{beamer}", "\\begin{frame}{Public} % PRIVATE",
      "成功率 95\\% % PRIVATE", "    % PRIVATE", "\\note", " {PRIVATE {nested} % }", "PRIVATE}",
      "\\begin{comment}", "PRIVATE", "\\end{comment}", "\\begin{notes}PRIVATE\\end{notes}",
      "结论", "\\end{frame}",
    ].join("\n");
    const visible = renderMarkdownHTML(raw);
    expect(visible).toContain("95%");
    expect(visible).toContain("结论");
    expect(visible).not.toContain("PRIVATE");
    expect(inspectPublication(parseSlideSections(raw)).every(i => !i.blocking)).toBe(true);
    expect(raw.split("\n")).toHaveLength(publicSource(raw).split("\n").length);
  });

  test("ordinary percentages, escaped literals, code spans, code fences and verbatim examples remain available", () => {
    const raw = [
      "成功 90% 和 20 % 以上。x % 2。[链接](https://example.org/a%20b)",
      "\\% \\<!-- literal --> `% example` ``\\note{example}``",
      "~~~tex", "% example", "\\note{example}", "~~~", "", "    <!-- sample -->",
      "\\begin{verbatim}", "\\note{example}", "\\end{verbatim}",
    ].join("\n");
    expect(publicSource(raw)).toBe(raw);
    expect(inspectPublication(parseSlideSections(raw))).toEqual([]);
  });

  test("recognizes adjacent TeX comments while retaining percentages and URL-encoded characters", () => {
    expect(publicSource("公开内容%PRIVATE\n\\section{A}%PRIVATE")).toBe("公开内容\n\\section{A}");
    expect(publicSource("测量 50 %。 占 25% 的样本")).toBe("测量 50 %。 占 25% 的样本");
    expect(publicSource("\\includegraphics{https://example.org/a%20b.png}%PRIVATE"))
      .toBe("\\includegraphics{https://example.org/a%20b.png}");
  });

  test("metadata is hidden, and an unterminated metadata mapping blocks publication", async () => {
    const src = "---\ntags:\n  - PRIVATE\n# PRIVATE";
    const result = await buildHTML(src, options);
    expect(result.document).toBe("");
    expect(result.issues[0]).toMatchObject({ line: 1, blocking: true });
    expect(parseSlideSections(src)[0].title).not.toContain("PRIVATE");
    const valid = src + "\n---\n# Public";
    expect(parseSlideSections(valid)[0].title).toBe("Public");
    expect(renderMarkdownHTML(valid)).toBe("<h1>Public</h1>");
  });

  test("warns about local TeX images and visible overlay source, ignoring actual code and supported links", () => {
    const src = [
      "\\begin{frame}{图}", "\\includegraphics{fig.png}", "\\pause", "~~~tex",
      "\\includegraphics{literal.png}", "~~~", "\\includegraphics{https://example.org/a.png}", "\\end{frame}",
    ].join("\n");
    const issues = inspectPublication(parseSlideSections(src));
    expect(issues).toMatchObject([
      { page: 1, line: 2, blocking: false, message: expect.stringContaining("图片路径") },
      { page: 1, line: 3, blocking: false, message: expect.stringContaining("\\pause") },
    ]);
  });

  test.each(["<!-- PRIVATE", "\\note{PRIVATE", "\\begin{comment}PRIVATE", "\\note[bad PRIVATE"])(
    "an unclosed private block cannot be approved or downloaded: %s", async marker => {
      const draft = "# Title\n\n" + marker + "\n---\n# PRIVATE";
      const result = await buildHTML(draft, options);
      expect(result.document).toBe("");
      expect(result.issues[0]).toMatchObject({ page: 1, line: 3, blocking: true });
      expect(JSON.stringify(result)).not.toContain("PRIVATE");
      expect(() => saveHTML(result.document)).toThrow("成稿检查");
    }
  );

  test("private comments are removed from diagram fallbacks and source shown for malformed math", () => {
    const raw = [
      "~~~mermaid", "flowchart TD", "%% PRIVATE", "A --> B", "~~~",
      "~~~tikz", "\\draw (0,0) -- (1,1); % PRIVATE", "~~~",
      "$$", "\\unknown{y} % PRIVATE", "$$",
    ].join("\n");
    expect(JSON.stringify(parsePage(raw))).not.toContain("PRIVATE");
    expect(renderMarkdownHTML(raw)).not.toContain("PRIVATE");
  });
});

describe("lossless GFM publication preflight", () => {
  test("multiple long rows block export with page-local line numbers and absolute CRLF offsets", async () => {
    const src = [
      "# 第一页", "---", "# 结果", "", "| A | B |", "|---|---|", "| 12 | 34 | 99999 |",
      "short", "x | y | z | t", "", "结束",
    ].join("\r\n");
    const pages = parseSlideSections(src);
    const issues = inspectPublication(pages);
    expect(issues).toMatchObject([
      { page: 2, line: 5, offset: src.indexOf("| 12"), blocking: true },
      { page: 2, line: 7, offset: src.indexOf("x |"), blocking: true },
    ]);
    expect(issues[0].message).toMatch(/3 列.*2 列/);
    expect(issues[1].message).toMatch(/4 列.*2 列/);
    expect(() => parsePage(pages[1].source)).toThrow(TableOverflowError);
    expect(renderMarkdownHTML(pages[1].source)).toContain("第 5 行");
    expect(await buildHTML(src, options)).toMatchObject({ document: "", issues });
  });

  test("row mapping survives metadata, TeX normalization, quoted tables, and CR-only line endings", () => {
    const a = "---\ntitle: test\n---\n> A|B\n> -|-\n> 1|2|3";
    const b = "\\begin{frame}{Test}\r    |A|B|\r    |-|-|\r    |1|2|3|\r\\end{frame}";
    expect(inspectPublication(parseSlideSections(a))).toMatchObject([{ line: 6, offset: a.indexOf("> 1") }]);
    expect(inspectPublication(parseSlideSections(b))).toMatchObject([{ line: 4, offset: b.indexOf("    |1") }]);
  });

  test("literal examples, pipes in code, formulas and escapes, empty cells and short rows remain valid", () => {
    const src = [
      "A|B", "---|---", "a\\|b|$|x|$", "| `x|y` | `a` |", "short", "|| second |",
      "", "~~~md", "A|B", "-|-", "a|b|c", "~~~",
    ].join("\n");
    expect(inspectPublication(parseSlideSections(src))).toEqual([]);
    expect(parsePage(src).elements[0]).toMatchObject({ type: "table" });
  });
});

describe("consistent local formula rendering", () => {
  test("local newcommand macros work in both content preview and final vector output, isolated by formula", async () => {
    const latex = String.raw`\newcommand{\foo}[1]{#1^2}\foo{x}`;
    expect(renderMarkdownHTML("$$" + latex + "$$")).toContain("katex");
    expect((await renderMath(latex, true)).data).toContain("<path");
    await expect(renderMath("\\foo{x}", true)).rejects.toThrow();
    await expect(renderMath("\\newcommand{\\foo}{\\foo}\\foo", true)).rejects.toThrow();
    await expect(renderMath("\\newcommand{\\foo}{\\require{html}}\\foo", true)).rejects.toThrow();
  });
});
