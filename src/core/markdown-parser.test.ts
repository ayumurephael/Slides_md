import { parsePage, renderMarkdownHTML } from "./markdown-parser";
import { inlineMathAt, parseSlideSections } from "./sections";
import { tablePipes } from "./table-pipes";

describe("mixed technical manuscripts", () => {
  test("unpaired formatting tags stay visible while nested formatting restores the outer style", () => {
    expect(renderMarkdownHTML("<u>not closed")).toBe("<p>&lt;u&gt;not closed</p>");
    expect(renderMarkdownHTML("<u class='x'>text</u>")).toContain("text&lt;/u&gt;");
    expect(renderMarkdownHTML("<mark>A<mark>B</mark>C</mark>")).toContain("<mark>C</mark>");
  });

  test("table separators ignore math, code spans, and escaped pipes", () => {
    const cells = ["🧪", "$a|b$", "`a|b`", "``x`|y``", "a\\|b", "\\(x|y\\)"];
    const row = "| " + cells.join(" | ") + " |";
    const offsets = tablePipes(row);
    expect(offsets.slice(1).map((end, i) => row.slice(offsets[i] + 1, end).trim())).toEqual(cells);
    const source = ["| A | B | C | D | E | F |", "|---|---|---|---|---|---|", row].join("\n");
    expect(parsePage(source).elements[0]).toMatchObject({
      type: "table", rows: [[
        [{ text: "🧪" }], [{ latex: "a|b" }], [{ code: "a|b" }], [{ code: "x`|y" }], [{ text: "a|b" }], [{ latex: "x|y" }],
      ]],
    });
    expect(parsePage("~~~md\n" + source + "\n~~~").elements[0]).toMatchObject({ code: source + "\n" });
    expect(parsePage("$x|y$").elements[0]).toMatchObject({ runs: [{ latex: "x|y" }] });
  });

  test("honors escaped markers, link boundaries and code without double interpretation", () => {
    const html = renderMarkdownHTML("# 页\n\n\\[TOC]\n\n\\[br] [A[br]B](https://example.com) `[br]` \\$5");
    expect(html).toContain("<p>[TOC]</p><p>[br] ");
    expect(html).toContain('>A</a><br><a href="https://example.com"');
    expect(html).toContain(">B</a> <code>[br]</code> $5");
  });

  test("parses bracket math next to TeX formatting and ignores escaped closing delimiters", () => {
    const source = "\\[x\\]后接\\textbf{标题} 与 $a+\\$b$。";
    const { elements } = parsePage(source);
    expect(elements[0]).toMatchObject({ type: "paragraph", runs: expect.arrayContaining([
      { type: "inline_math", latex: "x", displayMode: true },
      { type: "inline_math", latex: "a+\\$b" },
      expect.objectContaining({ type: "text", text: "标题", bold: true }),
    ]) });
    expect(inlineMathAt("\\(a\\) annotation", 0, 4)).toBeUndefined();
    expect(parsePage("$$a+\\$\\$b$$").elements[0]).toMatchObject({ type: "block_math", latex: "a+\\$\\$b" });
  });

  test.each(["$$", "\\[", "\\begin{align}", "\\begin{tabular}{l}", "\\begin{unrecognized}"])(
    "an unfinished %s cannot capture subsequent slides", open => {
      const slides = parseSlideSections(open + "\nunfinished\n---\n# 下一页\n\n$$y$$");
      expect(slides).toHaveLength(2);
      expect(slides[0].source).toContain("unfinished");
      expect(slides[1].title).toBe("下一页");
      expect(parsePage(slides[1].source).elements[1]).toMatchObject({ type: "block_math", latex: "y" });
    }
  );

  test("retains all nested blocks in source order and resolves math nested in a task", () => {
    const source = [
      "如式 \\eqref{e}。", "", "- [ ] 验证", "  - 子项", "  1. 第一步", "",
      "  $$x^2\\tag{A}\\label{e}$$", "", "  ~~~js", "  const x = 2", "  ~~~", "", "  补充说明", "- [x] 完成",
    ].join("\n");
    const { elements } = parsePage(source);
    expect(elements[0]).toMatchObject({ runs: [{ text: "如式 (A)。" }] });
    expect(elements[1]).toMatchObject({ type: "task_list", items: [
      { checked: false, blocks: [
        { type: "list", ordered: false }, { type: "list", ordered: true },
        { type: "block_math", latex: "x^2\\tag{A}" },
        { type: "code_block", code: "const x = 2\n" }, { type: "paragraph", runs: [{ text: "补充说明" }] },
      ] }, { checked: true },
    ] });
    expect(renderMarkdownHTML(source)).toContain("<pre><code>const x = 2\n</code></pre><p>补充说明</p>");
  });

  test("numbers notes that start with a formula or list without leaking into following notes", () => {
    const source = "A[^a] B[^b] C[^c]\n\n[^a]: $$x$$\n\n[^b]: - item\n\n[^c]: end";
    const html = renderMarkdownHTML(source);
    expect(html).toContain('<p><strong>[1]</strong></p><div class="math-block">');
    expect(html).toContain("<p><strong>[2]</strong></p><ul><li>item</li></ul>");
    expect(html).toContain("<p><strong>[3] </strong>end</p>");
  });

  test("handles repeated unfinished groups and tables while keeping the last paragraph readable", () => {
    const source = "\\textbf{".repeat(3000) + "\n\n" + "\\begin{tabular}{l}\n".repeat(1000) + "\n\\textbf{结束}";
    expect(renderMarkdownHTML(source)).toContain("<strong>结束</strong>");
  });
});
