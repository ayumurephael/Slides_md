import { DEFAULT_RENDER_OPTIONS, type RenderOptions } from "../types/ir";
import { detectFonts, preferred, type FontKey } from "./font-catalog";

type Preferences = Record<FontKey, string> & {
  theme: NonNullable<RenderOptions["theme"]>;
  editorSize: number;
  fontSize: number;
  fontColor: string;
  pageFormat: NonNullable<RenderOptions["pageFormat"]>;
};

const STORAGE_KEY = "slides-md-font-prefs";
const defaults: Preferences = {
  theme: "journal",
  editorSize: 14,
  selectedZhFont: "宋体",
  selectedEnFont: "Cambria",
  selectedCodeFont: DEFAULT_RENDER_OPTIONS.codeFontFamily,
  fontSize: DEFAULT_RENDER_OPTIONS.fontSize,
  fontColor: "#27342f",
  pageFormat: "auto",
};

function validName(value: unknown, fallback: string): string {
  return typeof value === "string" && /^[\p{L}\p{N}\p{M} ._()-]{1,80}$/u.test(value)
    && value.trim() ? value.trim() : fallback;
}

// Accept the previous storage schema while ignoring malformed/extra fields.
export function parsePreferences(saved: unknown, available?: ReadonlySet<string>): Preferences {
  const p = (saved && typeof saved === "object" ? saved : {}) as Partial<Preferences>;
  return {
    theme: p.theme === "industry" || p.theme === "minimal" ? p.theme : defaults.theme,
    editorSize: p.editorSize && Number.isInteger(p.editorSize) && p.editorSize >= 11 && p.editorSize <= 24
      ? p.editorSize : defaults.editorSize,
    selectedZhFont: validName(p.selectedZhFont, available?.has(preferred.zh) ? preferred.zh : defaults.selectedZhFont),
    selectedEnFont: validName(p.selectedEnFont, available?.has(preferred.en) ? preferred.en : defaults.selectedEnFont),
    selectedCodeFont: validName(p.selectedCodeFont, defaults.selectedCodeFont),
    fontSize: p.fontSize && Number.isInteger(p.fontSize) && p.fontSize >= 8 && p.fontSize <= 72
      ? p.fontSize : defaults.fontSize,
    fontColor: typeof p.fontColor === "string" && /^#[0-9a-f]{6}$/i.test(p.fontColor)
      ? p.fontColor : defaults.fontColor,
    pageFormat: p.pageFormat === "standard" || p.pageFormat === "wide" ? p.pageFormat : "auto",
  };
}

let settings = defaults;
export function initFontManager(): void {
  let saved: unknown;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
  } catch {
    // Managed storage or an unreadable previous preference must not prevent editing.
  }
  try {
    settings = parsePreferences(saved, detectFonts(Object.values(preferred)));
  } catch {
    settings = parsePreferences(saved);
  }
}

export function getFontState(): Readonly<Preferences> {
  return settings;
}

export function updateFontState(patch: Partial<Preferences>, persist = true): void {
  settings = parsePreferences({ ...settings, ...patch });
  if (!persist) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // The current session still uses the preferences in managed environments.
  }
}

export function getRenderOptions(): RenderOptions {
  const { selectedZhFont, selectedEnFont, selectedCodeFont, fontSize, fontColor, pageFormat } = settings;
  return {
    fontFamily: '"' + selectedEnFont + '", "' + selectedZhFont + '"',
    zhFontFamily: selectedZhFont, enFontFamily: selectedEnFont, codeFontFamily: selectedCodeFont,
    fontSize, fontColor, pageFormat, theme: settings.theme,
  };
}
