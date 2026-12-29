import type { SlideHost, PageSize } from "../../office/contract";
import { powerpoint } from "../../office/powerpoint";
import type { RenderOptions } from "../../types/ir";
import { SourceStore, type SavedPage, type Deck } from "./source-store";
import { preparePage, stagePage, verifyPage, type PagePlan } from "./slide-builder";
import { insertionIndex } from "./slide-sync";
import { makeWritePlan, type TargetChoice, type TargetDecision } from "./write-plan";
import type { Diagnostic } from "../document/validation";
import type { LayoutType } from "../../office/slide-layouts";
import { layoutPage } from "../layout/layout-engine";
import { activeSection, parseSlideSections } from "../document/sections";


export interface WriteRequest {
  markdown: string;
  offset: number;
  scope: "current" | "all";
  expectedSlideId?: string;
  options: RenderOptions;
  layout: LayoutType;
  progress: (message: string) => void;
  confirm: (title: string, details: string, issues?: Diagnostic[]) => Promise<boolean>;
  singleId?: string;
  resolveTarget?: (choice: TargetChoice) => Promise<TargetDecision>;
  placement?: "reuse" | "append";
}

export function pageSize(options: RenderOptions, detected?: PageSize | null): PageSize {
  if (options.pageFormat === "standard") return { width: 720, height: 540 };
  return options.pageFormat !== "wide" && detected ? detected : { width: 960, height: 540 };
}

export class Workspace {
  private writing = false;
  constructor(private host: SlideHost, private store: SourceStore, private layout = layoutPage) {}

  async current() {
    const id = await this.host.selected();
    return { id, source: this.store.source(id) };
  }

  fullSource() { return this.store.fullSource(); }

  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.writing) throw new Error("正在更新演示文稿，请稍候。");
    this.writing = true;
    try { return await work(); } finally { this.writing = false; }
  }

  newSlide(layout: LayoutType) {
    return this.exclusive(async () => {
      const ids = await this.host.ids();
      const selected = ids.length ? await this.host.selected() : null;
      if (selected && !ids.includes(selected)) throw new Error("所选幻灯片已更改，请重新选择目标页。");
      const id = await this.host.create(layout, selected ? ids.indexOf(selected) + 1 : 0);
      await this.host.select(id);
    });
  }

  write(request: WriteRequest) {
    return this.exclusive(() => this.execute(request));
  }

  private async execute(request: WriteRequest): Promise<string> {
    const { markdown, offset, progress, options, confirm } = request;
    const all = request.scope === "all";
    const sections = parseSlideSections(markdown);
    if (!(all ? sections : [activeSection(sections, offset)]).some(p => p.source.trim())) throw new Error("请输入要写入的内容。");
    progress("正在检查页面与排版…");
    const ids = await this.host.ids();
    const selected = ids.length || !all ? await this.host.selected() : null;
    if ((selected && !ids.includes(selected)) ||
        (request.expectedSlideId !== undefined && selected !== request.expectedSlideId)) {
      throw new Error("确认期间所选幻灯片发生变化，已停止写入。请重新选择目标页。");
    }
    const mapping = this.store.mapping();
    const full = this.store.fullSource();
    const baseline = this.store.snapshot([...new Set([...ids, ...mapping])]);
    const write = await makeWritePlan(request, this.store, ids, selected, sections, mapping, full);
    if (!write) return "已取消写入";
    const { pages, targets, display, details, issues, linkedDeck, restoreSelection } = write;
    if (issues.some(issue => issue.blocking)) {
      await confirm("请先修正稿件", "以下问题可能影响成稿。PowerPoint 尚未修改。", issues);
      return "已取消写入";
    }
    const size = pageSize(options, await this.host.pageSize());
    const plans: PagePlan[] = [];
    const needsReview = !!details.length || !!issues.length;
    for (const [i, page] of pages.entries()) {
      progress(`预检第 ${i + 1} / ${pages.length} 页…`);
      const plan = await preparePage(this.host, this.store, targets[i], page, options, size, this.layout,
        display[i]);
      plans.push(plan);
      const target = plan.id ? `PPT 第 ${ids.indexOf(plan.id) + 1} 页` : "新幻灯片";
      details.push(`${page.index + 1}. ${page.title} → ${target}（${plan.action}）`);
      if (all && !mapping.length && plan.id && plan.existing.length) {
        const owned = this.store.state(plan.id);
        const known = new Set([...(owned?.shapes ?? []), ...(owned?.pending ?? [])].map(s => s.id));
        const external = plan.existing.filter(s => !known.has(s.id));
        if (external.length) details.push("  · 保留 " + external.length + " 个原有对象，可能与新内容重叠。");
      }
      for (const warning of plan.warnings) {
        const local = linkedDeck && !all ? (i === 0 ? activeSection(sections, offset) : undefined) : page;
        issues.push({ page: (local || page).index + 1, message: warning, offset: local?.startOffset, blocking: false });
      }
    }
    const retained = all ? mapping.filter(id => ids.includes(id) && !targets.includes(id)) : [];
    if (retained.length) details.push("保留原 PPT 第 " + retained.map(id => ids.indexOf(id) + 1).join("、") + " 页，解除整稿关联。");
    if (all || needsReview || issues.length) {
      details.push("仅更新插件对象。确认后请勿切换幻灯片。");
      if (!await confirm(all ? "确认同步整稿" : "请检查本页变更",
        [...details, ...issues.map(issue => "第 " + issue.page + " 页 · " + issue.message)].join("\n"), issues)) return "已取消写入";
    }

    await this.store.verify(baseline);
    if (selected && await this.host.selected() !== selected ||
        JSON.stringify(await this.host.ids()) !== JSON.stringify(ids)) {
      throw new Error("预检后选区或页序发生变化，请重试。");
    }
    const staged: Awaited<ReturnType<typeof stagePage>>[] = [];
    let committed: ReadonlyMap<string, string | null>;
    let created = 0;
    let attempted = false;
    try {
      for (const [i, plan] of plans.entries()) {
        if (!plan.changed) continue;
        progress(`正在写入第 ${i + 1} / ${plans.length} 页…`);
        await verifyPage(this.host, plan);
        attempted = true;
        let id = targets[i];
        if (!id) {
          const index = insertionIndex(ids, targets, i);
          id = await this.host.create(request.layout, index);
          ids.splice(index, 0, id);
          targets[i] = id;
          created++;
        }
        staged.push(await stagePage(this.host, id, plan));
      }
      if (JSON.stringify(await this.host.ids()) !== JSON.stringify(ids)) {
        throw new Error("写入过程中页序发生变化，已停止提交。");
      }
      for (const { created, saved, original } of staged) {
        await verifyPage(this.host, { id: saved.id, existing: [...original, ...created] });
      }
      for (const plan of plans) {
        if (!plan.changed) await verifyPage(this.host, plan);
      }
      const deck: Deck | undefined = all ? { ids: targets as string[], source: markdown } : linkedDeck;
      progress("正在保存 Markdown 和对象记录…");
      if (attempted || deck) await this.store.verify(baseline);
      committed = await this.store.commit(staged.map(s => s.saved), deck,
        all ? mapping.filter(id => !ids.includes(id)) : []);
    } catch (error) {
      let incomplete = false;
      for (const { saved, created } of staged.reverse()) {
        try { await this.host.remove(saved.id, created); } catch { incomplete = true; }
      }
      const message = error instanceof Error ? error.message : "PowerPoint 写入失败。";
      throw new Error(message + " 原对象未清理。" +
        (created ? `已保留 ${created} 张新页，请检查。` : "") +
        (incomplete ? "未能撤回全部新增对象。" : ""));
    } finally {
      if (restoreSelection && selected && attempted) {
        try { await this.host.select(selected); } catch { /* selection restoration is best effort */ }
      }
    }

    // Removal is deliberately after commit. If interrupted, the pending snapshots
    // allow the next preflight to identify only the still-unmodified old shapes.
    const cleaned: SavedPage[] = [];
    let cleanupStep = "核对保存结果";
    try {
      const expected = new Map([...baseline, ...committed]);
      if (staged.some(({ saved }) => saved.state.pending.length)) await this.store.verify(expected);
      for (const { saved } of staged) {
        if (!saved.state.pending.length) continue;
        cleanupStep = "清理第 " + (ids.indexOf(saved.id) + 1) + " 页";
        await this.host.remove(saved.id, saved.state.pending, saved.state.shapes);
        cleaned.push({ ...saved, state: { ...saved.state, pending: [] } });
      }
      if (cleaned.length) {
        cleanupStep = "确认清理记录";
        await this.store.verify(expected);
        await this.store.commit(cleaned);
      }
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      const reason = code || (error instanceof Error ? error.message : "PowerPoint 未响应");
      throw new Error("新内容与源码已保存，旧对象清理未完成。" + cleanupStep + "时出错（" +
        reason + "）。请核对页面并再次同步以恢复。");
    }
    if (!all) return (plans[0].changed ? "当前页已" + plans[0].action : "当前页无变化") +
      (plans.length > 1 ? " · 已核对 " + (plans.length - 1) + " 张联动页" : "");
    return `同步完成 · 新建 ${created} 页 · 更新 ${staged.length - created} 页 · 未变 ${plans.length - staged.length} 页`;
  }
}

export const workspace = new Workspace(powerpoint, new SourceStore());
