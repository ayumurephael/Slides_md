export interface RenderQuality {
  scale: number;
  dpi: number;
  name: string;
  description: string;
}

function preset(name: string, scale: number): RenderQuality {
  return { name, scale, dpi: 96 * scale, description: `位图最高 ${scale}×，矢量公式不受影响` };
}

export const RENDER_QUALITY_PRESETS: Record<string, RenderQuality> = {
  ultra: preset("超高质量", 10),
  very_high: preset("极高质量", 8),
  high: preset("高质量", 6),
  medium: preset("中等质量", 4),
  low: preset("标准质量", 2),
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

export function getCurrentRenderQuality(): RenderQuality {
  return RENDER_QUALITY_PRESETS[currentKey];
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
  return getCurrentRenderQuality().scale;
}
