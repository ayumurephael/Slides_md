/** 幻灯片中间表示 (Intermediate Representation) */

export interface SlideIR {
  elements: SlideElement[];
}

export type SlideElement =
  | HeadingElement
  | ParagraphElement
  | ListElement
  | CodeBlockElement
  | BlockQuoteElement
  | ImageElement
  | BlockMathElement
  | TableElement
  | TaskListElement
  | AdmonitionElement
  | TikZElement
  | AlgorithmElement;

export interface HeadingElement {
  type: "heading";
  level: 1 | 2 | 3 | 4 | 5 | 6;
  runs: InlineRun[];
}

export interface ParagraphElement {
  type: "paragraph";
  runs: InlineRun[];
}

export interface ListElement {
  type: "list";
  ordered: boolean;
  start?: number;
  items: ListItem[];
}

export interface ListItem {
  runs: InlineRun[];
  children?: ListElement | TaskListElement;
  /** Ordered continuation for complex items. A single nested list uses children instead. */
  blocks?: SlideElement[];
  checked?: boolean;
}

export interface CodeBlockElement {
  type: "code_block";
  language: string;
  code: string;
}

export interface BlockQuoteElement {
  type: "blockquote";
  elements: SlideElement[];
}

export interface ImageElement {
  type: "image";
  src: string;
  alt: string;
  widthPx?: number;
}

export interface BlockMathElement {
  type: "block_math";
  latex: string;
}

export interface TaskListElement {
  type: "task_list";
  items: TaskListItem[];
}

export interface TaskListItem extends ListItem {
  checked: boolean;
}

export type AdmonitionType = "NOTE" | "TIP" | "IMPORTANT" | "WARNING" | "CAUTION";

export interface AdmonitionElement {
  type: "admonition";
  admonitionType: AdmonitionType;
  elements: SlideElement[];
}

export interface TikZElement {
  type: "tikz";
  code: string;
}

export interface AlgorithmElement {
  type: "algorithm";
  code: string;
}

export interface TableElement {
  type: "table";
  headers: InlineRun[][];
  rows: InlineRun[][][];
  aligns?: ("left" | "center" | "right" | null)[];
}

export type InlineRun = TextRun | InlineMathRun | InlineCodeRun | LinkRun | InlineImageRun | ExplicitBreakRun;

export interface TextRun {
  type: "text";
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  highlight?: boolean;
  script?: "sup" | "sub";
}

export interface ExplicitBreakRun {
  type: "explicit_break";
}

export interface InlineMathRun {
  type: "inline_math";
  latex: string;
  displayMode?: boolean;
}

export interface InlineCodeRun {
  type: "inline_code";
  code: string;
}

export interface LinkRun {
  type: "link";
  href: string;
  text: string;
}

export interface InlineImageRun {
  type: "inline_image";
  src: string;
  alt: string;
  widthPx?: number;
}

/** 渲染选项 */
export interface RenderOptions {
  theme?: "journal" | "industry" | "minimal";
  pageFormat?: "auto" | "wide" | "standard";
  fontFamily: string; // CSS font-family string (e.g. '"Calibri", "微软雅黑"')
  fontSize: number; // points
  fontColor: string; // hex e.g. "#000000"
  headingFontFamily?: string;
  codeFontFamily: string;
  zhFontFamily: string; // Chinese font name for Office.js
  enFontFamily: string; // English font name for Office.js
}

export const DEFAULT_RENDER_OPTIONS: RenderOptions = {
  fontFamily: '"Calibri", "微软雅黑"',
  fontSize: 18,
  fontColor: "#333333",
  headingFontFamily: undefined,
  codeFontFamily: "Consolas",
  zhFontFamily: "微软雅黑",
  enFontFamily: "Calibri",
};
