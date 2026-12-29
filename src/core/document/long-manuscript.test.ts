import { derivePages } from "./document-references";
import { parseMarkdown, parsePage, renderMarkdownHTML } from "./markdown-parser";
import { parseSlideSections, sourceLines } from "./sections";
import { transformTokens } from "./ast-transformer";

function imageData(kib: number) {
  // Fixed-length synthetic payload. These tests measure parsing, never decoding.
  return "data:image/png;base64," + "iVBORw0KGgoAAAAB".repeat(64 * kib);
}

function manuscript(count: number, kib: number) {
  const data = imageData(kib);
  return Array.from({ length: count }, (_, i) => [
    kib ? "![实验装置 " + i + "](" + data + ")" : "# 第" + i + "页",
    ": 测量 {#fig:x" + i + "}",
    "参见 @fig:x0 和 \\eqref{eq:x0}。[^source" + i + "] 始终引用 [@paper]。",
    "$$E = mc^2\\label{eq:x" + i + "}$$",
    "[^source" + i + "]: 访问 @fig:x" + i + " 和文献 [@paper]。",
    i === count - 1 ? "[@paper]: 研究组，温度测量，2026。" : "",
  ].join("\n")).join("\n---\n");
}

test("page titles use image alt text, never a destination, even for untitled and mixed slides", () => {
  const image = imageData(16);
  const pages = [
    "![实验装置](" + image + ")", "![](" + image + ")", "# ![标题图](" + image + ")",
    "预览 ![插图](https://example.org/image.png?private=yes)", "![只有图片](" + image + ")\n\n## 正式标题",
    "![示意图](" + image, "\\includegraphics{https://example.org/chart.png}", image,
  ];
  const sections = parseSlideSections(pages.join("\r\n---\r\n"));
  expect(sections.map(s => s.title)).toEqual([
    "实验装置", "图片", "标题图", "预览 插图", "正式标题", "示意图", "图片", "图片",
  ]);
  expect(sections[0].source).toBe(pages[0] + "\r\n");
});

test("mixed line endings and trailing empty pages retain exact UTF-16 coordinates", () => {
  const source = ["# 测量 🧪", imageData(16), "---", "$$", "---", "$$", "---", ""]
    .map((s, i) => s + (["\r", "\n", "\r\n", "\n", "\r\n", "\r", "\n", ""][i])).join("");
  expect(sourceLines(source)).toEqual(source.split(/\r\n?|\n/));
  const sections = parseSlideSections(source);
  expect(sections).toHaveLength(3);
  expect(sections[1].source).toBe("$$\n---\r\n$$\r");
  expect(sections[2].startOffset).toBe(source.length);
  for (const section of sections) expect(source.slice(section.startOffset, section.endOffset)).toBe(section.source);
});

test("fast image parsing retains all image bytes and keeps literal references in code and prose", () => {
  const data = imageData(6);
  const image = "![图片](" + data + ")";
  const normal = "前 " + image + " 后\n\n" + image + "\n\n![远程](https://example.org/x.jpg)";
  expect(parsePage(normal)).toEqual(transformTokens(parseMarkdown(normal))[0]);
  expect(renderMarkdownHTML(normal).split(data)).toHaveLength(3);
  const examples = ["~~~md\n" + image + "\n~~~", "`" + image + "`", "\\" + image, data,
    "![](" + data + " 'title')", image + "\n\n![字面图片](data:image/png;base64,SlideMdImage0)"];
  for (const source of examples) {
    expect(parsePage(source)).toEqual(transformTokens(parseMarkdown(source))[0]);
  }
});

test("page access order and later revisions cannot renumber an earlier manuscript", () => {
  const original = manuscript(40, 8);
  const first = derivePages(parseSlideSections(original));
  const updated = derivePages(parseSlideSections("$$z\\label{eq:z}$$\n---\n" + original));
  expect(updated[40].source).toContain("图 1 和 (2)");
  expect(first[39].source).toContain("访问 图 40 和文献 [1]");
  expect(first[39].source).toContain("<sup>[40]</sup>");
  expect(first[0].source).toContain("图 1 和 (1)");
  expect(first[0].source).toContain(imageData(8));
  expect(parsePage(first[0].source).elements[0]).toMatchObject({ type: "image", src: imageData(8) });
});

test("notes cited from notes are numbered once and preserve citations and nested URL parentheses", () => {
  const source = [
    "[^second]: 后注，参见 [@reference] 与 [^first]。", "[^first]: 主注 [^second]。",
    "[@other]: 另一篇文献", "[@reference]: 来自脚注", "---",
    "主文[^first]。", "![实验](https://example.org/p(a)?text=@fig:test)",
    ": 示意图 {#fig:test}", "---", "又见 [^second] 及 [@other]。",
  ].join("\n");
  const [definitions, text, last] = derivePages(parseSlideSections(source));
  expect(last.source).toContain("又见 <sup>[2]</sup> 及 [2]");
  expect(definitions.source).toContain("**[1]** 来自脚注");
  expect(definitions.source).not.toContain("后注");
  expect(text.source.match(/主注/g)).toHaveLength(1);
  expect(text.source.match(/后注/g)).toHaveLength(1);
  expect(text.source).toContain("https://example.org/p(a)?text=@fig:test");
});

test("automatic equation numbering reserves explicit numbers even without a label", () => {
  const pages = derivePages(parseSlideSections("见 \\eqref{e}。\n---\n$$a\\tag{1}$$\n$$b$$ (2)\n$$c\\label{e}$$"));
  expect(pages[0].source).toContain("见 (3)");
  expect(pages[1].source).toContain("c\\tag{3}");
});

// Optional local timings, independent of CI speed or a particular CPU.
if (process.env.SLIDES_MD_BENCHMARK === "1") {
  test("long manuscript benchmark", () => {
    for (const [count, kib] of [[250, 0], [120, 64], [20, 256], [1000, 0]]) {
      const source = manuscript(count, kib);
      const samples: number[][] = [];
      for (let i = 0; i < 12; i++) {
        const edited = source + "编辑" + i;
        const t0 = performance.now();
        const pages = parseSlideSections(edited);
        const t1 = performance.now();
        const display = derivePages(pages);
        const t2 = performance.now();
        const elements = parsePage(display[0].source).elements;
        const t3 = performance.now();
        expect(display).toHaveLength(count);
        expect(elements[0].type).toBe(kib ? "image" : "heading");
        if (i >= 2) samples.push([t1 - t0, t2 - t1, t2 - t0, t3 - t2]);
      }
      const medians = samples[0].map((_, i) => {
        const sorted = samples.map(row => row[i]).sort((a, b) => a - b);
        return ((sorted[4] + sorted[5]) / 2).toFixed(2);
      });
      console.log(count + " pages, " + kib + " KiB/page. Median ms [split, derive, both, active]", medians);
    }
  }, 30000);
}
