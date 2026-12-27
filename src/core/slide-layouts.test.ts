import { insertSlideAtPosition, matchLayoutType } from "./slide-layouts";

const load = () => undefined;

function presentation(layoutNames = ["标题幻灯片", "空白"]) {
  const order = ["a", "b", "c"];
  const master = {
    id: "master-2", load,
    layouts: {
      load,
      items: layoutNames.map((name, i) => ({
        name, id: `layout-7${i}`,
        shapes: { load, items: i === 0 ? [{ type: "Placeholder" }] : [] },
      })),
    },
  };
  const move = jest.fn((id: string, index: number) => {
    order.splice(order.indexOf(id), 1);
    order.splice(index, 0, id);
  });
  const getItem = (id: string) => ({
    id, slideMaster: master, moveTo: (index: number) => move(id, index),
  });
  const add = jest.fn((_options: PowerPoint.AddSlideOptions) => { order.push("new"); });
  const slides = { load, add, getItem, get items() { return order.map(getItem); } };
  const ctx = { presentation: { slides, slideMasters: { getItemAt: () => master } }, sync: async () => {} };
  Object.assign(globalThis, { PowerPoint: { run: (f: (c: typeof ctx) => unknown) => f(ctx) } });
  return { order, add, move };
}

describe("layout selection and insertion", () => {
  test.each([
    ["两栏内容", "twoContent"], ["对比内容", "comparison"], ["无内容", "blank"],
    ["Title & Content", "titleAndContent"], ["Two Content", "twoContent"],
    ["节标题", "sectionHeader"], ["仅标题", "titleOnly"], ["Title Slide", "title"],
    ["Custom 7 content", null],
  ])("%s matches only a known layout name", (name, expected) => {
    expect(matchLayoutType(name!)).toBe(expected);
  });

  test("uses the neighboring master and a zero-based move", async () => {
    const host = presentation();
    await expect(insertSlideAtPosition("blank", 1)).resolves.toBe("new");
    expect(host.add).toHaveBeenCalledWith({ slideMasterId: "master-2", layoutId: "layout-71" });
    expect(host.move).toHaveBeenCalledWith("new", 1);
    expect(host.order).toEqual(["a", "new", "b", "c"]);
  });

  test("appends to an empty deck, recognizing a renamed blank layout by placeholders", async () => {
    const host = presentation(["Custom 7", "Canvas"]);
    host.order.length = 0;
    await expect(insertSlideAtPosition("blank")).resolves.toBe("new");
    expect(host.add).toHaveBeenCalledWith({ slideMasterId: "master-2", layoutId: "layout-71" });
    expect(host.move).not.toHaveBeenCalled();
  });

  test("finds the new ID even if it was not appended", async () => {
    const host = presentation();
    host.add.mockImplementation(() => { host.order.unshift("new"); });
    await insertSlideAtPosition("title");
    expect(host.order).toEqual(["a", "b", "c", "new"]);
  });

  test("rejects an invalid position or unavailable layout before changing slides", async () => {
    const host = presentation();
    await expect(insertSlideAtPosition("blank", -1)).rejects.toThrow("位置无效");
    await expect(insertSlideAtPosition("comparison", 2)).rejects.toThrow("版式");
    expect(host.add).not.toHaveBeenCalled();
  });

  test("does not guess or retry when another slide appears during insertion", async () => {
    const host = presentation();
    host.add.mockImplementation(() => { host.order.push("new", "other"); });
    await expect(insertSlideAtPosition("blank", 0)).rejects.toThrow("无法确认");
    expect(host.add).toHaveBeenCalledTimes(1);
    expect(host.move).not.toHaveBeenCalled();
  });
});
