import { parseSlideSections, type SlideSection } from "../document/sections";
import type { Deck } from "./source-store";

// A separator adds one line ending to the preceding section. Indentation and
// trailing spaces can change Markdown semantics and are part of its identity.
export function sectionKey(source: string): string {
  return source.replace(/\r\n?/g, "\n").replace(/\n$/, "");
}

/**
 * Anchor unchanged sections in presentation order. Only reuse changed slots between
 * anchors when the counts match. Ambiguous replacements become new pages instead.
 */
export function assignPages(
  sources: string[], mapping: string[], existing: string[], read: (id: string) => string | null,
  onReorder?: () => void,
): (string | null)[] {
  const order = new Map(existing.map((id, i) => [id, i]));
  const old = mapping.map(id => {
    const source = order.has(id) ? read(id) : null;
    return source === null ? null : sectionKey(source);
  });
  const slots = mapping.map((id, i) => old[i] === null ? null : id);
  const next = sources.map(sectionKey);
  let last = -1;
  for (const id of slots) {
    if (!id) continue;
    const pos = order.get(id)!;
    if (pos <= last) throw new Error("PowerPoint 中的页序已改变。请恢复原页序，或使用单页写入。");
    last = pos;
  }
  // An outline reorder changes the generated content in each existing slot.
  // Moving actual PPT slides would also move user-owned objects and notes.
  if (next.length === old.length && slots.every(Boolean)) {
    const displaced = new Set(old.filter((key, i) => next[i] !== key));
    if (next.some((key, i) => key !== old[i] && displaced.has(key))) {
      onReorder?.();
      return slots;
    }
  }
  const result: (string | null)[] = sources.map(() => null);
  let start = 0, oldStart = 0;
  function fillGap(to: number, oldTo: number) {
    if (to - start === oldTo - oldStart) {
      for (let i = start; i < to; i++) result[i] = slots[oldStart + i - start];
    }
  }
  // Pin both ends before searching the interior. For [A, A] -> [B, A],
  // the second A must remain on its own slide instead of claiming the first.
  while (start < next.length && next[start] === old[start]) {
    result[start] = slots[start];
    start++;
    oldStart++;
  }
  let end = next.length, oldEnd = old.length;
  while (end > start && oldEnd > oldStart && next[end - 1] === old[oldEnd - 1]) {
    result[--end] = slots[--oldEnd];
  }
  for (let i = start; i < end; i++) {
    const index = old.indexOf(next[i], oldStart);
    if (index === -1 || index >= oldEnd) continue;
    fillGap(i, index);
    result[i] = slots[index];
    oldStart = index + 1;
    start = i + 1;
  }
  fillGap(end, oldEnd);
  return result;
}

/** A one-page edit must not discard other sections, including their exact separators. */
export function patchDeck(deck: Deck, id: string, section: SlideSection): Deck | undefined {
  const index = deck.ids.indexOf(id);
  if (index < 0) return;
  const sections = parseSlideSections(deck.source);
  if (sections.length !== deck.ids.length) throw new Error("整稿与页面映射不一致，请先导出并核对原稿。");
  const target = sections[index];
  let body = section.source;
  if (target.endOffset < deck.source.length && !body.endsWith("\n")) body += "\n";
  const source = deck.source.slice(0, target.startOffset) + body + deck.source.slice(target.endOffset);
  if (parseSlideSections(source).length !== deck.ids.length) {
    throw new Error("此修改会更改分页，请在整稿模式下同步。");
  }
  return { ids: deck.ids, source };
}

export function insertionIndex(ids: string[], targets: (string | null)[], i: number): number {
  // Prefer the next stable anchor, otherwise follow the previous mapped page.
  const next = targets.slice(i + 1).find(id => id);
  if (next) return ids.indexOf(next);
  const previous = targets[i - 1];
  return previous ? ids.indexOf(previous) + 1 : ids.length;
}
