import { type Media, renderCache } from "./media";

export async function renderMath(
  latex: string,
  displayMode: boolean,
  fontSize = 18,
  color = "#333333"
): Promise<Media> {
  if (!latex.trim() || latex.length > 8192 || !Number.isFinite(fontSize) || fontSize <= 0) {
    throw new Error("公式为空、过长或字号无效");
  }
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) {
    throw new Error("公式颜色无效");
  }
  const key = `math:${fontSize}:${color}:${displayMode}:${latex}`;
  const cached = renderCache.get(key);
  if (cached) return cached;
  const { typeset } = await import("./math-svg");
  const result = await typeset(latex, displayMode, fontSize, color);
  renderCache.set(key, result);
  return result;
}
