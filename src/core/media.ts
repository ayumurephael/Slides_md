import { getRenderScale } from "./render-config";

/** Physical dimensions are in Office points. PNG has no data URL prefix. */
export interface Media {
  kind: "svg" | "png";
  data: string;
  widthPt: number;
  heightPt: number;
  /** Distance from the baseline to the bottom of a math box. */
  depthPt?: number;
}

/** Bound RGBA memory to 32 MiB per surface, including on the 10x preset. */
const MAX_PIXELS = 8 * 1024 * 1024;
const MAX_SIDE = 8192;
const MAX_ENCODED_LENGTH = 16 * 1024 * 1024;

export function rasterScale(width: number, height: number, requested = getRenderScale()): number {
  if (![width, height, requested].every(n => Number.isFinite(n) && n > 0)) {
    throw new Error("图片尺寸无效");
  }
  return Math.min(requested, MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
}

export function encodeCanvas(canvas: HTMLCanvasElement): string {
  const png = canvas.toDataURL("image/png");
  const prefix = "data:image/png;base64,";
  if (!png.startsWith(prefix) || png.length <= prefix.length || png.length > MAX_ENCODED_LENGTH) {
    throw new Error("无法导出 PNG，请降低渲染质量或缩小图片");
  }
  return png.slice(prefix.length);
}

/** Image decoding never inserts remote markup into the task pane DOM. */
export async function decodeImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("图片解码超时")), 15_000);
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("图片解码失败"));
      image.src = url;
    });
    return image;
  } finally {
    clearTimeout(timer);
    image.onload = image.onerror = null;
    URL.revokeObjectURL(url);
  }
}

export function drawPng(image: HTMLImageElement, width: number, height: number, scale: number): string {
  const factor = rasterScale(width, height, scale);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(width * factor));
  canvas.height = Math.max(1, Math.floor(height * factor));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建图像画布");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return encodeCanvas(canvas);
}

/** Raster fallback for hosts that cannot insert SVG, retaining the original metrics. */
export async function toPng(media: Media): Promise<Media> {
  if (media.kind === "png") return media;
  const scale = getRenderScale();
  const image = await decodeImage(new Blob([media.data], { type: "image/svg+xml;charset=utf-8" }));
  const data = drawPng(image, media.widthPt * 4 / 3, media.heightPt * 4 / 3, scale);
  return { ...media, kind: "png", data };
}

/** Byte-accounted LRU shared by the renderers. Oversized entries are not retained. */
export class MediaCache {
  private readonly entries = new Map<string, Media>();
  private bytes = 0;

  constructor(private readonly budget = 8 * 1024 * 1024, private readonly limit = 128) {}

  get(key: string): Media | undefined {
    const entry = this.entries.get(key);
    if (entry) {
      this.entries.delete(key);
      this.entries.set(key, entry);
    }
    return entry;
  }

  set(key: string, media: Media): void {
    this.remove(key);
    const size = 2 * (key.length + media.data.length);
    if (size > this.budget || this.limit < 1) return;
    while (this.bytes + size > this.budget || this.entries.size >= this.limit) {
      this.remove(this.entries.keys().next().value!);
    }
    this.entries.set(key, media);
    this.bytes += size;
  }

  private remove(key: string): void {
    const entry = this.entries.get(key);
    if (entry) {
      this.bytes -= 2 * (key.length + entry.data.length);
      this.entries.delete(key);
    }
  }
}

export const renderCache = new MediaCache();
