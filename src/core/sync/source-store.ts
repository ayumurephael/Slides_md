import type { ShapeSnapshot } from "../../office/contract";
import { RENDER_STATE_VERSION, type PageState } from "./diff-engine";

const SOURCE = "slideMD_src_";
const STATE = "slideMD_state_";
const MAPPING = "slideMD_mapping";
const FULL = "slideMD_fullSource";

export type Metadata = Pick<Office.Settings, "get" | "set" | "remove" | "saveAsync"> &
  Partial<Pick<Office.Settings, "refreshAsync">>;
export interface SavedPage { id: string; source: string; state: PageState }
export interface Deck { ids: string[]; source: string }

function readJSON(raw: unknown): unknown {
  if (typeof raw !== "string") return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function isShape(x: ShapeSnapshot): boolean {
  return !!x && typeof x.id === "string" && !!x.id && typeof x.name === "string" &&
    /^SlideMD_(?:[a-f0-9]+_e\d+_\d+|e\d+_[si]\d+|(?:img_)?\d+)$/.test(x.name) &&
    (x.text === undefined || typeof x.text === "string") &&
    [x.left, x.top, x.width, x.height].every(Number.isFinite);
}

function isState(raw: unknown): raw is PageState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as PageState;
  if (s.version !== RENDER_STATE_VERSION || typeof s.optionsHash !== "string" ||
      (s.retry !== undefined && typeof s.retry !== "boolean") ||
      !Array.isArray(s.fingerprints) || s.fingerprints.length !== s.elementCount ||
      !s.fingerprints.every(fp => typeof fp === "string") ||
      (s.layoutKeys !== undefined && (!Array.isArray(s.layoutKeys) || s.layoutKeys.length !== s.elementCount ||
        !s.layoutKeys.every(key => typeof key === "string"))) ||
      !Array.isArray(s.nextYs) || s.nextYs.length !== s.elementCount ||
      !s.nextYs.every(y => Number.isFinite(y) && y >= 0) ||
      !Array.isArray(s.shapes) || !Array.isArray(s.pending)) return false;
  const all = [...s.shapes, ...s.pending];
  return all.every(isShape) && new Set(all.map(x => x.id)).size === all.length &&
    s.shapes.every(x => {
      const index = /^SlideMD_[a-f0-9]+_e(\d+)_\d+$/.exec(x.name)?.[1];
      return index !== undefined && Number(index) < s.elementCount;
    });
}

export class SourceStore {
  constructor(private readonly settings: () => Metadata = () => {
    const settings = Office.context.document.settings;
    if (!settings) throw new Error("此文档无法保存 Markdown，请检查编辑权限。");
    return settings;
  }) {}

  source(id: string): string | null {
    const value = this.settings().get(SOURCE + id);
    return typeof value === "string" ? value : null;
  }

  fullSource(): string | null {
    const value = this.settings().get(FULL);
    return typeof value === "string" ? value : null;
  }

  mapping(): string[] {
    const raw = this.settings().get(MAPPING);
    if (raw == null) return [];
    const mapping = readJSON(raw) as { sectionToSlideId?: unknown } | null;
    const ids = mapping?.sectionToSlideId;
    if (!Array.isArray(ids) || ids.some(id => typeof id !== "string" || !id) ||
        new Set(ids).size !== ids.length) {
      throw new Error("原有页面映射损坏，已停止同步。请先导出 Markdown 备份。");
    }
    return ids;
  }

  state(id: string): PageState | null {
    const state = readJSON(this.settings().get(STATE + id));
    return isState(state) ? state : null;
  }

  // Name-only migration belongs to the old renderer. Invalid modern records
  // must not silently authorize deleting lookalike shapes.
  legacy(id: string): boolean {
    const raw = this.settings().get(STATE + id);
    if (raw == null) return true;
    const state = readJSON(raw) as { version?: unknown } | null;
    return state?.version === 1 || state?.version === 2;
  }

  snapshot(ids: string[]): ReadonlyMap<string, unknown> {
    const settings = this.settings();
    const keys = [FULL, MAPPING, ...ids.flatMap(id => [SOURCE + id, STATE + id])];
    return new Map(keys.map(key => [key, settings.get(key) ?? null]));
  }

  /** Office caches settings per pane. Compare document values as well as the
   * local cache before editing, committing, or retiring superseded objects. */
  async verify(snapshot: ReadonlyMap<string, unknown>): Promise<void> {
    const settings = this.settings();
    const check = () => {
      for (const [key, value] of snapshot) {
        if ((settings.get(key) ?? null) !== value) {
          throw new Error("文稿源码或对象记录已更改。请先导出当前 Markdown，再重新加载文稿。");
        }
      }
    };
    check();
    if (!settings.refreshAsync) return;
    await new Promise<void>((resolve, reject) => settings.refreshAsync!(result => {
      if (result.status === Office.AsyncResultStatus.Succeeded) resolve();
      else reject(new Error("无法核对文稿的最新记录，请稍后重试。" + (result.error?.message ?? "")));
    }));
    check();
  }

  /** One acknowledged save for the whole edit. Failed saves must not poison Office's local cache. */
  async commit(pages: SavedPage[], deck?: Deck, deleted: string[] = []): Promise<ReadonlyMap<string, string | null>> {
    const changes = new Map<string, string | null>();
    for (const id of deleted) {
      changes.set(SOURCE + id, null);
      changes.set(STATE + id, null);
    }
    for (const { id, source, state } of pages) {
      if (!isState(state)) throw new Error("无法验证新生成的对象记录。");
      changes.set(SOURCE + id, source);
      changes.set(STATE + id, JSON.stringify(state));
    }
    if (deck) {
      changes.set(FULL, deck.source);
      changes.set(MAPPING, JSON.stringify({ sectionToSlideId: deck.ids }));
    }
    const settings = this.settings();
    const previous = new Map<string, unknown>();
    try {
      for (const [key, value] of changes) {
        const old = settings.get(key);
        if (value === (old ?? null)) continue;
        previous.set(key, old);
        if (value === null) settings.remove(key);
        else settings.set(key, value);
      }
      if (!previous.size) return changes;
      await new Promise<void>((resolve, reject) => settings.saveAsync(result => {
        if (result.status === Office.AsyncResultStatus.Succeeded) resolve();
        else reject(new Error(result.error?.message || "无法保存文档设置。"));
      }));
      return changes;
    } catch (error) {
      for (const [key, value] of previous) {
        if ((settings.get(key) ?? null) !== changes.get(key)) continue;
        if (value == null) settings.remove(key);
        else settings.set(key, value);
      }
      const changed = Object.fromEntries([...previous.keys()].map(key => [key, changes.get(key)]));
      const kib = Math.ceil(new TextEncoder().encode(JSON.stringify(changed)).length / 1024);
      const detail = error instanceof Error ? error.message : "";
      throw new Error(`文档设置保存失败，本次变更约 ${kib} KiB。请先导出 Markdown，检查编辑权限和剩余空间。${detail}`);
    }
  }
}
