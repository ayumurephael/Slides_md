import { getQualityKey, RENDER_QUALITY_PRESETS, setRenderQuality } from "../core/media/render-config";
import { LAYOUT_OPTIONS, type LayoutType } from "../office/slide-layouts";
import { detectFonts, fonts, type FontKey } from "../fonts/font-catalog";
import { getFontState, parsePreferences, updateFontState } from "../fonts/font-manager";

function fillFonts(select: HTMLSelectElement, key: FontKey): void {
  if (select.options.length) return;
  const names = fonts[key];
  const local = detectFonts(names);
  for (const available of [true, false]) {
    const group = document.createElement("optgroup");
    group.label = available ? "本机检测到的字体" : "其他常用字体";
    for (const name of names) {
      if (local.has(name) !== available) continue;
      const option = new Option(name, name);
      option.style.fontFamily = '"' + name + '"';
      group.append(option);
    }
    if (group.childElementCount) select.append(group);
  }
  const saved = getFontState()[key];
  if (!names.includes(saved)) select.add(new Option(saved, saved));
}

export function createSettings(onChange: () => void, persist = true) {
  const dialog = document.querySelector<HTMLDialogElement>("#style-dialog")!;
  const form = dialog.querySelector("form")!;
  const select = (id: string) => form.querySelector<HTMLSelectElement>(id)!;
  const zh = select("#zh-font-select");
  const en = select("#en-font-select");
  const code = select("#code-font-select");
  const quality = select("#render-quality");
  const layout = select("#slide-layout");
  const size = form.querySelector<HTMLInputElement>("#font-size")!;
  const editorSize = form.querySelector<HTMLInputElement>("#editor-size")!;
  const themes = form.elements.namedItem("theme") as RadioNodeList;
  const color = form.querySelector<HTMLInputElement>("#font-color")!;
  const format = select("#page-format");
  for (const { type, name } of LAYOUT_OPTIONS) layout.add(new Option(name, type));
  for (const [key, preset] of Object.entries(RENDER_QUALITY_PRESETS)) {
    quality.add(new Option(preset.name + " · " + preset.scale + "×", key));
  }

  // Preserve custom choices when a dialog is cancelled. Ribbon changes are
  // read from the same preferences when the dialog reopens.
  let selected: LayoutType = "blank";
  document.querySelector<HTMLButtonElement>("#style-button")!.onclick = () => {
    const settings = getFontState();
    fillFonts(zh, "selectedZhFont");
    fillFonts(en, "selectedEnFont");
    fillFonts(code, "selectedCodeFont");
    zh.value = settings.selectedZhFont;
    en.value = settings.selectedEnFont;
    code.value = settings.selectedCodeFont;
    size.valueAsNumber = settings.fontSize;
    editorSize.valueAsNumber = settings.editorSize;
    themes.value = settings.theme;
    color.value = settings.fontColor;
    format.value = settings.pageFormat;
    layout.value = selected;
    quality.value = getQualityKey();
    dialog.showModal();
    dialog.scrollTop = 0;
  };

  form.onsubmit = event => {
    event.preventDefault();
    updateFontState({
      selectedZhFont: zh.value, selectedEnFont: en.value, selectedCodeFont: code.value,
      fontSize: size.valueAsNumber, fontColor: color.value,
      editorSize: editorSize.valueAsNumber,
      theme: themes.value as ReturnType<typeof getFontState>["theme"],
      pageFormat: format.value as ReturnType<typeof getFontState>["pageFormat"],
    }, persist);
    selected = layout.value as LayoutType;
    setRenderQuality(quality.value, persist);
    dialog.close();
    onChange();
  };

  return {
    layout: () => selected,
    layoutName: () => LAYOUT_OPTIONS.find(option => option.type === selected)!.name,
    snapshot: () => JSON.stringify({ fonts: getFontState(), layout: selected, quality: getQualityKey() }),
    restore(payload?: string) {
      if (!payload) return;
      const saved = JSON.parse(payload);
      const option = LAYOUT_OPTIONS.find(item => item.type === saved?.layout);
      if (!option || typeof saved?.quality !== "string" || !saved?.fonts) throw new Error("窗口排版设置无效。");
      selected = option.type;
      updateFontState(parsePreferences(saved.fonts), persist);
      setRenderQuality(saved.quality, persist);
      onChange();
    },
  };
}
