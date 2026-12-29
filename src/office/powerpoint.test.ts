import { powerpoint } from "./powerpoint";
import type { Box, Drawing } from "./contract";
import { toPng } from "../core/media/media";

jest.mock("../core/media/media", () => ({
  toPng: jest.fn(async media => ({ ...media, kind: "png", data: "raw" })),
}));

const load = () => undefined;
const box = { left: 24.2567, top: 90, width: 185, height: 28 };
const text: Drawing & { name: string } = {
  ...box, name: "SlideMD_a_e0_0", type: "text",
  spans: [
    { text: "例", font: "微软雅黑", size: 18, color: "#444444", bold: true },
    { text: "Site", font: "Arial", size: 18, color: "#0066cc", href: "https://example.org" },
  ],
};
const rect: Drawing & { name: string } = { ...box, name: "SlideMD_a_e1_0", type: "rect", fill: "#ccc" };
const paper = { ...rect, name: "SlideMD_a_e0_1", backdrop: true };
const image: Drawing & { name: string } = {
  ...box, name: "SlideMD_a_e2_0", type: "media", alt: "x 的平方",
  media: { kind: "svg", data: "<svg/>", widthPt: 17, heightPt: 22 },
};

function mockHost(options: {
  advanced?: boolean;
  supported?: boolean;
  vector?: boolean;
  failInsert?: boolean;
  switchPage?: boolean;
  ambiguous?: boolean;
  keepSelection?: boolean;
  failFormat?: boolean;
  readOnly?: boolean;
  moveDuringInsert?: boolean;
} = {}) {
  let nextId = 0;
  let selected = ["a"];
  let selectedShapes = ["manual"];
  const deletes: Array<() => void> = [];
  const hyperlink = jest.fn();
  const substring = jest.fn((_start: number, _length: number) => ({ font: {}, setHyperlink: hyperlink }));

  function shape(type: string, value: string, geometry: Box) {
    const id = String(++nextId);
    return {
      ...geometry, left: Number(geometry.left.toFixed(2)), id, type, name: `manual-${id}`, load,
      lineFormat: {}, setZOrder: jest.fn(), fill: {
        setSolidColor: () => { if (options.failFormat) throw new Error("format error"); },
      },
      textFrame: {
        textRange: { load, text: value, paragraphFormat: {}, getSubstring: substring },
      },
      delete: jest.fn(),
    };
  }
  function createSlide(id: string) {
    const items = [shape("TextBox", "手工内容", box)];
    function add(type: string, value: string, geometry: Box) {
      const item = shape(type, value, geometry);
      item.delete.mockImplementation(() => { deletes.push(() => items.splice(items.indexOf(item), 1)); });
      items.unshift(item); // The new object is deliberately never the last one.
      return item;
    }
    return {
      id, add,
      setSelectedShapes(ids: string[]) { if (!options.keepSelection) selectedShapes = ids; },
      shapes: {
        items,
        load() {
          if (deletes.length) throw new Error("same-batch verification sees the pre-delete collection");
        },
        getItem: jest.fn((id: string) => {
          const found = items.find(item => item.id === id);
          if (!found) throw new Error("unknown shape");
          return found;
        }),
        addTextBox: (value: string, geometry: Box) => add("TextBox", value, geometry),
        addGeometricShape: (_type: string, geometry: Box) => add("GeometricShape", "", geometry),
      },
    };
  }

  const a = createSlide("a");
  const b = createSlide("b");
  const getItem = (id: string) => id === "a" ? a : b;
  const insert = jest.fn((_data: string, config: Office.SetSelectedDataOptions,
    done: (result: { status: string }) => void) => {
    const target = getItem(selected[0]);
    if (options.moveDuringInsert) target.shapes.items[0].left += 10;
    if (options.failInsert) return done({ status: "failed" });
    target.add(config.coercionType === "svg" ? "Graphic" : "Image", "", box);
    if (options.ambiguous) target.add("Image", "", box);
    if (options.switchPage) selected = ["a"];
    done({ status: "ok" });
  });
  const presentation = {
    slides: { load, getItem, items: [a, b] },
    getSelectedSlides: () => ({ load, items: selected.map(getItem) }),
    getSelectedShapes: () => ({ load, items: selectedShapes }),
    setSelectedSlides: (ids: string[]) => { selected = ids; },
    pageSetup: { load: jest.fn(), slideWidth: 960, slideHeight: 540 },
  };
  const ctx = { presentation, sync: async () => { for (const apply of deletes.splice(0)) apply(); } };
  Object.assign(globalThis, {
    PowerPoint: { run: (f: (c: typeof ctx) => unknown) => f(ctx) },
    Office: {
      DocumentMode: { ReadOnly: "readOnly", ReadWrite: "readWrite" },
      AsyncResultStatus: { Succeeded: "ok" }, CoercionType: { XmlSvg: "svg", Image: "png" },
      context: {
        document: { mode: options.readOnly ? "readOnly" : "readWrite", setSelectedDataAsync: insert },
        requirements: {
          isSetSupported: (set: string, version: string) => set === "PowerPointApi"
            ? options.supported !== false && (version === "1.8" || options.advanced !== false)
            : version === "1.1" || options.vector !== false,
        },
      },
    },
  });
  return { a, b, insert, substring, hyperlink, presentation };
}

describe("PowerPoint adapter", () => {
  beforeEach(() => { jest.clearAllMocks(); });

  test("refuses to write on an unsupported host", async () => {
    const { b } = mockHost({ supported: false });
    await expect(powerpoint.draw("b", [text])).rejects.toThrow("1.8");
    expect(b.shapes.items).toHaveLength(1);
  });

  test("does not guess the target from a missing or multiple selection", async () => {
    const { presentation } = mockHost();
    presentation.setSelectedSlides([]);
    await expect(powerpoint.selected()).rejects.toThrow("一张");
    presentation.setSelectedSlides(["a", "b"]);
    await expect(powerpoint.selected()).rejects.toThrow("一张");
    await powerpoint.select("b");
    expect(await powerpoint.selected()).toBe("b");
  });

  test("targets a slide by ID and records native shapes with host-rounded bounds", async () => {
    const { a, b, hyperlink, substring } = mockHost();
    const manual = b.shapes.items[0];
    expect(await powerpoint.selected()).toBe("a");
    expect(await powerpoint.ids()).toEqual(["a", "b"]);
    expect(await powerpoint.pageSize()).toEqual({ width: 960, height: 540 });
    const result = await powerpoint.draw("b", [text, rect]);
    expect(result).toContainEqual(expect.objectContaining({
      name: text.name, left: 24.26, text: "例Site", id: b.shapes.items[1].id,
    }));
    expect(substring).toHaveBeenCalledWith(1, 4);
    expect(hyperlink).toHaveBeenCalledWith({ address: "https://example.org" });
    expect(b.shapes.items[1].textFrame).toMatchObject({
      wordWrap: false, autoSizeSetting: "AutoSizeNone", topMargin: 0, bottomMargin: 0,
      leftMargin: 0, rightMargin: 0, verticalAlignment: "Top",
    });
    expect(a.shapes.items).toHaveLength(1);
    await powerpoint.remove("b", result);
    expect(b.shapes.items).toEqual([manual]);
    expect(manual.delete).not.toHaveBeenCalled();
  });

  test("never uses 1.10-only operations when running on 1.8", async () => {
    const { presentation, hyperlink } = mockHost({ advanced: false });
    expect(await powerpoint.pageSize()).toBeNull();
    await powerpoint.draw("a", [text]);
    expect(presentation.pageSetup.load).not.toHaveBeenCalled();
    expect(hyperlink).not.toHaveBeenCalled();
  });

  test("a read-only presentation can still be inspected but cannot be changed", async () => {
    const { b } = mockHost({ readOnly: true });
    const existing = await powerpoint.inspect("b");
    await expect(powerpoint.create("blank")).rejects.toThrow("只读");
    await expect(powerpoint.draw("b", [text])).rejects.toThrow("只读");
    await expect(powerpoint.remove("b", existing)).rejects.toThrow("只读");
    expect(b.shapes.items).toHaveLength(1);
  });

  test("PowerPoint 1.8 sends only the template backdrop behind the user's artwork", async () => {
    const { b } = mockHost({ advanced: false });
    await powerpoint.draw("b", [paper, rect, text]);
    const [title, rule, backdrop, manual] = b.shapes.items;
    expect(backdrop.setZOrder).toHaveBeenCalledWith("SendToBack");
    for (const shape of [title, rule, manual]) expect(shape.setZOrder).not.toHaveBeenCalled();
  });

  test.each([true, false])("only empty layout prompts go behind the paper, keeping z-order (1.10=%s)", async advanced => {
    const { b } = mockHost({ advanced });
    function placeholder(type: string, containedType: string | null | undefined, zOrderPosition: number, hasText = false) {
      const frame = { hasText, isNullObject: false, load() { return this; } };
      return Object.assign(b.add("Placeholder", "", box), {
        zOrderPosition,
        placeholderFormat: { type, containedType, load() { return this; } },
        getTextFrameOrNullObject: jest.fn(() => frame),
      });
    }
    const upper = placeholder("Title", null, 5);
    const lower = placeholder("Content", null, 2);
    const protectedShapes = [
      placeholder("Footer", null, 1), placeholder("Title", "TextBox", 4, true),
      placeholder("Content", "Image", 6), placeholder("Body", undefined, 7),
    ];
    if (advanced) protectedShapes.push(placeholder("Body", null, 8, true));
    const created = await powerpoint.draw("b", [paper, text, image]);
    expect(created).toHaveLength(3);
    expect(upper.setZOrder).toHaveBeenCalledWith("SendToBack");
    expect(lower.setZOrder).toHaveBeenCalledWith("SendToBack");
    expect(upper.setZOrder.mock.invocationCallOrder[0]).toBeLessThan(lower.setZOrder.mock.invocationCallOrder[0]);
    for (const shape of protectedShapes) expect(shape.setZOrder).not.toHaveBeenCalled();
    for (const shape of [upper, lower, ...protectedShapes]) {
      expect(shape.delete).not.toHaveBeenCalled();
      if (!advanced) expect(shape.getTextFrameOrNullObject).not.toHaveBeenCalled();
    }
  });

  test("leaves placeholders alone on incremental updates and failed writes", async () => {
    const { b } = mockHost({ failInsert: true });
    const prompt = b.add("Placeholder", "", box);
    await powerpoint.draw("b", [text]);
    await expect(powerpoint.draw("b", [paper, image])).rejects.toThrow("图片插入失败");
    expect(prompt.setZOrder).not.toHaveBeenCalled();
    expect(prompt.delete).not.toHaveBeenCalled();
  });

  test("does not report cleanup as successful when a shape remains after delete", async () => {
    const { b } = mockHost();
    const created = await powerpoint.draw("b", [text]);
    b.shapes.items[0].delete.mockImplementation(() => {});
    await expect(powerpoint.remove("b", created)).rejects.toThrow("未移除");
    expect(b.shapes.items).toHaveLength(2);
  });

  test("deletes by ID in reverse host order before reloading, leaving manual and newly staged shapes intact", async () => {
    const { b } = mockHost();
    const obsolete = await powerpoint.draw("b", [rect, text]);
    const replacement = await powerpoint.draw("b", [image]);
    const expected = b.shapes.items.filter(item => obsolete.some(s => s.id === item.id)).map(s => s.id).reverse();
    await powerpoint.remove("b", obsolete, replacement);
    expect(b.shapes.getItem.mock.calls.map(([id]) => id)).toEqual(expected);
    expect(b.shapes.items).toHaveLength(2);
    expect(b.shapes.items[0].id).toBe(replacement[0].id);
    expect(b.shapes.items[1].name).toMatch(/^manual-/);
  });

  test("flags a lost unrelated object even when every requested deletion succeeded", async () => {
    const { b } = mockHost();
    const old = await powerpoint.draw("b", [text]);
    b.shapes.items[0].delete.mockImplementation(() => { b.shapes.items.length = 0; });
    await expect(powerpoint.remove("b", old)).rejects.toThrow("其他对象缺失");
  });

  test("a failed image insert cannot roll back a newly moved native object", async () => {
    const { b } = mockHost({ failInsert: true, moveDuringInsert: true });
    await expect(powerpoint.draw("b", [rect, text, image])).rejects.toThrow("未能清理");
    expect(b.shapes.items).toHaveLength(2);
    expect(b.shapes.items[0].name).toBe(text.name);
    expect(b.shapes.items[0].delete).not.toHaveBeenCalled();
    expect(b.shapes.items[1].name).toMatch(/^manual-/);
  });

  test("checks the whole batch before deletion when a user moves, edits or renames a shape", async () => {
    const { b } = mockHost();
    const original = await powerpoint.draw("b", [text, rect]);
    const target = b.shapes.items[1];
    target.top += 2;
    await expect(powerpoint.remove("b", original)).rejects.toThrow("手动编辑");
    target.top -= 2;
    target.textFrame.textRange.text = "修订";
    await expect(powerpoint.remove("b", original)).rejects.toThrow("手动编辑");
    target.textFrame.textRange.text = "例Site";
    target.name = "renamed";
    await expect(powerpoint.remove("b", original)).rejects.toThrow("手动编辑");
    expect(b.shapes.items).toHaveLength(3);
    expect(b.shapes.items[0].delete).not.toHaveBeenCalled();
  });

  test("does not remove arbitrary objects or replace a preexisting name", async () => {
    const { b } = mockHost();
    await expect(powerpoint.remove("b", await powerpoint.inspect("b"))).rejects.toThrow();
    b.shapes.items[0].name = text.name;
    await expect(powerpoint.draw("b", [text])).rejects.toThrow("同名");
    expect(b.shapes.items).toHaveLength(1);
  });

  test("uses the unique new SVG ID, clears selection, and preserves unrelated objects", async () => {
    const { a, b, insert } = mockHost();
    const manualName = b.shapes.items[0].name;
    const result = await powerpoint.draw("b", [image]);
    expect(insert).toHaveBeenCalledWith("<svg/>", expect.objectContaining({
      coercionType: "svg", imageLeft: box.left, imageTop: box.top, imageWidth: box.width, imageHeight: box.height,
    }), expect.any(Function));
    expect(toPng).not.toHaveBeenCalled();
    expect(result[0].id).toBe(b.shapes.items[0].id);
    expect(b.shapes.items[0]).toMatchObject({ name: image.name, altTextDescription: image.alt });
    expect(b.shapes.items[1].name).toBe(manualName);
    expect(a.shapes.items).toHaveLength(1);
  });

  test("falls back to raw PNG when ImageCoercion 1.2 is missing", async () => {
    const { insert } = mockHost({ vector: false });
    await powerpoint.draw("b", [image]);
    expect(toPng).toHaveBeenCalledWith(image.media);
    expect(insert).toHaveBeenCalledWith("raw", expect.objectContaining({ coercionType: "png" }), expect.any(Function));
  });

  test("does not re-encode a supplied PNG", async () => {
    const { insert } = mockHost();
    await powerpoint.draw("a", [{ ...image, media: { ...image.media, kind: "png", data: "iVBORw==" } }]);
    expect(toPng).not.toHaveBeenCalled();
    expect(insert).toHaveBeenCalledWith("iVBORw==", expect.objectContaining({ coercionType: "png" }), expect.any(Function));
  });

  test("aborts before inserting if a manual object remains selected", async () => {
    const { insert } = mockHost({ keepSelection: true });
    await expect(powerpoint.draw("b", [image])).rejects.toThrow("选区");
    expect(insert).not.toHaveBeenCalled();
  });

  test.each([{ switchPage: true }, { ambiguous: true }])(
    "stops on uncertain attribution and leaves unconfirmed objects untouched: %j", async options => {
      const { a, b } = mockHost(options);
      await expect(powerpoint.draw("b", [text, image])).rejects.toThrow();
      expect(a.shapes.items).toHaveLength(1);
      expect(b.shapes.items.every(item => item.name.startsWith("manual-"))).toBe(true);
      expect(b.shapes.items.length).toBeGreaterThan(1);
    });

  test.each([{ failInsert: true }, { failFormat: true }])(
    "rolls back only confirmed staged objects after a host failure: %j", async options => {
      const { b } = mockHost(options);
      const manual = b.shapes.items[0];
      await expect(powerpoint.draw("b", [text, rect, image])).rejects.toThrow();
      expect(b.shapes.items).toEqual([manual]);
      expect(manual.delete).not.toHaveBeenCalled();
    });
});
