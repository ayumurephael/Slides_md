export const RENDER_QUALITY_PRESETS: Record<string, { name: string; scale: number }> = {
  ultra: { name: "超高质量", scale: 10 },
  very_high: { name: "极高质量", scale: 8 },
  high: { name: "高质量", scale: 6 },
  medium: { name: "中等质量", scale: 4 },
  low: { name: "标准质量", scale: 2 },
};

const STORAGE_KEY = "slidemd_render_quality";
let currentKey = "ultra";

function isPreset(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(RENDER_QUALITY_PRESETS, key);
}

try {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved && isPreset(saved)) currentKey = saved;
} catch {
  // Storage may be disabled in a managed Office environment.
}

export function getQualityKey(): string {
  return currentKey;
}

export function setRenderQuality(key: string, persist = true): void {
  if (!isPreset(key)) return;
  currentKey = key;
  if (!persist) return;
  try {
    localStorage.setItem(STORAGE_KEY, key);
  } catch {
    // Still use the chosen quality for this session.
  }
}

export function getRenderScale(): number {
  return RENDER_QUALITY_PRESETS[currentKey].scale;
}
