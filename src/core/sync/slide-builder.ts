import { computeDiff, djb2, fingerprintElement, hashRenderOptions, LAYOUT_REVISION, RENDER_STATE_VERSION } from "./diff-engine";
import { layoutPage, type Layout } from "../layout/layout-engine";
import { parsePage } from "../document/markdown-parser";
import { getRenderScale } from "../media/render-config";
import type { SlideSection } from "../document/sections";
import type { SourceStore, SavedPage } from "./source-store";
import type { PageSize, ShapeSnapshot, SlideHost } from "../../office/contract";
import type { RenderOptions } from "../../types/ir";

const legacy = /^SlideMD_(?:e\d+_[si]\d+|(?:img_)?\d+)$/;
const indexOf = (shape: ShapeSnapshot) => Number(/^SlideMD_[a-f0-9]+_e(\d+)_/.exec(shape.name)?.[1]);

function same(a: ShapeSnapshot, b: ShapeSnapshot) {
  return a.name === b.name && a.id === b.id && a.text === b.text &&
    a.top === b.top && a.left === b.left && a.height === b.height && a.width === b.width;
}

function layoutKeys(plan: Layout): string[] {
  const byElement = plan.nextYs.map(() => [] as string[]);
  for (const item of plan.items) {
    const bucket = byElement[item.element];
    if (!bucket) throw new Error("排版对象缺少对应的文稿元素，已停止写入。");
    // Avoid copying potentially large embedded images into the serialized plan.
    const drawing = item.type !== "media" ? item :
      { ...item, media: { ...item.media, data: djb2(item.media.data) } };
    bucket.push(djb2(JSON.stringify(drawing)));
  }
  return byElement.map(group => djb2(group.join(",")));
}

export async function preparePage(
  host: SlideHost, store: SourceStore, id: string | null, section: SlideSection,
  options: RenderOptions, size: PageSize, layout: typeof layoutPage, displaySource = section.source,
) {
  const source = section.source;
  const { elements } = parsePage(displaySource);
  const fingerprints = elements.map(fingerprintElement);
  const optionsHash = JSON.stringify([hashRenderOptions(options), size, getRenderScale(), LAYOUT_REVISION]);
  const state = id ? store.state(id) : null;
  const saved = id ? store.source(id) : null;
  const existing = id ? await host.inspect(id) : [];
  const live = new Map(existing.map(s => [s.id, s]));
  const warnings: string[] = [];
  const previous: ShapeSnapshot[] = [];
  const pending: ShapeSnapshot[] = [];
  let conflict = false;

  for (const shape of state?.shapes ?? []) {
    const actual = live.get(shape.id);
    if (!actual || !same(actual, shape)) conflict = true;
    if (actual?.name === shape.name) previous.push(actual);
  }
  for (const shape of state?.pending ?? []) {
    const actual = live.get(shape.id);
    if (actual && same(actual, shape)) pending.push(actual);
    else if (actual) warnings.push("发现上次未清理且已修改的对象，将保留该对象");
  }
  if (conflict) warnings.push("检测到手动修改或删除。继续将重建插件对象，覆盖其中的文字和位置修改。重命名的对象将保留");
  if (!state && saved !== null && id && store.legacy(id)) {
    previous.push(...existing.filter(shape => legacy.test(shape.name)));
    if (previous.length) warnings.push(`旧版未记录对象 ID。继续将替换 ${previous.length} 个符合旧命名规则的对象`);
  }
  const known = new Set([...previous, ...pending].map(s => s.id));
  if (existing.some(s => !known.has(s.id) && s.name.startsWith("SlideMD_"))) {
    warnings.push("无法确认部分旧对象的归属，将保留它们。新内容可能与其重叠");
  }
  if (pending.length) warnings.push(`将清理上次未完成替换的 ${pending.length} 个旧对象`);
  if (!elements.length && previous.length) warnings.push("此页内容为空，继续将移除该页插件对象");

  const diff = computeDiff(conflict || state?.retry || saved === null ? null : state, fingerprints, optionsHash);
  let start = diff.kind === "no_change" ? elements.length : diff.firstChangedIndex ?? 0;
  // A change near the end can move the entire page or change earlier styles.
  // Lay out the full page once, then discard only verified reusable drawings.
  const skip = state && diff.kind === "no_change" && source === saved;
  const plan: Layout = skip ? { nextYs: state.nextYs, items: [], warnings: [], retry: false }
    : await layout(elements, options, size);
  const keys = skip ? state.layoutKeys : layoutKeys(plan);
  if (!skip && start) {
    for (let i = 0; i < start; i++) {
      if (state?.nextYs[i] !== plan.nextYs[i] || state?.layoutKeys?.[i] !== keys?.[i]) {
        start = i;
        break;
      }
    }
  }
  if (start && saved !== null && source !== saved) {
    // A short hash alone must never authorize skipping a change.
    let old: typeof elements;
    try { old = parsePage(saved).elements; }
    catch { old = []; start = 0; } // An invalid legacy table must not block its corrected replacement.
    for (let i = 0; i < start; i++) {
      if (JSON.stringify(elements[i]) !== JSON.stringify(old[i])) { start = i; break; }
    }
  }
  const kept = previous.filter(s => indexOf(s) < start);
  const obsolete = [...pending, ...previous.filter(s => !(indexOf(s) < start))];
  if (start) plan.items = plan.items.filter(item => item.element >= start);
  warnings.push(...plan.warnings);
  const changed = !id || !state || start !== elements.length || obsolete.length > 0 ||
    diff.kind !== "no_change" || saved !== source || !!state.pending.length;
  const action = !id ? "新建" : !changed ? "未变" : start ? "增量更新" : "更新";
  return {
    id, source, action, changed, warnings, plan, existing,
    state: { version: RENDER_STATE_VERSION, fingerprints, layoutKeys: keys, nextYs: plan.nextYs, optionsHash,
      elementCount: elements.length, shapes: kept, pending: obsolete, retry: plan.retry },
  };
}

export type PagePlan = Awaited<ReturnType<typeof preparePage>>;

export async function stagePage(host: SlideHost, id: string, page: PagePlan) {
  // A new slide can contain placeholders supplied by its master.
  const original = page.id ? page.existing : await host.inspect(id);
  const batch = crypto.randomUUID().replace(/-/g, "");
  const items = page.plan.items.map((item, i) => ({
    ...item, name: `SlideMD_${batch}_e${item.element}_${i}`,
  }));
  const created = await host.draw(id, items);
  const saved: SavedPage = {
    id, source: page.source, state: { ...page.state, shapes: [...page.state.shapes, ...created] },
  };
  return { created, saved, original };
}

export async function verifyPage(host: SlideHost, plan: Pick<PagePlan, "id" | "existing">) {
  if (!plan.id) return;
  const latest = await host.inspect(plan.id);
  const current = new Map(latest.map(s => [s.id, s]));
  if (plan.existing.length !== latest.length || plan.existing.some(s => {
    const now = current.get(s.id);
    return !now || !same(now, s);
  })) throw new Error("确认期间目标页发生了修改。请重新预览后再写入。");
}
