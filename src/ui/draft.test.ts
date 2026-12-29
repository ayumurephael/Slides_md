import { Draft } from "./draft";
import { getFontState, parsePreferences, updateFontState } from "../fonts/font-manager";
import { getQualityKey, setRenderQuality } from "../core/media/render-config";

test("single-page mode is determined by source origin, not by the number of delimiters", () => {
  const draft = new Draft();
  expect(draft.open("# 两页\r\n---\r\n# 二")).toBe("# 两页\n---\n# 二");
  draft.source += "!";
  draft.savedCopy(draft.source, "current", 2);
  expect(draft.dirty).toBe(true);
  draft.savedCopy(draft.source, "all", 2);
  expect(draft.dirty).toBe(false);
  draft.open("一页", "1234");
  draft.source += "\n---\n附录";
  expect(draft.single).toBe(true);
  draft.open("");
  expect(draft.single).toBe(false);
});

test("legacy preferences survive, but invalid values do not enter Office or styles", () => {
  const defaults = parsePreferences(null);
  const prefs = parsePreferences({
    selectedZhFont: "楷体", fontSize: 99999, fontColor: "red", selectedEnFont: "ab;cd",
  });
  expect(prefs).toEqual({ ...defaults, selectedZhFont: "楷体" });
});

test("choose local serif faces per language, while prioritizing explicit user settings", () => {
  const both = new Set(["Noto Serif SC", "Anthropic Serif"]);
  expect(parsePreferences(null, both)).toMatchObject({ selectedEnFont: "Anthropic Serif", selectedZhFont: "Noto Serif SC" });
  expect(parsePreferences(null, new Set(["Anthropic Serif"]))).toMatchObject({ selectedEnFont: "Anthropic Serif", selectedZhFont: "宋体" });
  expect(parsePreferences(null)).toMatchObject({ selectedEnFont: "Cambria", selectedZhFont: "宋体" });
  const saved = { selectedEnFont: "Arial", selectedZhFont: "微软雅黑" };
  expect(parsePreferences(saved, both)).toMatchObject(saved);
});

test("provisional formatting in a writer window never changes the parent's persisted settings", () => {
  const oldQuality = getQualityKey();
  const oldFonts = getFontState();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const setItem = jest.fn();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { setItem } });
  try {
    updateFontState({ fontSize: 22 }, false);
    setRenderQuality("medium", false);
    expect(getFontState().fontSize).toBe(22);
    expect(getQualityKey()).toBe("medium");
    expect(setItem).not.toHaveBeenCalled();
    updateFontState({ fontSize: 24 });
    setRenderQuality("high");
    expect(setItem).toHaveBeenCalledTimes(2);
  } finally {
    updateFontState(oldFonts, false);
    setRenderQuality(oldQuality, false);
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
