import { DOMParser, onWarningStopParsing } from "@xmldom/xmldom";
import { DEFAULT_RENDER_OPTIONS as options, type InlineRun } from "../../types/ir";
import type { Drawing, Span } from "../../office/contract";
import { createOutline } from "../../ui/outline";
import { chartData, renderChart } from "../media/chart";
import { layoutPage, renderers } from "./layout-engine";
import { parsePage } from "../document/markdown-parser";
import { editPageOrder } from "../document/page-order";
import { parseSlideSections } from "../document/sections";
import { slideTheme } from "./slide-theme";
import { columnSizes, tableLayout } from "./table-layout";
import { layoutText } from "./text-layout";

jest.mock("../../ui/outline.css", () => ({}));

const wide = { width: 960, height: 540 };
const text = (value: string): InlineRun => ({ type: "text", text: value });
const native = (items: Drawing[]) => items.filter((i): i is Extract<Drawing, { type: "text" }> => i.type === "text");
const lines = (items: Drawing[]) => native(items).map(box => box.spans.map(span => span.text).join(""));
const tools = () => ({
  ...renderers, options, warn: jest.fn(),
  measure: (span: Span) => Array.from(span.text).length * 10,
  math: jest.fn(async () => ({ kind: "svg" as const, data: "<svg/>", widthPt: 190, heightPt: 38, depthPt: 7 })),
});
const parseSVG = (source: string) => new DOMParser({ onError: onWarningStopParsing })
  .parseFromString(renderChart(source, options).data, "image/svg+xml");
const chart = (rows: string, type = "bar") => type + "\n| 标签 | 数值 |\n| --- | ---: |\n" + rows;

describe("chart input and SVG output", () => {
  test("preserves category order, escaped pipes, signed decimals and exponential notation", () => {
    expect(chartData("LINE\r\n分组 | X | Y\r\n:- | :-: | -:\r\nA\\|B | −2.5 | 0e-200\r\nZ | +.3 | 2.E+3"))
      .toEqual({ type: "line", category: "分组", labels: ["A|B", "Z"],
        series: [{ name: "X", values: [-2.5, .3] }, { name: "Y", values: [0, 2000] }] });
  });

  test.each(["", "1e", "--1", ".", "0x10", "12%", "1 kg", "NaN", "Infinity", "1e999", "1e101", "1e-101", "-1e-400"])(
    "a malformed or out-of-range value %j cannot silently become zero", value => {
      expect(() => chartData(chart("| A | 5 |\n| B | " + value + " |"))).toThrow(/2 行.*数值/);
    });

  test.each([
    chart("| A | 2 |", "pie"), chart("| | 2 |"), chart("A | 2 | 3"),
    "bar\nA|B\n---|bad\nx|1", "line\nA||C\n-|-|-\nx|1|2", "bar\nA|B\n-|-",
    "bar\nA|B|C|D|E|F\n-|-|-|-|-|-\nx|1|2|3|4|5",
  ])("rejects incomplete records and unsupported datasets", source => {
    expect(() => chartData(source)).toThrow("图表");
  });

  test("accepts 120 records, thins dense axes and rejects excess records or oversized labels", () => {
    const data = Array.from({ length: 120 }, (_, i) => `C${i} | ${i}`).join("\n");
    const doc = parseSVG(chart(data, "line"));
    expect(doc.getElementsByTagName("polyline")[0].getAttribute("points")!.split(" ")).toHaveLength(120);
    expect(doc.getElementsByTagName("text").length).toBeLessThan(120);
    expect(() => chartData(chart(data + "\nextra | 121"))).toThrow("120");
    expect(() => renderChart(chart("长".repeat(20) + " | 1"), options)).toThrow("过长");
  });

  test("data labels and font preferences remain literal XML text and attribute values", () => {
    const font = 'A" fill="red';
    const source = chart("<g>A&B</g> | 2");
    const { data } = renderChart(source, { ...options, enFontFamily: font });
    const doc = new DOMParser({ onError: onWarningStopParsing }).parseFromString(data, "image/svg+xml");
    expect(doc.documentElement!.getAttribute("font-family")).toContain(font);
    expect(doc.documentElement!.hasAttribute("fill")).toBe(false);
    expect(doc.getElementsByTagName("g")).toHaveLength(0);
    expect(doc.documentElement!.textContent).toContain("<g>A&B</g>");
  });

  test("mixed signs share a zero baseline and bars use positive heights proportional to magnitude", () => {
    const bars = Array.from(parseSVG(chart("N | −2\nZ | 0\nP | 4")).getElementsByTagName("rect"));
    const [negative, zero, positive] = bars.map(bar => ({
      x: Number(bar.getAttribute("x")), y: Number(bar.getAttribute("y")), h: Number(bar.getAttribute("height")),
    }));
    expect(negative.x).toBeLessThan(zero.x);
    expect(positive.x).toBeGreaterThan(zero.x);
    expect(negative.h).toBeGreaterThan(0);
    expect(zero.h).toBe(0);
    expect(negative.y).toBeCloseTo(zero.y);
    expect(positive.y + positive.h).toBeCloseTo(zero.y);
    expect(positive.h).toBeCloseTo(2 * negative.h);
  });

  test.each(["A | 0\nB | 0", "A | −1e-100\nB | +1e-100", "A | -1e100\nB | -5e99"])(
    "finite zero, fractional and negative ranges produce valid line coordinates", values => {
      const polyline = parseSVG(chart(values, "line")).getElementsByTagName("polyline")[0];
      const coords = polyline.getAttribute("points")!.split(/[ ,]/).map(Number);
      expect(coords).toHaveLength(4);
      expect(coords.every(Number.isFinite)).toBe(true);
      expect(coords[0]).toBeLessThan(coords[2]);
      expect(coords[1]).toBeGreaterThanOrEqual(coords[3]);
    });

  test("precise values are not relabeled as a different measurement", () => {
    const doc = parseSVG(chart("A | 1000000001\nB | 1000000002"));
    const labels = Array.from(doc.getElementsByTagName("text"), node => node.textContent);
    expect(labels).toEqual(expect.arrayContaining(["1000000001", "1000000002"]));
  });

  test("invalid charts remain editable source and good charts retain the source as alt text", async () => {
    const plan = (code: string) => layoutPage([{ type: "code_block", language: "chart", code }], options, wide, [], tools());
    const bad = await plan(chart("A | NaN"));
    expect(bad.retry).toBe(true);
    expect(bad.warnings.join(" ")).toContain("数值");
    expect(lines(bad.items).join(" ")).toContain("A | NaN");
    const source = chart("A | -1");
    const good = await plan(source);
    expect(good.items).toMatchObject([{ type: "media", media: { kind: "svg" }, alt: source }]);
    expect(good.warnings).toEqual([]);
  });
});

describe("table and text layout", () => {
  test.each([[20, 40, 80], [200, 500, 800]])("column widths fit the box and enforce a minimum", (a, b, c) => {
    const sizes = columnSizes([a, b, c], 300, 30);
    expect(sizes.reduce((x, y) => x + y)).toBeCloseTo(300);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(30);
    expect(sizes[2]).toBeGreaterThan(sizes[1]);
    expect(() => columnSizes([a, b, c], 89, 30)).toThrow("列数过多");
  });

  test("explicit alignment wins over automatic numeric alignment, including native headers", async () => {
    const items: Drawing[] = [];
    const row = (a: string[]) => a.map(s => [text(s)]);
    await tableLayout(tools(), {
      type: "table", headers: row(["A", "B", "C"]), rows: [row(["1", "2", "3"])], aligns: ["left", "center", "right"],
    }, 10, 10, 300, { size: 10 }, item => items.push(item), true);
    const boxes = native(items);
    expect(boxes).toHaveLength(6);
    for (const i of [0, 3]) {
      expect(boxes[i].left - 10).toBeCloseTo(310 - (boxes[i + 2].left + boxes[i + 2].width));
      expect(boxes[i + 1].left + boxes[i + 1].width / 2).toBeCloseTo(160);
      expect(!!boxes[i].spans[0].bold).toBe(i === 0);
    }
  });

  test.each([["−0.25 °C", true], ["2e-3", true], [".5", true], ["1.2.3", false], ["text", false]] as const)(
    "automatic alignment for %s is consistent with numeric content", async (value, numeric) => {
      const items: Drawing[] = [];
      await tableLayout(tools(), { type: "table", headers: [[text("A")]], rows: [[[text(value)]]] },
        0, 0, 200, { size: 10 }, item => items.push(item), true);
      expect(native(items)[1].left > 100).toBe(numeric);
    });

  test("the tallest cell controls the row and shorter content is vertically centered", async () => {
    const items: Drawing[] = [];
    await tableLayout(tools(), { type: "table", headers: [[text("A")], [text("B")]],
      rows: [[[text("first"), { type: "explicit_break" }, text("last")], [text("mid")]]] },
    0, 0, 250, { size: 10 }, item => items.push(item), true);
    const [, , first, last, mid] = native(items);
    expect(mid.top).toBeCloseTo((first.top + last.top) / 2);
  });

  test.each(["甲乙（丙）", "甲乙[1]", "甲乙《文》", "甲乙丙。", "甲乙丙，丁"])(
    "respects opening and closing punctuation across line breaks in %s", async value => {
      const result = await layoutText(tools(), [text(value)], 0, 0, 30, { size: 10 });
      const rows = lines(result.items);
      expect(rows.join("")).toBe(value);
      expect(rows.every(row => !/[（《\[]$|^[，。）》\]]/.test(row))).toBe(true);
      expect(result.items.every(box => box.width <= 30)).toBe(true);
    });

  test("wrapping survives a change of font style and keeps emoji clusters intact", async () => {
    const wraps = await layoutText(tools(), [text("甲乙丙"), { type: "text", text: "，", bold: true }],
      0, 0, 30, { size: 10 });
    expect(lines(wraps.items)).toEqual(["甲乙", "丙，"]);
    expect(native(wraps.items)[1].spans[1].bold).toBe(true);
    const emoji = await layoutText(tools(), [text("甲👨‍👩‍👧乙")], 0, 0, 20, { size: 10 });
    expect(lines(emoji.items)).toEqual(["甲", "👨‍👩‍👧", "乙"]);
  });
});

describe("themed slide geometry", () => {
  test.each(["journal", "industry", "minimal"] as const)("%s uses one full-page backdrop and keeps content inside both aspect ratios", async theme => {
    const styled = { ...options, theme };
    const palette = slideTheme(styled);
    const source = "# Report\n\nResults\n\n$$x=2$$";
    for (const width of [720, 960]) {
      const plan = await layoutPage(parsePage(source).elements, styled, { ...wide, width }, [], tools());
      expect(plan.warnings).toEqual([]);
      expect(plan.items.filter(i => i.type === "rect" && i.backdrop)).toEqual([
        expect.objectContaining({ left: 0, top: 0, width, height: 540, fill: palette.paper, element: 0 }),
      ]);
      expect(plan.items.every(i => i.left >= 0 && i.top >= 0 && i.width > 0 && i.height > 0 &&
        i.left + i.width <= width + .01 && i.top + i.height <= 540.01)).toBe(true);
      expect(plan.nextYs.every((y, i) => Number.isFinite(y) && (!i || y > plan.nextYs[i - 1]))).toBe(true);
      expect(plan.items.some(i => i.type === "rect" && i.fill === palette.inset)).toBe(theme !== "minimal");
      expect(native(plan.items)[0].spans[0].color).toBe(palette.ink);
      const formula = plan.items.find(i => i.type === "media")!;
      expect(formula.left + formula.width / 2).toBeCloseTo(width / 2);
    }
  });

  test("empty slides do not get a background and overflow is reported before writing", async () => {
    const styled = { ...options, theme: "journal" as const };
    expect((await layoutPage([], styled, wide, [], tools())).items).toHaveLength(0);
    const source = Array.from({ length: 30 }, (_, i) => "row " + i).join("\n\n");
    const result = await layoutPage(parsePage(source).elements, styled, wide, [], tools());
    expect(result.warnings.filter(w => w.includes("超出"))).toHaveLength(1);
  });
});

describe("page copying and reordering", () => {
  test("moves bodies without moving front matter, changing CRLF or splitting literal separators", () => {
    const prefix = "---\r\ntitle: Lab\r\n---\r\n";
    const a = "# A 🧪\r\n```md\r\n---\r\n```";
    const b = "## B";
    const separator = "\r\n  --- \r\n";
    const src = prefix + a + separator + b;
    const moved = editPageOrder(src, 1, "up");
    expect(moved).toEqual({ source: prefix + b + separator + a, offset: prefix.length });
    expect(editPageOrder(moved.source, 0, "down").source).toBe(src);
    const copied = editPageOrder(src, 0, "copy");
    const pages = parseSlideSections(copied.source);
    expect(pages.map(p => p.title)).toEqual(["A 🧪", "A 🧪", "B"]);
    expect(copied.offset).toBe(pages[1].startOffset);
    expect(pages[1].source.trim()).toBe(a);
  });

  test("invalid targets, an unterminated fence and actual Beamer frames never rewrite page boundaries", () => {
    expect(() => editPageOrder("A", 0, "up")).toThrow();
    expect(() => editPageOrder("A", -1, "copy")).toThrow();
    expect(() => editPageOrder("A\n---\n```ts\nunclosed", 1, "up")).toThrow("无法安全");
    for (const indent of ["", "  "]) {
      expect(() => editPageOrder(indent + "\\begin{frame}{Demo}\ntext\n" + indent + "\\end{frame}", 0, "copy")).toThrow("Beamer");
    }
  });

  test("Beamer examples inside a fenced block are safe to copy verbatim", () => {
    const example = "```tex\n\\begin{frame}{Demo}\n\\end{frame}\n```";
    expect(editPageOrder(example, 0, "copy").source).toBe(example + "\n---\n" + example);
  });
});

// Exercise the real outline handlers without a browser dependency. Keep only
// the DOM surface used by the controller and restore it after each test.
describe("outline actions", () => {
  class Control {
    textContent = "";
    value = "";
    className = "";
    disabled = false;
    hidden = false;
    dataset = {};
    children: Control[] = [];
    onclick = () => {};
    oninput = () => {};
    onkeydown = (_event: Partial<KeyboardEvent>) => {};
    setAttribute() {}
    scrollIntoView() {}
    focus() {}
    append(...items: Control[]) { this.children.push(...items); }
    replaceChildren(...items: Control[]) { this.children = items; }
    querySelector() { return this.children[0]; }
    click() { if (!this.disabled) this.onclick(); }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  });

  function outline(source: string, single = false) {
    const input = new Control(), ol = new Control(), small = new Control(), opener = new Control();
    const dialog = {
      querySelector: (name: "input" | "ol" | "small") => ({ input, ol, small })[name],
      close: jest.fn(), showModal: jest.fn(),
    };
    Object.assign(globalThis, { document: {
      querySelector: () => dialog, createElement: () => new Control(),
      getElementById: () => opener, addEventListener: jest.fn(),
    } });
    const draft = { source, single, offset: 0 };
    const jump = jest.fn(), replace = jest.fn();
    createOutline(() => draft, jump, replace);
    opener.click();
    return { rows: ol.children, input, small, draft, jump, replace };
  }

  test("single-page mode offers navigation only, with UTF-16 offsets for subheadings", () => {
    const source = "# Results 🧪\r\n\r\n## Figure";
    const { rows, jump, replace } = outline(source, true);
    expect(rows[0].children.map(c => c.textContent)).toEqual(["Results 🧪", "Figure"]);
    rows[0].children[1].click();
    expect(jump).toHaveBeenCalledWith(source.indexOf("## Figure"));
    expect(replace).not.toHaveBeenCalled();
  });

  test("YAML is not listed as a heading and a same-name subheading still jumps to its own source", () => {
    const source = "---\ntitle: Lab\n---\n# Main\n## Main\n## Sub";
    const { rows, jump } = outline(source, true);
    expect(rows[0].children.map(c => c.textContent)).toEqual(["Main", "Main", "Sub"]);
    rows[0].children[1].click();
    expect(jump).toHaveBeenCalledWith(source.indexOf("## Main"));
  });

  test("search filters the source and ignores Enter during input method composition", () => {
    const source = "# Intro\n---\n# Results\n\nPlot";
    const { input, rows, jump } = outline(source);
    input.value = "plot";
    input.oninput();
    expect(rows.map(row => row.hidden)).toEqual([true, false]);
    input.onkeydown({ key: "Enter", isComposing: true, preventDefault: jest.fn() });
    expect(jump).not.toHaveBeenCalled();
    input.onkeydown({ key: "Enter", isComposing: false, preventDefault: jest.fn() });
    expect(jump).toHaveBeenCalledWith(source.indexOf("# Results"));
  });

  test("copy is one revision at the cloned page and refuses to overwrite newer editor content", () => {
    const source = "# A\n---\n# B";
    const first = outline(source);
    first.rows[0].children.find(c => c.textContent === "复制")!.click();
    expect(first.replace).toHaveBeenCalledTimes(1);
    expect(first.replace).toHaveBeenCalledWith("# A\n---\n# A\n---\n# B", 8);
    const stale = outline(source);
    stale.draft.source = "# More";
    stale.rows[0].children.find(c => c.textContent === "复制")!.click();
    expect(stale.replace).not.toHaveBeenCalled();
    expect(stale.small.textContent).toContain("改变");
  });

  test("switching to single-page mode invalidates pending outline actions even with identical text", () => {
    const stale = outline("# A\n---\n# B");
    stale.draft.single = true;
    stale.rows[0].children.find(c => c.textContent === "复制")!.click();
    stale.rows[1].children[0].click();
    expect(stale.replace).not.toHaveBeenCalled();
    expect(stale.jump).not.toHaveBeenCalled();
    expect(stale.small.textContent).toContain("改变");
  });
});

test("a table shares one image read for measuring and painting within each layout", async () => {
  const image = jest.fn(async () => ({ kind: "png" as const, widthPt: 90, heightPt: 40, data: "bytes" }));
  const { elements } = parsePage("| Readout | Plot |\n| --- | --- |\n| A | ![figure](https://example.org/a.png) |");
  const engine = { ...tools(), image };
  const first = await layoutPage(elements, options, wide, [], engine);
  expect(image).toHaveBeenCalledTimes(1);
  expect(first.items.filter(i => i.type === "media")).toHaveLength(1);
  await layoutPage(elements, options, wide, [], engine);
  expect(image).toHaveBeenCalledTimes(2);
});

test("a partial themed layout has the same vertical balance as a complete one", async () => {
  const { elements } = parsePage("# Figure\n\n**Methods**\n\n- Baseline\n- Control");
  const theme = { ...options, theme: "journal" as const };
  const plan = await layoutPage(elements, theme, wide, [], tools());
  const suffix = await layoutPage(elements, theme, wide, plan.nextYs.slice(0, 1), tools());
  expect(suffix.items).toEqual(plan.items.filter(item => item.element > 0));
  expect(suffix.nextYs).toEqual(plan.nextYs);
});
