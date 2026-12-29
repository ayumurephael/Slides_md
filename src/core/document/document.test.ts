import type { Span } from "../../office/contract";
import { DEFAULT_RENDER_OPTIONS as options } from "../../types/ir";
import { transformTokens } from "./ast-transformer";
import { layoutPage, renderers, type Layout } from "../layout/layout-engine";
import { parseMarkdown, parsePage, renderMarkdownHTML } from "./markdown-parser";
import type { Media } from "../media/media";
import { previewHTML } from "./preview-html";
import { activeSection, parseSlideSections } from "./sections";

const page = { width: 960, height: 540 };
const formula: Media = { kind: "svg", data: "<svg/>", widthPt: 32, heightPt: 24, depthPt: 5 };
const diagram: Media = { kind: "svg", data: "<svg/>", widthPt: 320, heightPt: 100 };
const photo: Media = { kind: "png", data: "aQ==", widthPt: 1800, heightPt: 1200 };
const mermaid = "```mermaid\nflowchart LR\nA --> B\n```";

// Exercise pagination, the typed document, preview and positioning without Office or browser APIs.
function engines() {
  return {
    ...renderers,
    measure: (span: Span) => Array.from(span.text).length * span.size / 2,
    math: jest.fn(async () => formula),
    mermaid: jest.fn(async () => diagram),
    image: jest.fn(async () => photo),
  };
}

function layout(source: string, tools = engines()) {
  return layoutPage(parsePage(source).elements, options, page, [], tools);
}

function textOf(result: Layout) {
  return result.items.flatMap(item => item.type === "text" ? item.spans.map(span => span.text) : []).join("");
}

describe("slide boundaries and editor coordinates", () => {
  test("retains CRLF, UTF-16 offsets and front matter while excluding metadata from the slide", () => {
    const first = "---\r\ntitle: A\r\n---\r\n# 实验 🧪\r\n";
    const next = "## 数据\r\n";
    const source = first + "---\r\n" + next;
    const slides = parseSlideSections(source);
    expect(slides).toEqual([
      { index: 0, title: "实验 🧪", startOffset: 0, endOffset: first.length, source: first },
      { index: 1, title: "数据", startOffset: first.length + 5, endOffset: source.length, source: next },
    ]);
    expect(activeSection(slides, slides[1].startOffset - 1)).toBe(slides[0]);
    expect(activeSection(slides, slides[1].startOffset)).toBe(slides[1]);
    expect(activeSection(slides, source.length)).toBe(slides[1]);
    expect(renderMarkdownHTML(slides[0].source)).toBe("<h1>实验 🧪</h1>");
  });

  test.each([
    ["````md\n```\n---\n````", "code_block"],
    ["~~~ts\n---\n~~~", "code_block"],
    ["    literal\n    ---", "code_block"],
    ["$$\n---\n$$", "block_math"],
    ["\\[\n---\n\\]", "block_math"],
    ["\\begin{align*}\n---\n\\end{align*}", "block_math"],
  ])("protects separators within %s", (block, type) => {
    const sections = parseSlideSections(block + "\n---\n# Next");
    expect(sections.map(s => s.source)).toEqual([block + "\n", "# Next"]);
    expect(parsePage(sections[0].source).elements).toMatchObject([{ type }]);
  });

  test("keeps a blank last page selectable", () => {
    const source = "A\n---\n";
    const slides = parseSlideSections(source);
    expect(slides).toHaveLength(2);
    expect(activeSection(slides, source.length)).toMatchObject({ index: 1, source: "" });
    expect(parsePage(slides[1].source).elements).toEqual([]);
  });
});

describe("Markdown tokens, slide IR and HTML preview", () => {
  test("honors GFM column alignment in headers and every body row", () => {
    const source = "| A | B | C | D |\n| :--- | :---: | ---: | --- |\n| 1 | 2 | 3 | 4 |\n| 5 | 6 | 7 | 8 |";
    const { elements } = parsePage(source);
    expect(elements).toMatchObject([{ type: "table", aligns: ["left", "center", "right", null] }]);
    const html = previewHTML(elements);
    expect(html).toContain('<th style="text-align:left">A</th>');
    expect(html).toContain('<th style="text-align:center">B</th>');
    expect(html).toContain('<th style="text-align:right">C</th><th>D</th>');
    expect(html.match(/<td style="text-align:center">/g)).toHaveLength(2);
    expect(html).toContain('<td style="text-align:right">7</td><td>8</td>');
  });

  test("retains LaTeX column alignment after resolving equation references", () => {
    const source = "\\begin{tabular}{|l|c|r|}\n符号 & 编号 & 结果 \\\\\n$x$ & \\eqref{e} & 42 \\\\\n\\end{tabular}\n\n$$x=42\\tag{E}\\label{e}$$";
    const { elements } = parsePage(source);
    expect(elements[0]).toMatchObject({ type: "table", aligns: ["left", "center", "right"] });
    expect(previewHTML(elements)).toContain('<td style="text-align:center">(E)</td><td style="text-align:right">42</td>');
  });

  test("escapes raw tags and attributes while enabling simple formatting tags", () => {
    const source = "<script>example</script>\n\n<u class=\"red\">text</u>\n\n<u>下划线</u><mark>亮</mark><sup>上</sup><sub>下</sub>";
    const html = renderMarkdownHTML(source);
    expect(html).toContain("&lt;script&gt;example&lt;/script&gt;");
    expect(html).toContain("&lt;u class=&quot;red&quot;&gt;");
    expect(html).not.toMatch(/<script|<u\s/i);
    expect(html).toContain("<u>下划线</u><mark>亮</mark><sup>上</sup><sub>下</sub>");
  });

  test("checks URL schemes and escapes labels even when IR bypasses Markdown validation", () => {
    const html = previewHTML([
      { type: "image", src: "file:///local.png", alt: "<local>" },
      { type: "paragraph", runs: [
        { type: "link", href: "custom:local", text: "<bad>" },
        { type: "link", href: "https://example.com/?a=1&b=2", text: "A&B" },
        { type: "inline_image", src: "https://example.com/photo.jpg", alt: '图 "A"' },
      ] },
    ]);
    expect(html).not.toMatch(/file:|custom:|<bad>|<local>/);
    expect(html).toContain("&lt;local&gt;<p>&lt;bad&gt;");
    expect(html).toContain('href="https://example.com/?a=1&amp;b=2"');
    expect(html).toContain('rel="noopener noreferrer">A&amp;B</a>');
    expect(html).toContain('referrerpolicy="no-referrer"');
    expect(html).toContain('alt="图 &quot;A&quot;"');
  });

  test("retains explicit breaks through token conversion, except in literal code", async () => {
    const source = "A[br]B<br/>C  \r\nD[BR]`[br]`";
    const doc = parsePage(source);
    expect(transformTokens(parseMarkdown(source))).toEqual([doc]);
    expect(previewHTML(doc.elements)).toBe("<p>A<br>B<br>C<br>D<br><code>[br]</code></p>");
    const { items } = await layout(source);
    expect(items).toHaveLength(5);
    for (let i = 1; i < items.length; i++) expect(items[i].top).toBeGreaterThan(items[i - 1].top);
  });

  test("preserves task completion in both outputs, including uppercase X", async () => {
    const source = "- [ ] wait\n- [x] done\n- [X] yes";
    const { elements } = parsePage(source);
    expect(elements).toMatchObject([
      { type: "task_list", items: [{ checked: false }, { checked: true }, { checked: true }] },
    ]);
    const states = /[☑☐]/g;
    expect(previewHTML(elements).match(states)).toEqual(["☐", "☑", "☑"]);
    expect(textOf(await layout(source)).match(states)).toEqual(["☐", "☑", "☑"]);
  });

  test("retains nested tasks, ordinary siblings and references inside lists", async () => {
    const source = "- [ ] wait\n  - [x] nested \\eqref{a}\n- [x] done\n- plain\n\n$$x\\tag{1}\\label{a}$$";
    const { elements } = parsePage(source);
    expect(elements[0]).toMatchObject({
      type: "list", items: [
        { checked: false, children: { type: "task_list", items: [{ checked: true }] } },
        { checked: true }, { runs: [{ text: "plain" }] },
      ],
    });
    expect(previewHTML(elements)).toContain("<li>☑ nested (1)</li>");
    const placed = await layout(source);
    expect(textOf(placed)).toBe("☐wait☑nested (1)☑done•plain");
    const markers = placed.items.filter(i => i.type === "text" && /^[☐☑•]$/.test(i.spans[0].text));
    expect(markers[1].left).toBeGreaterThan(markers[0].left);
    expect(markers[2].left).toBe(markers[0].left);
  });

  test("preserves numbered sublists and starts, never treating literal boxes as tasks", () => {
    const source = "- [x] done\n  1. `[ ] literal`\n  2. more\n- [ ] wait";
    expect(renderMarkdownHTML(source)).toContain('<ol start="1"><li><code>[ ] literal</code></li><li>more</li></ol>');
    expect(renderMarkdownHTML("0. zero\n1. one")).toContain('<ol start="0">');
  });

  test("numbers repeated footnote references once and retains emphasis in the definition", () => {
    const source = "第一次[^a]，第二次[^a]。\n\n[^a]: 一条 *注释*";
    const html = renderMarkdownHTML(source);
    expect(html.match(/<sup>\[1\]<\/sup>/g)).toHaveLength(2);
    expect(html.match(/<strong>\[1\] <\/strong>一条 <em>注释<\/em>/g)).toHaveLength(1);
  });

  test("generates a per-slide TOC from actual headings, ignoring fenced headings", () => {
    const sections = parseSlideSections("[TOC]\n\n# 甲\n\n~~~md\n# 隐藏\n~~~\n\n## 乙\n---\n# 丙");
    const html = renderMarkdownHTML(sections[0].source);
    expect(html).toMatch(/^<ul><li>甲<\/li><li>乙<\/li><\/ul>/);
    expect(html).not.toContain("丙");
  });

  test("distinguishes inline and display delimiters, preserves escaped dollars and equation tags", () => {
    const source = "价格 \\$5，$x$、\\(y\\) 和 $$z$$。\n\n\\[t=0\\] (A.1)";
    const { elements } = parsePage(source);
    expect(elements[0]).toMatchObject({ type: "paragraph", runs: expect.arrayContaining([
      { type: "inline_math", latex: "x" }, { type: "inline_math", latex: "y" },
      { type: "inline_math", latex: "z", displayMode: true },
    ]) });
    expect(elements[1]).toMatchObject({ type: "block_math", latex: "t=0\\tag{A.1}" });
    expect(previewHTML(elements)).toContain("价格 $5");
  });

  test("currency before formulas never consumes the opening dollar of adjacent Chinese math", () => {
    const source = "价格 $5，优惠 $10。$x^2$和\\(a/b\\)，当$2x$为$10$时。";
    const paragraph = parsePage(source).elements[0];
    if (paragraph.type !== "paragraph") throw new Error("Expected a paragraph");
    expect(paragraph.runs.filter(run => run.type === "inline_math").map(run => run.latex))
      .toEqual(["x^2", "a/b", "2x", "10"]);
    expect(previewHTML([paragraph])).toContain("价格 $5，优惠 $10。");
  });

  test("marks only Mermaid fences for deferred rendering and escapes their code", () => {
    const html = renderMarkdownHTML(mermaid + "\n\n```text\n<sample>\n```");
    expect(html).toBe("<pre data-mermaid><code>flowchart LR\nA --&gt; B\n</code></pre><pre><code>&lt;sample&gt;\n</code></pre>");
  });
});

describe("native text and media placement", () => {
  test("aligns a vector formula with adjacent editable, styled bilingual text", async () => {
    const tools = engines();
    const result = await layout("中文 **A** $x^2$ plus `code`", tools);
    expect(result.warnings).toEqual([]);
    expect(tools.math).toHaveBeenCalledWith("x^2", false, options.fontSize, options.fontColor);
    expect(result.items.map(i => i.type)).toEqual(["text", "media", "text"]);
    const [left, math, right] = result.items;
    expect(left).toMatchObject({ spans: expect.arrayContaining([
      expect.objectContaining({ text: "中文", font: options.zhFontFamily }),
      expect.objectContaining({ text: "A", font: options.enFontFamily, bold: true }),
    ]) });
    expect(right).toMatchObject({ spans: expect.arrayContaining([
      expect.objectContaining({ text: "code", font: options.codeFontFamily }),
    ]) });
    expect(math).toMatchObject({ alt: "x^2", media: formula });
    expect(math.left).toBeCloseTo(left.left + left.width);
    expect(right.left).toBeCloseTo(math.left + math.width);
    expect(right.top).toBeCloseTo(left.top);
    expect(math.top + math.height - formula.depthPt!).toBeCloseTo(left.top + options.fontSize * 1.06);
    expect(textOf(result)).toBe("中文 A  plus code");
  });

  test("places highlight behind native text and shrinks both script styles", async () => {
    const source = "x^2^ + H~2~O ==focus==";
    expect(renderMarkdownHTML(source)).toContain("x<sup>2</sup> + H<sub>2</sub>O <mark>focus</mark>");
    const { items } = await layout(source);
    const scripts = items.filter(i => i.type === "text" && i.spans[0].text === "2");
    expect(scripts).toHaveLength(2);
    expect(scripts[0].top).toBeLessThan(scripts[1].top);
    for (const item of scripts) expect(item.height).toBeLessThan(options.fontSize * 1.4);
    expect(items[0]).toMatchObject({ type: "rect", width: "focus".length * options.fontSize / 2 });
  });

  test("distinguishes standalone and inline images and maintains aspect ratio within both limits", async () => {
    const source = "![大图](https://example.org/a.jpg)\n\n见 ![小图](https://example.org/b.jpg) 说明";
    const { elements } = parsePage(source);
    expect(elements).toMatchObject([
      { type: "image", alt: "大图" }, { type: "paragraph", runs: expect.arrayContaining([
        expect.objectContaining({ type: "inline_image", alt: "小图" }),
      ]) },
    ]);
    const tools = engines();
    const result = await layout(source, tools);
    expect(tools.image.mock.calls).toEqual([["https://example.org/a.jpg"], ["https://example.org/b.jpg"]]);
    const pictures = result.items.filter(i => i.type === "media");
    expect(pictures).toHaveLength(2);
    for (const item of pictures) expect(item.width / item.height).toBeCloseTo(1.5);
    expect(pictures[0].left + pictures[0].width / 2).toBeCloseTo(page.width / 2);
    expect(pictures[0].height).toBeLessThan(page.height);
    expect(pictures[1].height).toBeLessThanOrEqual(options.fontSize * 3);
  });

  test("reuses an unchanged diagram prefix without rerendering or shifting trailing elements", async () => {
    const tools = engines();
    const { elements } = parsePage(mermaid + "\n\nResult $x$.\n\nEnd");
    const full = await layoutPage(elements, options, page, [], tools);
    expect(full.items[0]).toMatchObject({ type: "media", media: diagram, alt: "Mermaid" });
    const suffix = await layoutPage(elements, options, page, full.nextYs.slice(0, 1), tools);
    expect(tools.mermaid).toHaveBeenCalledTimes(1);
    expect(tools.mermaid).toHaveBeenCalledWith("flowchart LR\nA --> B\n");
    expect(suffix.items).toEqual(full.items.filter(i => i.element >= 1));
    expect(suffix.nextYs).toEqual(full.nextYs);
  });

  test("falls back to readable source and alt text, issuing retryable warnings", async () => {
    const tools = engines();
    tools.mermaid.mockRejectedValueOnce(new Error());
    tools.image.mockRejectedValueOnce(new Error());
    tools.math.mockRejectedValueOnce(new Error());
    const result = await layout(mermaid + "\n\n![图示](https://example.org/a.jpg)\n\n答案 $x^2$。", tools);
    expect(result.retry).toBe(true);
    expect(result.warnings).toHaveLength(3);
    expect(result.items.some(i => i.type === "media")).toBe(false);
    for (const text of ["A --> B", "[图示]", "$x^2$"]) expect(textOf(result)).toContain(text);
  });
});
