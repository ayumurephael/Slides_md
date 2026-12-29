import { isDeepStrictEqual } from "node:util";
import { DEFAULT_RENDER_OPTIONS as options } from "../../types/ir";
import type { ShapeSnapshot, SlideHost } from "../../office/contract";
import { layoutPage, renderers, type Layout } from "../layout/layout-engine";
import { SourceStore, type Metadata } from "./source-store";
import { Workspace, pageSize, type WriteRequest } from "./workspace";

beforeAll(() => {
  Object.assign(globalThis, { Office: { AsyncResultStatus: { Succeeded: "ok", Failed: "failed" } } });
});
afterAll(() => { Reflect.deleteProperty(globalThis, "Office"); });

const deck = (...pages: string[]) => pages.join("\n---\n");
const manual: ShapeSnapshot = {
  id: "manual", name: "Logo", left: 10, top: 10, width: 40, height: 40,
};

// Model Office's in-memory settings separately from the last acknowledged save.
// Snapshots returned to Workspace are copies, so edits cannot mutate its baseline.
function fixture(reflow?: (plan: Layout) => void) {
  const cache = new Map<string, unknown>();
  const disk = new Map<string, unknown>();
  const saves = { count: 0, failAt: 0, acknowledged: () => {} };
  type Callback = (result: Office.AsyncResult<void>) => void;
  const metadata: Metadata = {
    get: key => cache.get(key),
    set: (key, value) => { cache.set(key, value); },
    remove: key => { cache.delete(key); },
    saveAsync(first?: Office.SaveSettingsOptions | Callback, second?: Callback) {
      const done = typeof first === "function" ? first : second;
      if (++saves.count === saves.failAt) {
        done!({ status: Office.AsyncResultStatus.Failed, error: { message: "quota" } } as Office.AsyncResult<void>);
      } else {
        disk.clear();
        cache.forEach((value, key) => disk.set(key, value));
        done!({ status: Office.AsyncResultStatus.Succeeded } as Office.AsyncResult<void>);
        saves.acknowledged();
      }
    },
  };
  const store = new SourceStore(() => metadata);
  const order = ["ppt"];
  const pages = new Map<string, ShapeSnapshot[]>([["ppt", [{ ...manual }]]]);
  const shapes = (id = "ppt") => pages.get(id)!;
  const managed = (id = "ppt") => shapes(id).filter(s => s.id !== manual.id);
  const texts = (id = "ppt") => managed(id).map(s => s.text).filter(text => text !== undefined);
  let active = "ppt";
  let seq = 0;
  const host: SlideHost = {
    ids: async () => [...order],
    selected: async () => active,
    select: async id => { active = id; },
    pageSize: async () => ({ width: 960, height: 540 }),
    async create(_layout, index = order.length) {
      const id = "slide" + ++seq;
      order.splice(index, 0, id);
      pages.set(id, [{ ...manual }]); // Placeholder from the slide master.
      return id;
    },
    inspect: async id => shapes(id).map(s => ({ ...s })),
    async draw(id, items) {
      const added = items.map(({ name, left, top, width, height, ...item }) => ({
        id: "shape" + ++seq, name, left, top, width, height,
        text: item.type === "text" ? item.spans.map(s => s.text).join("") : undefined,
      }));
      shapes(id).push(...added);
      return added.map(s => ({ ...s }));
    },
    async remove(id, obsolete, replacements = []) {
      for (const expected of [...obsolete, ...replacements]) {
        const actual = shapes(id).find(s => s.id === expected.id);
        if (!actual || !isDeepStrictEqual(actual, expected)) throw new Error("snapshot mismatch");
      }
      pages.set(id, shapes(id).filter(s => !obsolete.some(old => old.id === s.id)));
    },
  };
  const image = jest.fn(async () => ({ kind: "png" as const, data: "png", widthPt: 30, heightPt: 15 }));
  const layout = jest.fn<Promise<Layout>, Parameters<typeof layoutPage>>(
    async (elements, format, size, prefix) => {
      const plan = await layoutPage(elements, format, size, prefix, {
        ...renderers, image, measure: span => span.text.length * span.size * .5,
      });
      reflow?.(plan);
      return plan;
    }
  );
  const workspace = new Workspace(host, store, layout);
  const confirm = jest.fn(async (_title: string, _details: string) => true);
  const write = (markdown: string, overrides: Partial<WriteRequest> = {}) => workspace.write({
    markdown, offset: 0, scope: "current", layout: "blank", options, confirm,
    progress: () => {}, ...overrides,
  });
  const sync = (markdown: string) => write(markdown, { scope: "all" });
  return { cache, disk, saves, store, workspace, order, shapes, managed, texts, host, confirm, write, sync, image,
    layout, metadata };
}

describe("write scope and slide identities", () => {
  test("a pre-theme v3 snapshot remains readable and its old shapes are replaced exactly once", async () => {
    const f = fixture();
    await f.write("# Heading");
    const old = f.store.state("ppt")!;
    const before = old.shapes.map(s => s.id);
    old.optionsHash = JSON.stringify(JSON.parse(old.optionsHash).slice(0, 3));
    delete old.layoutKeys;
    f.cache.set("slideMD_state_ppt", JSON.stringify(old));
    expect(f.store.state("ppt")?.version).toBe(3);
    await f.write("# Heading");
    expect(f.confirm).not.toHaveBeenCalled();
    expect(f.managed()).toHaveLength(before.length);
    expect(f.shapes().some(s => before.includes(s.id))).toBe(false);
    expect(f.shapes()[0]).toEqual(manual);
    expect(f.store.state("ppt")?.pending).toEqual([]);
    await expect(f.write("# Heading")).resolves.toContain("无变化");
    expect(f.layout).toHaveBeenCalledTimes(2);
  });

  test.each(["position", "color", "spacing"])("a later edit can change the first element's %s", async change => {
    const f = fixture(plan => {
      if (plan.nextYs.length < 2) return;
      if (change === "position") plan.items[0].left += 30;
      if (change === "color" && plan.items[0].type === "text") plan.items[0].spans[0].color = "#990000";
      if (change === "spacing") plan.nextYs[0] += 10;
    });
    await f.write("first");
    const initial = f.managed()[0];
    await f.write("first\n\nlast");
    expect(f.managed()[0].id).not.toBe(initial.id);
    expect(f.managed()[0].left).toBe(initial.left + (change === "position" ? 30 : 0));
    expect(f.texts()).toEqual(["first", "last"]);
  });

  test("unchanged decks skip media, layout and Office save while verifying the live slides", async () => {
    const f = fixture();
    const md = deck("![sample](https://example.org/figure.png)", "second");
    await f.sync(md);
    await f.sync(md);
    expect(f.layout).toHaveBeenCalledTimes(2);
    expect(f.image).toHaveBeenCalledTimes(1);
    expect(f.saves.count).toBe(1);
  });

  test("repeated sections keep the matching suffix on its own slide", async () => {
    const f = fixture();
    await f.sync(deck("A", "A"));
    const ids = f.store.mapping();
    const second = await f.host.inspect(ids[1]);
    await f.sync(deck("B", "A"));
    expect(f.store.mapping()).toEqual(ids);
    expect(f.texts(ids[0])).toEqual(["B"]);
    expect(f.shapes(ids[1])).toEqual(second);
    expect(f.order).toHaveLength(2);
  });

  test("outline swaps update generated content in place and preserve manual shapes and slide identities", async () => {
    const f = fixture();
    await f.sync(deck("A", "B"));
    const ids = f.store.mapping();
    const [a, b] = ids;
    f.shapes(a)[0].name = "custom artwork";
    f.managed(b)[0].text = "manually edited B";
    f.confirm.mockResolvedValueOnce(false);
    await f.sync(deck("B", "A"));
    expect(f.confirm.mock.calls[1][1]).toMatch(/稿件页序已调整[\s\S]*手动修改/);
    expect(f.texts(b)).toEqual(["manually edited B"]);
    expect(f.store.fullSource()).toBe(deck("A", "B"));
    await expect(f.sync(deck("B", "A"))).resolves.toContain("新建 0 页 · 更新 2 页");
    expect(f.store.mapping()).toEqual(ids);
    expect(f.order).toEqual([a, b]);
    expect(f.shapes(a)[0].name).toBe("custom artwork");
    expect(f.texts(a)).toEqual(["B"]);
    expect(f.texts(b)).toEqual(["A"]);
  });

  test("source identity respects code indentation when promoting a standalone page", async () => {
    const f = fixture();
    await f.write("    code");
    const initial = await f.host.inspect("ppt");
    f.confirm.mockResolvedValueOnce(false);
    await f.sync(deck("code", "other"));
    expect(f.confirm.mock.calls[0][1]).toContain("已有单页稿");
    expect(f.store.mapping()).not.toContain("ppt");
    expect(f.shapes()).toEqual(initial);
    expect(f.store.source("ppt")).toBe("    code");
  });

  test("cross-page figure numbers reflow earlier references without replacing the saved Markdown", async () => {
    const f = fixture();
    const ref = "见 @fig:foo。";
    const figure = "![图](https://example.org/plot.png)\n: 结果 {#fig:foo}";
    await f.sync(deck(ref, figure));
    const [first] = f.store.mapping();
    expect(f.texts(first).join("")).toContain("见 图 1。");
    const expanded = deck(ref, figure.replace("foo", "new"), figure);
    await f.sync(expanded);
    expect(f.store.mapping()[0]).toBe(first);
    expect(f.texts(first).join("")).toContain("见 图 2。");
    expect(f.store.source(first)).toBe(ref + "\n");
    expect(f.store.fullSource()).toBe(expanded);
    await f.host.select(first);
    await f.write("更新 " + ref);
    expect(f.texts(first).join("")).toContain("更新 见 图 2。");
    expect(f.store.fullSource()).toBe("更新 " + expanded);
  });

  test("theme reflow matches a fresh render, including a change in page density", async () => {
    const f = fixture(), fresh = fixture();
    const themed = { options: { ...options, theme: "journal" as const } };
    const start = "# Heading\n\nfirst";
    const expanded = start + "\n\nsecond\n\nthird\n\nfourth\n\nfifth";
    await f.write(start, themed);
    await f.write(expanded, themed);
    await fresh.write(expanded, themed);
    const geometry = (s: ShapeSnapshot) => [s.left, s.top, s.width, s.height, s.text];
    expect(f.shapes().map(geometry)).toEqual(fresh.shapes().map(geometry));
    expect(f.shapes()[0]).toEqual(manual);
    expect(f.store.state("ppt")?.nextYs).toEqual(fresh.store.state("ppt")?.nextYs);
  });

  test("a stale single-page target stops before saving or changing any shape", async () => {
    const f = fixture();
    await expect(f.write("A", { expectedSlideId: "other" })).rejects.toThrow("已停止写入");
    expect(f.saves.count).toBe(0);
    expect(f.shapes()).toEqual([manual]);
  });

  test("writes only the cursor section, preserving indentation and unrelated shapes", async () => {
    const f = fixture();
    const md = deck("第一张", "    code", "第三张");
    await f.write(md, { offset: md.indexOf("code") });
    expect(await f.workspace.current()).toEqual({ id: "ppt", source: "    code\n" });
    expect(f.texts()).toContain("code");
    expect(f.shapes()[0]).toEqual(manual);
    expect(f.workspace.fullSource()).toBeNull();
    expect(f.store.mapping()).toEqual([]);
    expect(f.confirm).not.toHaveBeenCalled();
    await expect(f.write("  ")).rejects.toThrow("请输入");
  });

  test("reuses an unchanged prefix, removes a truncated tail and reflows for new settings", async () => {
    const f = fixture();
    await f.write("# A\n\nfirst\n\nlast");
    const title = f.managed().find(s => s.text === "A")!.id;
    const rule = f.managed().find(s => s.text === undefined)!.id;
    await f.write("# A\n\nsecond");
    expect(f.texts()).toEqual(["A", "second"]);
    expect(f.managed().map(s => s.id)).toEqual(expect.arrayContaining([rule, title]));
    await f.write("# A");
    expect(f.texts()).toEqual(["A"]);
    const saves = f.saves.count;
    await expect(f.write("# A")).resolves.toContain("无变化");
    expect(f.saves.count).toBe(saves);
    await f.write("# A", { options: { ...options, fontSize: 24 } });
    expect(f.managed().map(s => s.id)).not.toContain(title);
    expect(f.managed().map(s => s.id)).not.toContain(rule);
  });

  test("cancelling a deck preflight leaves slides and stored source untouched", async () => {
    const f = fixture();
    f.confirm.mockResolvedValueOnce(false);
    await expect(f.sync(deck("# A", "# B"))).resolves.toContain("已取消");
    expect(f.confirm.mock.calls[0][1]).toMatch(/A.*PPT 第 1 页[\s\S]+B.*新幻灯片/);
    expect(f.order).toEqual(["ppt"]);
    expect(f.shapes()).toEqual([manual]);
    expect(f.saves.count).toBe(0);
  });

  test("inserts between stable anchors and detaches surplus pages without erasing them", async () => {
    const f = fixture();
    await f.write("A");
    await f.sync(deck("A", "C"));
    const [a, c] = f.store.mapping();
    expect(a).toBe("ppt");
    await f.sync(deck("A", "B", "C"));
    const b = f.store.mapping()[1];
    expect(f.order).toEqual([a, b, c]);
    const oldB = await f.host.inspect(b);
    await f.sync(deck("A", "C"));
    expect(f.store.mapping()).toEqual([a, c]);
    expect(f.order).toEqual([a, b, c]);
    expect(f.shapes(b)).toEqual(oldB);
    expect(f.store.source(b)?.trim()).toBe("B");
    expect(await f.host.selected()).toBe(a);
  });

  test("updating a mapped page patches the saved manuscript without losing its neighbors", async () => {
    const f = fixture();
    await f.sync(deck("A", "B", "C"));
    const ids = f.store.mapping();
    await f.host.select(ids[1]);
    await f.write("changed");
    expect(f.workspace.fullSource()).toBe(deck("A", "changed", "C"));
    expect(f.store.mapping()).toEqual(ids);
    expect(f.texts(ids[1])).toEqual(["changed"]);
  });

  test("a one-page edit cannot absorb the next section into an unclosed code fence", async () => {
    const f = fixture();
    await f.sync(deck("A", "B"));
    const [first] = f.store.mapping();
    await f.host.select(first);
    await expect(f.write("```ts\nx")).rejects.toThrow("更改分页");
    expect(f.texts(first)).toEqual(["A"]);
    expect(f.workspace.fullSource()).toBe(deck("A", "B"));
  });

  test("the confirmation names empty sections and inconsistent mappings before clearing objects", async () => {
    const f = fixture();
    await f.sync(deck("A", "B"));
    const [, second] = f.store.mapping();
    f.cache.set("slideMD_fullSource", "incomplete");
    f.confirm.mockResolvedValueOnce(false);
    await f.sync(deck("A", ""));
    expect(f.confirm.mock.calls[1][1]).toMatch(/数量不一致[\s\S]+内容为空/);
    expect(f.texts(second)).toEqual(["B"]);
    await f.sync(deck("A", ""));
    expect(f.shapes(second)).toEqual([manual]);
  });

  test("does not reuse a mapped slide with missing source or accept duplicate mapping IDs", async () => {
    const f = fixture();
    await f.sync("A");
    const [old] = f.store.mapping();
    f.cache.delete("slideMD_src_" + old);
    await f.sync("B");
    expect(f.store.mapping()[0]).not.toBe(old);
    expect(f.texts(old)).toEqual(["A"]);
    f.cache.set("slideMD_mapping", JSON.stringify({ sectionToSlideId: [old, old] }));
    await expect(f.sync("C")).rejects.toThrow("映射损坏");
    expect(f.texts(old)).toEqual(["A"]);
  });

  test("an externally reordered deck stops before writing", async () => {
    const f = fixture();
    await f.sync(deck("A", "B"));
    f.order.reverse();
    await expect(f.sync(deck("A", "B"))).rejects.toThrow("页序");
    expect(f.saves.count).toBe(1);
  });

  test("new slides go immediately after the selected slide and become selected", async () => {
    const f = fixture();
    await f.sync("A");
    await f.workspace.newSlide("blank");
    expect(f.order).toHaveLength(2);
    expect(await f.host.selected()).toBe(f.order[1]);
    expect(f.store.mapping()).toEqual([f.order[0]]);
  });
});

describe("conflicts and retries", () => {
  test("an edited object requires confirmation and renaming detaches it", async () => {
    const f = fixture();
    await f.write("source");
    const original = f.managed()[0];
    original.text = "manual edit";
    f.confirm.mockResolvedValueOnce(false);
    await expect(f.write("source")).resolves.toContain("已取消");
    expect(f.confirm.mock.calls[0][1]).toContain("手动修改");
    expect(f.texts()).toEqual(["manual edit"]);
    original.name = "keep me";
    await f.write("revision");
    expect(f.texts()).toEqual(["manual edit", "revision"]);
    expect(f.store.state("ppt")?.shapes).toHaveLength(1);
  });

  test("legacy migration requires confirmation and preserves lookalike names", async () => {
    const f = fixture();
    f.cache.set("slideMD_src_ppt", "legacy");
    f.shapes().push({ ...manual, id: "old", name: "SlideMD_e0_s0", text: "legacy" },
      { ...manual, id: "other", name: "SlideMD_logo", text: "owned by user" });
    f.confirm.mockResolvedValueOnce(false);
    await f.write("new");
    expect(f.confirm.mock.calls[0][1]).toContain("旧版");
    expect(f.texts()).toEqual(["legacy", "owned by user"]);
    await f.write("new");
    expect(f.texts()).toEqual(["owned by user", "new"]);
  });

  test("unreadable metadata cannot authorize deletion of a previously generated shape", async () => {
    const f = fixture();
    await f.write("previous");
    const saved = f.store.state("ppt")!;
    f.cache.set("slideMD_state_ppt", JSON.stringify({ ...saved, pending: "corrupt" }));
    expect(f.store.state("ppt")).toBeNull();
    await f.write("replacement");
    expect(f.confirm.mock.calls[0][1]).toContain("无法确认");
    expect(f.texts()).toEqual(["previous", "replacement"]);
  });

  test("a corrupt modern snapshot does not enable legacy name-based cleanup", async () => {
    const f = fixture();
    f.cache.set("slideMD_src_ppt", "existing");
    f.cache.set("slideMD_state_ppt", JSON.stringify({ version: 3, shapes: "corrupt" }));
    f.shapes().push({ ...manual, id: "legacy", name: "SlideMD_e0_s0", text: "keep this" });
    await f.write("replacement");
    expect(f.texts()).toEqual(["keep this", "replacement"]);
    expect(f.confirm.mock.calls[0][1]).toContain("无法确认");
  });

  test("an unchanged slide edited during confirmation cannot be reported as unchanged", async () => {
    const f = fixture();
    await f.sync(deck("first", "second"));
    const [first, second] = f.store.mapping();
    f.confirm.mockImplementationOnce(async () => { f.managed(first)[0].text = "manual edit"; return true; });
    await expect(f.sync(deck("first", "revised"))).rejects.toThrow("目标页");
    expect(f.texts(first)).toEqual(["manual edit"]);
    expect(f.texts(second)).toEqual(["second"]);
    expect(f.store.fullSource()).toBe(deck("first", "second"));
  });

  test("refresh detects changes made in another window before any slides are staged", async () => {
    const f = fixture();
    await f.sync("first");
    const draw = jest.spyOn(f.host, "draw");
    f.metadata.refreshAsync = done => {
      f.disk.forEach((value, key) => f.cache.set(key, value));
      done!({ status: Office.AsyncResultStatus.Succeeded } as Office.AsyncResult<Office.Settings>);
    };
    f.confirm.mockImplementationOnce(async () => { f.disk.set("slideMD_fullSource", "remote"); return true; });
    await expect(f.sync("second")).rejects.toThrow("源码或对象记录已更改");
    expect(f.store.fullSource()).toBe("remote");
    expect(draw).not.toHaveBeenCalled();
    expect(f.saves.count).toBe(1);
  });

  test("a failed settings refresh stops before creating or saving anything", async () => {
    const f = fixture();
    f.metadata.refreshAsync = done =>
      done!({ status: Office.AsyncResultStatus.Failed } as Office.AsyncResult<Office.Settings>);
    await expect(f.sync("second")).rejects.toThrow("无法核对");
    expect(f.order).toEqual(["ppt"]);
    expect(f.saves.count).toBe(0);
  });

  test("a source change while drawing rolls back staged objects without overwriting the new source", async () => {
    const f = fixture();
    await f.write("old");
    const draw = f.host.draw;
    f.host.draw = async (...args) => {
      const created = await draw(...args);
      f.cache.set("slideMD_src_ppt", "remote draft");
      return created;
    };
    await expect(f.write("revision")).rejects.toThrow("源码或对象记录已更改");
    expect(f.store.source("ppt")).toBe("remote draft");
    expect(f.texts()).toEqual(["old"]);
    expect(f.saves.count).toBe(1);
  });

  test("an edit between confirmation and staging invalidates the plan", async () => {
    const f = fixture();
    await f.sync("first");
    const [id] = f.store.mapping();
    f.confirm.mockImplementationOnce(async () => { f.managed(id)[0].left++; return true; });
    await expect(f.sync("second")).rejects.toThrow("目标页");
    expect(f.texts(id)).toEqual(["first"]);
    expect(f.store.fullSource()).toBe("first");
  });

  test("the selected slide is checked again after confirmation", async () => {
    const f = fixture();
    await f.sync("first");
    const other = await f.host.create("blank");
    f.confirm.mockImplementationOnce(async () => { await f.host.select(other); return true; });
    await expect(f.sync("second")).rejects.toThrow("选区");
    expect(f.store.fullSource()).toBe("first");
  });

  test("a transient media fallback retries even when the Markdown has not changed", async () => {
    const f = fixture();
    const md = "![sample](https://example.org/figure.png)";
    f.image.mockRejectedValueOnce(new Error("offline"));
    await f.write(md);
    expect(f.store.state("ppt")?.retry).toBe(true);
    expect(f.texts()).toEqual(["[sample]"]);
    await f.write(md);
    expect(f.image).toHaveBeenCalledTimes(2);
    expect(f.store.state("ppt")?.retry).toBe(false);
    expect(f.managed()).toHaveLength(1);
    expect(f.managed()[0].text).toBeUndefined();
  });

  test("the exclusive lock rejects overlapping writes and releases after an error", async () => {
    const f = fixture();
    const first = f.write("one");
    await expect(f.write("two")).rejects.toThrow("正在更新");
    await first;
    await expect(f.write("")).rejects.toThrow();
    await f.write("three");
    expect(f.texts()).toEqual(["three"]);
  });
});

describe("interrupted writes", () => {
  test("a failed first draw restores the original selection even when staging never completes", async () => {
    const f = fixture();
    f.host.draw = async id => { await f.host.select(id); throw new Error("draw error"); };
    await expect(f.write("first", { scope: "all", placement: "append" })).rejects.toThrow("已保留 1 张新页");
    expect(await f.host.selected()).toBe("ppt");
    expect(f.store.mapping()).toEqual([]);
  });

  test("ownership changes after acknowledgement retain the superseded objects for review", async () => {
    const f = fixture();
    await f.write("old");
    f.saves.acknowledged = () => { f.cache.set("slideMD_src_ppt", "collaborator"); };
    await expect(f.write("new")).rejects.toThrow("清理未完成");
    expect(f.store.source("ppt")).toBe("collaborator");
    expect(f.texts()).toEqual(["old", "new"]);
    expect(f.store.state("ppt")?.pending).toHaveLength(1);
  });

  test("an oversized settings save reports bytes, keeps the cache clean and rolls back new shapes", async () => {
    const f = fixture();
    f.saves.failAt = 1;
    await expect(f.write("![plot](data:image/png;base64," + "A".repeat(32768) + ")")).rejects.toThrow(/KiB.*quota/);
    expect(f.cache.size).toBe(0);
    expect(f.shapes()).toEqual([manual]);
  });
  test("reordering during staging rolls back new objects without committing the new mapping", async () => {
    const f = fixture();
    await f.host.create("blank");
    await f.sync("old");
    const [id] = f.store.mapping();
    const draw = f.host.draw;
    f.host.draw = async (...args) => {
      const created = await draw(...args);
      f.order.reverse();
      return created;
    };
    await expect(f.sync("new")).rejects.toThrow("页序");
    expect(f.texts(id)).toEqual(["old"]);
    expect(f.workspace.fullSource()).toBe("old");
  });

  test("loss of a staged object on an earlier page prevents commit and protects both originals", async () => {
    const f = fixture();
    await f.sync(deck("one", "two"));
    const [a, b] = f.store.mapping();
    const draw = f.host.draw;
    f.host.draw = async (id, items) => {
      if (id === b) f.shapes(a).pop();
      return draw(id, items);
    };
    await expect(f.sync(deck("three", "four"))).rejects.toThrow("目标页");
    expect(f.texts(a)).toEqual(["one"]);
    expect(f.texts(b)).toEqual(["two"]);
    expect(f.store.fullSource()).toBe(deck("one", "two"));
  });

  test("a missing replacement after commit prevents deletion of the old content", async () => {
    const f = fixture();
    await f.write("one");
    const remove = f.host.remove;
    f.host.remove = async (...args) => {
      f.shapes().pop();
      await remove(...args);
    };
    await expect(f.write("two")).rejects.toThrow("清理未完成");
    expect(f.texts()).toEqual(["one"]);
    expect(f.store.state("ppt")?.pending).toHaveLength(1);
    f.host.remove = remove;
    await f.write("two");
    expect(f.texts()).toEqual(["two"]);
    expect(f.store.state("ppt")?.pending).toHaveLength(0);
  });

  test("a failed settings save restores both the in-memory cache and prior slide contents", async () => {
    const f = fixture();
    await f.sync(deck("A", "B"));
    const original = new Map(f.disk);
    const snapshots = await Promise.all(f.order.map(id => f.host.inspect(id)));
    f.saves.failAt = f.saves.count + 1;
    await expect(f.sync(deck("X", "Y"))).rejects.toThrow("quota");
    expect(f.cache).toEqual(original);
    expect(f.disk).toEqual(original);
    expect(f.order.map(id => f.shapes(id))).toEqual(snapshots);
    await f.sync(deck("X", "Y"));
    expect(f.store.fullSource()).toBe(deck("X", "Y"));
  });

  test("rollback visits remaining pages after an earlier rollback action fails", async () => {
    const f = fixture();
    const remove = jest.spyOn(f.host, "remove").mockRejectedValueOnce(new Error("busy"));
    f.saves.failAt = 1;
    await expect(f.sync(deck("A", "B"))).rejects.toThrow("未能撤回");
    expect(f.store.mapping()).toEqual([]);
    expect(f.cache.size).toBe(0);
    expect(remove.mock.calls.map(([id]) => id)).toEqual([...f.order].reverse());
    expect(f.shapes(f.order[0])).toEqual([manual]);
    expect(f.shapes(f.order[1])).toHaveLength(2);
  });

  test.each(["remove", "save"] as const)("pending records recover after a cleanup %s failure", async failure => {
    const f = fixture();
    await f.write("old");
    if (failure === "remove") jest.spyOn(f.host, "remove").mockRejectedValueOnce(new Error("busy"));
    else f.saves.failAt = f.saves.count + 2;
    await expect(f.write("new")).rejects.toThrow("清理未完成");
    expect(f.store.source("ppt")).toBe("new");
    expect(f.store.state("ppt")?.pending).toHaveLength(1);
    expect(f.cache).toEqual(f.disk);
    const newId = f.store.state("ppt")!.shapes[0].id;
    await f.write("new");
    expect(f.texts()).toEqual(["new"]);
    expect(f.managed()[0].id).toBe(newId);
    expect(f.store.state("ppt")?.pending).toEqual([]);
    expect(f.cache).toEqual(f.disk);
  });

  test("a manually changed pending object is retained and detached on recovery", async () => {
    const f = fixture();
    await f.write("old");
    jest.spyOn(f.host, "remove").mockRejectedValueOnce(new Error("busy"));
    await expect(f.write("new")).rejects.toThrow("清理未完成");
    f.managed()[0].text = "keep this";
    await f.write("new");
    expect(f.texts()).toEqual(["keep this", "new"]);
    expect(f.store.state("ppt")?.pending).toEqual([]);
  });
});

test("unavailable document settings fail explicitly instead of silently losing the source", () => {
  Object.assign(Office, { context: { document: {} } });
  const store = new SourceStore();
  expect(() => store.fullSource()).toThrow("无法保存 Markdown");
  Object.assign(Office, { context: { document: { settings: { get: () => "restored" } } } });
  expect(store.fullSource()).toBe("restored");
});

test("explicit aspect ratios take precedence over detected host dimensions", () => {
  const detected = { width: 870, height: 500 };
  expect(pageSize(options, detected)).toEqual(detected);
  expect(pageSize({ ...options, pageFormat: "standard" }, detected)).toEqual({ width: 720, height: 540 });
  expect(pageSize({ ...options, pageFormat: "wide" }, detected)).toEqual({ width: 960, height: 540 });
  expect(pageSize(options, null)).toEqual({ width: 960, height: 540 });
});

describe("existing slides and publication safeguards", () => {
  test("bind from the selected page, preserve manual content, add only the missing slots", async () => {
    const f = fixture();
    const b = await f.host.create("blank"), c = await f.host.create("blank");
    await f.host.select(b);
    const extra = { ...manual, name: "doctor's chart", id: "chart" };
    f.shapes(c).push(extra);
    await expect(f.sync(deck("X", "Y", "Z"))).resolves.toContain("新建 1 页 · 更新 2 页");
    expect(f.store.mapping()).toEqual([b, c, f.order[3]]);
    expect(f.confirm.mock.calls[0][1]).toContain("保留 2 个原有对象");
    expect(f.shapes(c)).toContainEqual(extra);
    expect(f.shapes("ppt")).toEqual([manual]);
    expect(f.texts(b)).toEqual(["X"]);
    expect(f.texts(c)).toEqual(["Y"]);
    expect(await f.host.selected()).toBe(b);
    await expect(f.sync(deck("X", "Y", "Z"))).resolves.toContain("未变 3 页");
  });

  test("disagreeing cursor and destination require a choice, and cancel changes nothing", async () => {
    const f = fixture();
    await f.sync(deck("# A", "# B"));
    const [a, b] = f.store.mapping();
    await f.host.select(b);
    const pending = deck("# Edited", "# B");
    const original = new Map(f.disk);
    const choice = jest.fn(async () => "cancel" as const);
    await expect(f.write(pending, { resolveTarget: choice })).resolves.toContain("取消");
    expect(choice).toHaveBeenCalledWith(expect.objectContaining({ associated: "PPT 第 1 页「A」", selected: "PPT 第 2 页「B」" }));
    expect(f.disk).toEqual(original);
    expect(f.texts(b)).toEqual(["B"]);
    await f.write(pending, { resolveTarget: async () => "associated" });
    expect(f.texts(a)).toEqual(["Edited"]);
    expect(f.texts(b)).toEqual(["B"]);
    expect(await f.host.selected()).toBe(b);
    await f.write(pending, { resolveTarget: async () => "selected" });
    expect(f.texts(b)).toEqual(["Edited"]);
  });

  test("single edit reflows exactly the saved dependent pages after approval", async () => {
    const f = fixture();
    const fig = (key: string) => "![图](https://example.org/plot.png)\n: 结果 {#fig:" + key + "}";
    const ref = "见 @fig:foo。";
    await f.sync(deck(fig("foo"), ref, "不变"));
    const [a, b, c] = f.store.mapping();
    const old = new Map(f.disk);
    const extra = fig("extra") + "\n\n" + fig("foo");
    f.confirm.mockResolvedValueOnce(false);
    await expect(f.write(extra, { singleId: a })).resolves.toContain("已取消");
    expect(f.confirm.mock.calls[f.confirm.mock.calls.length - 1][1]).toContain("联动更新 PPT 第 2 页");
    expect(f.disk).toEqual(old);
    const untouched = f.managed(c);
    await f.write(extra, { singleId: a });
    expect(f.texts(b).join("")).toContain("见 图 2。");
    expect(f.store.fullSource()).toBe(deck(extra, ref, "不变"));
    expect(f.managed(c)).toEqual(untouched);
    await f.write(deck(fig("foo"), ref + "!", "不变"), { offset: fig("foo").length + 7,
      resolveTarget: async () => "associated" });
    expect(f.texts(b).join("")).toContain("见 图 2。!");
    expect(f.store.fullSource()).toBe(deck(extra, ref + "!", "不变"));
  });

  test.each(["| A | B |\n|---|---|\n| 1 | 2 | 3 |", "见 @fig:missing", "<!-- private"])(
    "a blocking diagnostic stops even if a caller returns true for %s", async source => {
      const f = fixture();
      await expect(f.sync(source)).resolves.toContain("取消");
      expect(f.saves.count).toEqual(0);
      expect(f.shapes()).toEqual([manual]);
    }
  );

  test("drop deleted-page keys after successful resync and restore them on failed save", async () => {
    const f = fixture();
    await f.sync(deck("A", "PRIVATE"));
    const b = f.order.pop()!;
    f.saves.failAt = f.saves.count + 1;
    await expect(f.sync("A")).rejects.toThrow("quota");
    expect(f.store.source(b)).toBe("PRIVATE");
    await f.sync("A");
    expect(f.store.state(b)).toBeNull();
    expect(f.store.source(b)).toBeNull();
    expect(f.store.fullSource()).toBe("A");
  });
});
