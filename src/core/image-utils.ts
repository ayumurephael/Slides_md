import { decodeImage, drawPng, type Media } from "./media";
import { parseSvg } from "./svg-media";

const MAX_BYTES = 8 * 1024 * 1024;
const TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);

function validateSource(src: string): URL {
  if (src.length > MAX_BYTES * 1.4) throw new Error("图片地址或内嵌数据过长");
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    throw new Error("请使用完整的 HTTPS 图片地址或内嵌图片");
  }
  if (url.protocol === "https:" && !url.username && !url.password) return url;
  if (url.protocol === "data:" && /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,/i.test(src)) return url;
  throw new Error("只支持 HTTPS 图片或内嵌 Base64 图片");
}

async function readImage(url: URL): Promise<Blob> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, {
      credentials: "omit", referrerPolicy: "no-referrer", signal: controller.signal,
    });
    if (!response.ok || !response.body) throw new Error("无法下载图片");
    if (response.redirected && !response.url.startsWith("https:")) throw new Error("图片重定向地址不受支持");
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
    if (!TYPES.has(type)) throw new Error("只支持 PNG、JPEG、GIF、WebP 和 SVG 图片");
    if (Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error("图片超过 8 MiB");
    const reader = response.body.getReader();
    const chunks: BlobPart[] = [];
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw new Error("图片超过 8 MiB");
      chunks.push(value as BlobPart);
    }
    if (!size) throw new Error("图片内容为空");
    return new Blob(chunks, { type });
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export async function renderImage(src: string): Promise<Media> {
  const blob = await readImage(validateSource(src));
  if (blob.type === "image/svg+xml") return parseSvg(await blob.text());
  const image = await decodeImage(blob);
  const { naturalWidth: width, naturalHeight: height } = image;
  if (width * height > 32 * 1024 * 1024 || Math.max(width, height) > 16_384) {
    throw new Error("图片像素尺寸过大，请先缩小图片");
  }
  return {
    kind: "png",
    data: drawPng(image, width, height, 1),
    widthPt: width * 0.75,
    heightPt: height * 0.75,
  };
}
