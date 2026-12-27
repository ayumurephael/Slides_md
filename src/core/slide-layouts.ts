export const LAYOUT_OPTIONS = [
  { type: "title", name: "标题幻灯片", description: "标题和副标题" },
  { type: "titleAndContent", name: "标题和内容", description: "标题和正文区域" },
  { type: "sectionHeader", name: "节标题", description: "章节分隔页" },
  { type: "twoContent", name: "两栏内容", description: "标题和两个并排的内容区域" },
  { type: "comparison", name: "比较", description: "两个带小标题的内容区域" },
  { type: "titleOnly", name: "仅标题", description: "只有标题区域" },
  { type: "blank", name: "空白", description: "无内容占位符" },
] as const;

export type LayoutType = (typeof LAYOUT_OPTIONS)[number]["type"];

// A layout ID is opaque. Never infer a layout from a digit in the ID or a
// built-in theme's order, which does not hold for custom slide masters.
const layoutNames: Record<LayoutType, RegExp> = {
  title: /^(?:title(?:slide|page)?|slidetitle|标题(?:幻灯片)?|封面|首页)$/,
  titleAndContent: /^(?:title(?:and)?content|标题[和与]?内容|内容)$/,
  sectionHeader: /^(?:section(?:header|title)?|transition|章?节标题|章节|分隔)$/,
  twoContent: /^(?:(?:two|2)(?:content|columns?|text)|[两双]栏(?:内容)?|双内容|并列)$/,
  comparison: /^(?:comparison|compare|比较|对比(?:内容)?|对照)$/,
  titleOnly: /^(?:titleonly|(?:仅|只有|纯|单)标题)$/,
  blank: /^(?:blank|empty|clean|空白|无内容)$/,
};

export function matchLayoutType(layoutName: string): LayoutType | null {
  const key = layoutName.toLowerCase().replace(/[\s,_&-]/g, "");
  return LAYOUT_OPTIONS.find(({ type }) => layoutNames[type].test(key))?.type ?? null;
}

async function resolveLayout(
  ctx: PowerPoint.RequestContext,
  master: PowerPoint.SlideMaster,
  type: LayoutType
): Promise<PowerPoint.AddSlideOptions> {
  master.load("id");
  const layouts = master.layouts;
  layouts.load("items/id,items/name");
  await ctx.sync();

  let layout = layouts.items.find(item => matchLayoutType(item.name) === type);
  if (!layout && type === "blank") {
    // A custom template can rename its built-in blank layout.
    for (const item of layouts.items) item.shapes.load("items/type");
    await ctx.sync();
    layout = layouts.items.find(item => !item.shapes.items.some(s => s.type === "Placeholder"));
  }
  if (!layout) {
    const name = LAYOUT_OPTIONS.find(option => option.type === type)?.name;
    throw new Error(`当前母版没有可识别的“${name}”版式。请选择其他版式或检查母版。`);
  }
  return { slideMasterId: master.id, layoutId: layout.id };
}

/** Insert once, at a zero-based index or at the end if unspecified. */
export async function insertSlideAtPosition(type: LayoutType, index?: number): Promise<string> {
  return PowerPoint.run(async ctx => {
    const slides = ctx.presentation.slides;
    slides.load("items/id");
    await ctx.sync();
    const before = slides.items.map(slide => slide.id);
    const position = index ?? before.length;
    if (!Number.isInteger(position) || position < 0 || position > before.length) {
      throw new Error("新幻灯片的位置无效，请检查当前页序。");
    }

    const adjacent = before[Math.max(0, position - 1)];
    const master = adjacent
      ? slides.getItem(adjacent).slideMaster
      : ctx.presentation.slideMasters.getItemAt(0);
    const options = await resolveLayout(ctx, master, type);
    // add() returns void. A rejected sync can still have created a slide.
    // Retrying or deleting the last slide would risk changing the wrong page.
    slides.add(options);
    slides.load("items/id");
    await ctx.sync();

    const known = new Set(before);
    const added = slides.items.filter(slide => !known.has(slide.id));
    const remaining = slides.items.filter(slide => known.has(slide.id));
    if (added.length !== 1 || remaining.length !== before.length ||
        remaining.some((slide, i) => slide.id !== before[i])) {
      throw new Error("新建期间幻灯片列表发生变化，无法确认新增页。请先检查文稿。");
    }
    const id = added[0].id;
    if (slides.items[position].id !== id) {
      slides.getItem(id).moveTo(position);
      slides.load("items/id");
      await ctx.sync();
      if (slides.items[position]?.id !== id) {
        throw new Error("已创建幻灯片，但未能移动到指定位置。请检查文稿。");
      }
    }
    return id;
  });
}
