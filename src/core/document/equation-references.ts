import type { InlineRun, ListElement, SlideElement, TaskListElement } from "../../types/ir";

// Only literal, short tag text can be reused in another equation.
const TAG = /(?<!\\)\\tag(\*?)\s*\{([\p{L}\p{N}.:+ -]{1,64})\}/u;
const LABEL = /(?<!\\)\\label\s*\{([\w:.-]{1,128})\}/g;
const REFERENCE = /(?<!\\)\\(eqref|ref)\s*\{([\w:.-]{1,128})\}/g;

/** Explicit numbers reserve their slot even if the equation has no label. */
export function reserveEquationTags(latex: string, reserved: Set<string>) {
  if (!latex.includes("\\tag")) return;
  for (const match of latex.matchAll(new RegExp(TAG, "gu"))) reserved.add(match[2]);
}

/** One label per independent equation or per tagged AMS alignment row. */
export function mapEquationLabels(
  source: string, replace: (raw: string, name: string, tag?: string) => string, suffix?: string
): string {
  if (!source.includes("\\label")) return source;
  function row(text: string): string {
    const tag = text.match(TAG)?.[2] ?? suffix;
    return text.replace(LABEL, (raw, name) => replace(raw, name, tag));
  }
  if ((source.match(LABEL)?.length ?? 0) < 2) return row(source);
  return source.split(/(?<!\\)\\\\(?!\\)/).map(row).join("\\\\");
}

/** MathJax's numbered SVG uses page-relative percentage widths. Use an intrinsic box instead. */
export function inlineEquationTags(latex: string): string {
  return latex.replace(new RegExp(TAG, "gu"), (_, star, tag) =>
    `\\qquad\\text{${star ? tag : "(" + tag + ")"}}`);
}

/** Resolve unambiguous, explicitly tagged references in a single page, including forward references. */
export function resolveEquationReferences(elements: SlideElement[]): SlideElement[] {
  const labels = new Map<string, string | null>();
  function collect(nodes: SlideElement[]): void {
    for (const el of nodes) {
      if (el.type === "blockquote" || el.type === "admonition") collect(el.elements);
      if (el.type === "list" || el.type === "task_list") {
        for (const item of el.items) {
          if (item.children) collect([item.children]);
          if (item.blocks) collect(item.blocks);
        }
      }
      if (el.type !== "block_math") continue;
      mapEquationLabels(el.latex, (raw, label, tag) => {
        if (tag) labels.set(label, labels.has(label) ? null : tag);
        return raw;
      });
    }
  }
  collect(elements);
  if (!labels.size) return elements;

  function resolve(text: string, math = false): string {
    return text.replace(REFERENCE, (source, type, name) => {
      const tag = labels.get(name);
      if (!tag) return source;
      const ref = type === "eqref" ? `(${tag})` : tag;
      return math ? `\\text{${ref}}` : ref;
    });
  }
  function runs(input: InlineRun[]): InlineRun[] {
    return input.map(run => {
      if (run.type === "inline_math") return { ...run, latex: resolve(run.latex, true) };
      if (run.type === "text") return { ...run, text: resolve(run.text) };
      return run;
    });
  }
  function list<T extends ListElement | TaskListElement>(el: T): T {
    return { ...el, items: el.items.map(item => ({
      ...item, runs: runs(item.runs), children: item.children && list(item.children), blocks: item.blocks?.map(map),
    })) };
  }
  function map(el: SlideElement): SlideElement {
    switch (el.type) {
      case "heading":
      case "paragraph": return { ...el, runs: runs(el.runs) };
      case "list":
      case "task_list": return list(el);
      case "blockquote":
      case "admonition": return { ...el, elements: el.elements.map(map) };
      case "table": return { ...el, headers: el.headers.map(runs), rows: el.rows.map(row => row.map(runs)) };
      case "block_math": return { ...el, latex: resolve(el.latex.replace(LABEL, (source, name) =>
        labels.get(name) ? "" : source), true) };
      default: return el;
    }
  }
  return elements.map(map);
}
