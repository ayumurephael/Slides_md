import { derivePages } from "../document/document-references";
import { parseSlideSections, activeSection, type SlideSection } from "../document/sections";
import { assignPages, patchDeck, sectionKey } from "./slide-sync";
import type { SourceStore, Deck } from "./source-store";
import type { WriteRequest } from "./workspace";
import { checkSource, type Diagnostic } from "../document/validation";
import { inspectPublication } from "../document/publication";

type Destination = string | null;
export interface TargetChoice {
  source: string;
  selected: string;
  associated?: string;
}
export type TargetDecision = "cancel" | "associated" | "selected";

interface WritePlan {
  pages: SlideSection[];
  targets: Destination[];
  display: string[];
  linkedDeck?: Deck;
  details: string[];
  issues: Diagnostic[];
  restoreSelection: boolean;
}

function targetTitle(ids: string[], id: string, store: SourceStore) {
  const saved = store.source(id);
  const title = saved && parseSlideSections(saved)[0]?.title;
  return "PPT 第 " + (ids.indexOf(id) + 1) + " 页" + (title ? "「" + title + "」" : "");
}

export async function makeWritePlan(
  request: WriteRequest, store: SourceStore, ids: string[], selected: string | null,
  sections: SlideSection[], mapping: string[], full: string | null
): Promise<WritePlan | undefined> {
  const details: string[] = [];
  const all = request.scope === "all";
  const first = selected === null ? 0 : ids.indexOf(selected);
  const sources = sections.map(p => p.source);
  const read = (id: string) => store.source(id);
  if (all) {
    let targets: Destination[];
    if (!mapping.length && request.placement !== "append") {
      // A first sync binds to the visible range. Never wrap to earlier slides.
      targets = sections.map((_, i) => ids[first + i] ?? null);
      if (selected) details.push("从所选第 " + (first + 1) + " 页起写入原页，不足时新增。其余页面保持原样。");
      for (const [i, id] of targets.entries()) {
        if (!id) continue;
        const previous = read(id);
        if (previous !== null && sectionKey(previous) !== sectionKey(sources[i])) {
          details.push(targetTitle(ids, id, store) + " 已有单页稿，确认后将替换该页的插件内容。");
        }
      }
    } else {
      targets = assignPages(sources, mapping, ids, read, () =>
        details.push("稿件页序已调整。按原 PPT 页位重新排版，手动添加的对象和备注留在原页。"));
    }
    if (mapping.length && (full === null || parseSlideSections(full).length !== mapping.length)) {
      details.push("旧稿与页面数量不一致，请逐项核对映射。");
    }
    return { pages: sections, targets, details, issues: checkSource(sections),
      display: derivePages(sections).map(p => p.source), restoreSelection: true };
  }

  if (!selected) throw new Error("请先选择一张已有幻灯片。");
  const page = activeSection(sections, request.offset);
  const unsafe = inspectPublication(sections).filter(issue => issue.blocking && issue.page !== page.index + 1);
  if (unsafe.length) return { pages: [], targets: [], display: [], details, issues: unsafe, restoreSelection: false };
  let destination = selected;
  const linked = mapping.includes(selected);
  let associated = request.singleId;
  if (!associated && mapping.length) {
    const exact = mapping.filter(id => ids.includes(id) && read(id) !== null &&
      sectionKey(read(id)!) === sectionKey(page.source));
    // Single-page writes remain available even when PPT has reordered its pages.
    if (exact.length === 1) associated = exact[0];
    else if (sections.length > 1) {
      const surviving = mapping.filter(id => ids.includes(id));
      associated = assignPages(sources, mapping, surviving, read)[page.index] ?? undefined;
    }
  }
  const other = associated && ids.includes(associated) && associated !== selected ? associated : undefined;
  if (associated !== selected && (associated || linked)) {
    const choice: TargetChoice = {
      source: "稿件第 " + (page.index + 1) + " 页「" + page.title + "」",
      selected: targetTitle(ids, selected, store),
      associated: other && targetTitle(ids, other, store),
    };
    const decision = request.resolveTarget ? await request.resolveTarget(choice)
      : await request.confirm("所选幻灯片已更改", choice.source + " → " + choice.selected +
        "\n确认后将替换所选页的插件内容和保存的单页源码。") ? "selected" : "cancel";
    if (decision === "cancel") return;
    if (decision === "associated") {
      if (!other) throw new Error("原关联页已不可用，请重新选择。");
      destination = other;
    }
  }

  // Evaluate references against exactly what will be persisted, excluding any
  // other unsaved edits. Every dependent page participates in the same commit.
  const index = mapping.indexOf(destination);
  if (index === -1) {
    const isolated = parseSlideSections(page.source);
    const issues = checkSource(isolated).map(issue => ({ ...issue, page: page.index + 1,
      offset: issue.offset === undefined ? undefined : page.startOffset + issue.offset }));
    return { pages: [page], targets: [destination], details, issues,
      display: [derivePages(isolated)[0].source], restoreSelection: destination !== selected };
  }
  if (full === null) throw new Error("已关联的整稿源码缺失，请先核对并重新同步整稿。");
  const linkedDeck = patchDeck({ ids: mapping, source: full }, destination, page)!;
  const before = derivePages(parseSlideSections(full));
  const patched = parseSlideSections(linkedDeck.source);
  const after = derivePages(patched);
  const affected = patched.map((_, i) => i).filter(i => i !== index && before[i].source !== after[i].source);
  const indices = [index, ...affected];
  if (affected.length) {
    for (const i of affected) {
      if (!ids.includes(mapping[i]) || store.source(mapping[i]) === null) {
        throw new Error("关联引用页已删除或缺失源稿，请先核对并同步整稿。");
      }
    }
    details.push("编号或引用发生变化，需联动更新 PPT 第 " +
      affected.map(i => ids.indexOf(mapping[i]) + 1).join("、") + " 页。取消后将不修改任何页。");
  }
  if (sections.length > 1 && derivePages(sections)[page.index].source !== after[index].source) {
    details.push("其他页有未同步的改动。本次编号以 PPT 中已保存的其余页面为准。要一并提交全部修改，请取消后同步整稿。");
  }
  const issues = checkSource(patched).map(issue => {
    if (issue.page === index + 1) return { ...issue, page: page.index + 1,
      offset: issue.offset === undefined ? undefined : page.startOffset + issue.offset - patched[index].startOffset };
    const local = sections[issue.page - 1];
    const saved = patched[issue.page - 1];
    return { ...issue, offset: local && local.source === saved.source && issue.offset !== undefined
      ? local.startOffset + issue.offset - saved.startOffset : undefined,
      message: "已存整稿 · " + issue.message };
  });
  return { pages: indices.map(i => patched[i]), targets: indices.map(i => mapping[i]),
    display: indices.map(i => after[i].source), linkedDeck, details, issues,
    restoreSelection: destination !== selected || affected.length > 0 };
}
