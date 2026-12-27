import { toPng, type Media } from "../core/media";
import { insertSlideAtPosition } from "../core/slide-layouts";
import type { Box, Drawing, ShapeSnapshot, SlideHost, Span } from "./contract";

type Item = Drawing & { name: string };
type ImageItem = Extract<Item, { type: "media" }>;
type NativeItem = Exclude<Item, ImageItem>;
type Context = PowerPoint.RequestContext;

const supports = (set: string, version: string) =>
  Office.context.requirements.isSetSupported(set, version);

function requireHost(): void {
  if (!supports("PowerPointApi", "1.8")) {
    throw new Error("请更新 PowerPoint。此操作需要 PowerPointApi 1.8 或更高版本。");
  }
}

function requireWritable(): void {
  requireHost();
  const mode = Office.context.document.mode;
  if (mode != null && mode === Office.DocumentMode?.ReadOnly) {
    throw new Error("当前演示文稿为只读。请打开可编辑的副本后再写入。");
  }
}

async function selected(): Promise<string> {
  requireHost();
  return PowerPoint.run(async ctx => {
    const selection = ctx.presentation.getSelectedSlides();
    selection.load("items/id");
    await ctx.sync();
    if (selection.items.length !== 1) throw new Error("请在 PowerPoint 中只选择一张幻灯片。");
    return selection.items[0].id;
  });
}

async function select(slideId: string): Promise<void> {
  requireHost();
  await PowerPoint.run(async ctx => {
    ctx.presentation.setSelectedSlides([slideId]);
    const selection = ctx.presentation.getSelectedSlides();
    selection.load("items/id");
    await ctx.sync();
    verifyTarget(selection, slideId);
  });
}

function verifyTarget(selection: PowerPoint.SlideScopedCollection, slideId: string): void {
  if (selection.items.length !== 1 || selection.items[0].id !== slideId) {
    throw new Error("操作期间选中的幻灯片已改变，已停止写入。请检查当前页和目标页。");
  }
}

function bounds({ left, top, width, height }: Box): Box {
  return { left, top, width, height };
}

// Only text-capable shapes need a second read.
// Reading textFrame on an image or a group would abort the Office batch.
async function readShapes(ctx: Context, slideId: string, ids?: Set<string>, observed?: Set<string>) {
  const collection = ctx.presentation.slides.getItem(slideId).shapes;
  collection.load("items/id,items/name,items/type,items/left,items/top,items/width,items/height");
  await ctx.sync();
  if (observed) for (const shape of collection.items) observed.add(shape.id);
  const shapes = collection.items.filter(shape => !ids || ids.has(shape.id));
  const ranges = new Map<string, PowerPoint.TextRange>();
  for (const shape of shapes) {
    if (shape.type === "TextBox" || (shape.type === "GeometricShape" && shape.name.startsWith("SlideMD_"))) {
      const range = shape.textFrame.textRange;
      range.load("text");
      ranges.set(shape.id, range);
    }
  }
  if (ranges.size) await ctx.sync();
  return shapes.map(shape => {
    const value: ShapeSnapshot = { id: shape.id, name: shape.name, ...bounds(shape) };
    const range = ranges.get(shape.id);
    if (range) value.text = range.text;
    return { shape, value };
  });
}

async function inspect(slideId: string): Promise<ShapeSnapshot[]> {
  requireHost();
  return PowerPoint.run(async ctx => (await readShapes(ctx, slideId)).map(row => row.value));
}

function unchanged(now: ShapeSnapshot, expected: ShapeSnapshot): boolean {
  return now.id === expected.id && now.name === expected.name && now.text === expected.text &&
    now.left === expected.left && now.top === expected.top &&
    now.width === expected.width && now.height === expected.height;
}

async function deleteVerified(ctx: Context, slideId: string, before: Set<string>, ids: Set<string>): Promise<void> {
  if (!ids.size) return;
  // Bind each deletion to its verified ID. Collection indices can change as
  // earlier deletions execute. Read the post-delete list in a separate batch.
  const shapes = ctx.presentation.slides.getItem(slideId).shapes;
  for (const id of [...before].reverse()) {
    if (ids.has(id)) shapes.getItem(id).delete();
  }
  await ctx.sync();
  const remaining = ctx.presentation.slides.getItem(slideId).shapes;
  remaining.load("items/id");
  await ctx.sync();
  const after = new Set(remaining.items.map(shape => shape.id));
  if ([...before].some(id => !ids.has(id) && !after.has(id))) {
    throw new Error("清理期间检测到其他对象缺失，请检查目标页。");
  }
  if ([...ids].some(id => after.has(id))) {
    throw new Error("PowerPoint 未移除全部旧对象，请核对目标页。");
  }
}

async function remove(slideId: string, items: ShapeSnapshot[], replacements: ShapeSnapshot[] = []): Promise<void> {
  if (!items.length) return;
  requireWritable();
  await PowerPoint.run(async ctx => {
    const expected = new Map([...items, ...replacements].map(item => [item.id, item]));
    const before = new Set<string>();
    const rows = await readShapes(ctx, slideId, new Set(expected.keys()), before);
    // Check the entire batch before queueing even the first deletion.
    if (rows.length !== items.length + replacements.length || rows.some(({ value }) =>
      !value.name.startsWith("SlideMD_") || !unchanged(value, expected.get(value.id)!))) {
      throw new Error("目标页上的对象已修改、移动或删除。为保留手动编辑，已停止替换。");
    }
    const obsolete = new Set(items.map(item => item.id));
    await deleteVerified(ctx, slideId, before, obsolete);
  });
}

function styleText(frame: PowerPoint.TextFrame, spans: Span[], hyperlinks: boolean): void {
  frame.autoSizeSetting = "AutoSizeNone";
  frame.wordWrap = false;
  frame.leftMargin = frame.rightMargin = frame.topMargin = frame.bottomMargin = 0;
  frame.verticalAlignment = "Top";
  const range = frame.textRange;
  range.paragraphFormat.horizontalAlignment = "Left";

  let start = 0;
  for (const span of spans) {
    if (!span.text) continue;
    const run = range.getSubstring(start, span.text.length);
    if (hyperlinks && span.href && /^(https?:\/\/|mailto:)/i.test(span.href)) {
      run.setHyperlink({ address: span.href });
    }
    const font = run.font;
    font.name = span.font;
    font.size = span.size;
    font.color = span.color;
    font.bold = !!span.bold;
    font.italic = !!span.italic;
    font.underline = span.underline ? "Single" : "None";
    font.strikethrough = !!span.strikethrough;
    start += span.text.length;
  }
}

// Recorded only after direct creation or an unambiguous image insertion.
// Names contain a fresh batch ID, verified absent before staging starts.
type Created = Map<string, { item: Item; box: Box }>;

async function stageNative(
  ctx: Context, slide: PowerPoint.Slide, items: NativeItem[], created: Created
): Promise<void> {
  const shapes = items.map(item => {
    const shape = item.type === "rect"
      ? slide.shapes.addGeometricShape("Rectangle", bounds(item))
      : slide.shapes.addTextBox(item.spans.map(span => span.text).join(""), bounds(item));
    shape.name = item.name;
    shape.load("id,name,left,top,width,height");
    return { shape, item };
  });
  // Capture IDs before formatting. Even a failed formatting batch can
  // therefore be rolled back without matching by array index or name alone.
  await ctx.sync();
  for (const { shape, item } of shapes) created.set(shape.id, { item, box: bounds(shape) });
  if (shapes.some(({ shape, item }) => shape.name !== item.name)) {
    throw new Error("未能确认新建对象的名称。请检查目标页。");
  }
  const advanced = supports("PowerPointApi", "1.10");
  for (const { shape, item } of shapes) {
    shape.lineFormat.visible = false;
    if (item.type === "rect") {
      shape.fill.setSolidColor(item.fill);
      if (item.backdrop) shape.setZOrder("SendToBack");
      if (advanced) shape.isDecorative = true;
    } else {
      styleText(shape.textFrame, item.spans, advanced);
      // The host may have auto-sized the new box before applying its format.
      shape.width = item.width;
      shape.height = item.height;
    }
    shape.load("left,top,width,height");
  }
  await ctx.sync();
  for (const { shape } of shapes) created.get(shape.id)!.box = bounds(shape);
}

function insertImage(media: Media, box: Box): Promise<void> {
  return new Promise((resolve, reject) => {
    Office.context.document.setSelectedDataAsync(media.data, {
      coercionType: media.kind === "svg" ? Office.CoercionType.XmlSvg : Office.CoercionType.Image,
      imageLeft: box.left, imageTop: box.top, imageWidth: box.width, imageHeight: box.height,
    }, result => {
      if (result.status === Office.AsyncResultStatus.Succeeded) resolve();
      else reject(new Error(`图片插入失败。请检查目标页。${result.error?.message ?? ""}`));
    });
  });
}

async function stageImage(
  ctx: Context, slideId: string, item: ImageItem, created: Created
): Promise<void> {
  const vector = item.media.kind === "svg" && supports("ImageCoercion", "1.2");
  if (!vector && !supports("ImageCoercion", "1.1")) {
    throw new Error("当前 PowerPoint 不支持插入图片。请更新 Office。");
  }
  const media = vector || item.media.kind === "png" ? item.media : await toPng(item.media);
  const presentation = ctx.presentation;
  const slide = presentation.slides.getItem(slideId);

  // Common API targets the selection, unlike addTextBox. Clear any shape
  // selection first to prevent an existing image or text from being replaced.
  presentation.setSelectedSlides([slideId]);
  slide.setSelectedShapes([]);
  const before = presentation.getSelectedSlides();
  const selectedShapes = presentation.getSelectedShapes();
  before.load("items/id");
  selectedShapes.load("items/id");
  slide.shapes.load("items/id");
  await ctx.sync();
  verifyTarget(before, slideId);
  if (selectedShapes.items.length) throw new Error("无法清除对象选区，已取消图片插入。");

  const oldIds = new Set(slide.shapes.items.map(shape => shape.id));
  await insertImage(media, item);
  const after = presentation.getSelectedSlides();
  after.load("items/id");
  slide.shapes.load("items/id,items/type,items/left,items/top,items/width,items/height");
  await ctx.sync();
  verifyTarget(after, slideId);
  const added = slide.shapes.items.filter(shape => !oldIds.has(shape.id));
  if (added.length !== 1 || slide.shapes.items.length !== oldIds.size + 1 ||
      (added[0].type !== "Image" && added[0].type !== "Graphic")) {
    throw new Error("无法唯一确认新增图片，已停止写入。请检查目标页是否有未命名的图片。");
  }
  const image = added[0];
  created.set(image.id, { item, box: bounds(image) });
  image.name = item.name;
  if (supports("PowerPointApi", "1.10")) image.altTextDescription = item.alt;
  await ctx.sync();
}

function matchesCreated(value: ShapeSnapshot, { item, box }: { item: Item; box: Box }): boolean {
  if (value.name !== item.name || value.left !== box.left || value.top !== box.top ||
      value.width !== box.width || value.height !== box.height) return false;
  if (item.type === "text") return value.text === item.spans.map(span => span.text).join("");
  return !value.text;
}

async function rollback(slideId: string, created: Created): Promise<void> {
  if (!created.size) return;
  await PowerPoint.run(async ctx => {
    const before = new Set<string>();
    const rows = await readShapes(ctx, slideId, new Set(created.keys()), before);
    const untouched = rows.filter(({ value }) => matchesCreated(value, created.get(value.id)!));
    await deleteVerified(ctx, slideId, before, new Set(untouched.map(row => row.value.id)));
    if (untouched.length !== rows.length) throw new Error("部分新对象已改变。");
  });
}

const promptTypes = new Set([
  "Title", "CenterTitle", "Subtitle", "Body", "Content", "VerticalTitle", "VerticalBody", "VerticalContent",
]);

// Default layouts show large "click to add..." prompts even when a slide
// will print cleanly. Keep the placeholders, below our paper but in their
// original relative order. Never move populated placeholders or page fields.
async function lowerEmptyPrompts(ctx: Context, slide: PowerPoint.Slide, ids: string[]) {
  if (!ids.length) return;
  const advanced = supports("PowerPointApi", "1.10");
  const prompts = ids.map(id => {
    const shape = slide.shapes.getItem(id);
    shape.load("zOrderPosition");
    const format = shape.placeholderFormat.load("type,containedType");
    const frame = advanced ? shape.getTextFrameOrNullObject().load("hasText") : null;
    return { shape, format, frame };
  });
  await ctx.sync();
  const empty = prompts.filter(({ format, frame }) =>
    promptTypes.has(format.type) && format.containedType === null &&
    (!frame || frame.isNullObject || frame.hasText === false));
  if (!empty.length) return;
  empty.sort((a, b) => b.shape.zOrderPosition - a.shape.zOrderPosition);
  for (const { shape } of empty) shape.setZOrder("SendToBack");
  await ctx.sync();
}

async function draw(slideId: string, items: Item[]): Promise<ShapeSnapshot[]> {
  if (!items.length) return [];
  requireWritable();
  const names = new Set(items.map(item => item.name));
  if (names.size !== items.length || items.some(item =>
    !item.name.startsWith("SlideMD_") || !Object.values(bounds(item)).every(Number.isFinite) ||
    item.width <= 0 || item.height <= 0)) {
    throw new Error("绘制对象名称重复或尺寸无效，已取消写入。");
  }

  const created: Created = new Map();
  try {
    return await PowerPoint.run(async ctx => {
      const slide = ctx.presentation.slides.getItem(slideId);
      const hasPaper = items.some(item => item.type === "rect" && item.backdrop);
      slide.shapes.load(hasPaper ? "items/name,items/id,items/type" : "items/name");
      await ctx.sync();
      if (slide.shapes.items.some(shape => names.has(shape.name))) {
        throw new Error("目标页已有同名对象，请重试。");
      }
      const prompts = hasPaper ? slide.shapes.items.filter(s => s.type === "Placeholder").map(s => s.id) : [];
      // Preserve z-order, batching adjacent native objects into one write.
      let pending: NativeItem[] = [];
      for (const item of items) {
        if (item.type !== "media") {
          pending.push(item);
          continue;
        }
        if (pending.length) await stageNative(ctx, slide, pending, created);
        pending = [];
        await stageImage(ctx, slideId, item, created);
      }
      if (pending.length) await stageNative(ctx, slide, pending, created);
      const rows = await readShapes(ctx, slideId, new Set(created.keys()));
      if (rows.length !== items.length ||
          rows.some(({ value }) => !matchesCreated(value, created.get(value.id)!))) {
        throw new Error("新对象与写入计划不符，已停止替换。");
      }
      await lowerEmptyPrompts(ctx, slide, prompts);
      return rows.map(({ value }) => value);
    });
  } catch (error) {
    try {
      await rollback(slideId, created);
    } catch {
      throw new Error("写入失败且未能清理所有新增对象。请先检查目标页再重试。");
    }
    throw error;
  }
}

export const powerpoint: SlideHost = {
  selected, select, inspect, draw, remove,

  async ids() {
    requireHost();
    return PowerPoint.run(async ctx => {
      const slides = ctx.presentation.slides;
      slides.load("items/id");
      await ctx.sync();
      return slides.items.map(slide => slide.id);
    });
  },

  async pageSize() {
    requireHost();
    if (!supports("PowerPointApi", "1.10")) return null;
    return PowerPoint.run(async ctx => {
      const setup = ctx.presentation.pageSetup;
      setup.load("slideWidth,slideHeight");
      await ctx.sync();
      const { slideWidth: width, slideHeight: height } = setup;
      if (![width, height].every(n => Number.isFinite(n) && n > 0)) {
        throw new Error("PowerPoint 返回了无效的页面尺寸。请检查幻灯片大小。");
      }
      return { width, height };
    });
  },

  async create(type, index) {
    requireWritable();
    return insertSlideAtPosition(type, index);
  },
};
