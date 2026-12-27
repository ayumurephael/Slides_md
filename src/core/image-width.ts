// The destination stays a normal Markdown URL, including for multi-MiB
// attachments. Width is optional presentation metadata in the image title.
// Preserve an existing human-readable title before a trailing [width=…].
const size = /(?:^width=(\d{1,5})| \[width=(\d{1,5})\])$/;

export function imageWidth(title: string | null): number | undefined {
  const match = size.exec(title ?? "");
  const px = Number(match?.[1] ?? match?.[2]);
  return px >= 1 && px <= 16384 ? px : undefined;
}

export function withImageWidth(title: string, px?: number): string {
  const text = imageWidth(title) ? title.replace(size, "") : title;
  if (px === undefined) return text;
  if (!Number.isInteger(px) || px < 1 || px > 16384) throw new Error("请输入 1 到 16384 之间的整数宽度。");
  return text ? text + " [width=" + px + "]" : "width=" + px;
}
