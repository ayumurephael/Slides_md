// Run with node scripts/icons.mjs. Rasterize the Office ribbon artwork without
// depending on installed fonts, a browser or an external SVG converter.
import { crc32, deflateSync } from "node:zlib";
import { writeFile } from "node:fs/promises";

function uint32(n) {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(n);
  return buf;
}

function chunk(name, data) {
  const body = Buffer.concat([Buffer.from(name), data]);
  return Buffer.concat([uint32(data.length), body, uint32(crc32(body))]);
}

const ink = [49, 71, 62]; // #31473e
const clay = [160, 68, 37]; // #a04425

function brand(size) {
  const angles = (size < 20 ? [-48, 8, 36] : [-48, -20, 8, 36]).map(a => a * Math.PI / 180);
  const half = size < 20 ? 1.22 : size < 40 ? .97 : .8;
  return (x, y) => {
    const u = x * 36 / size - 18;
    const v = y * 36 / size - 18;
    return angles.some(a => {
      const dx = u * Math.cos(a) + v * Math.sin(a);
      const dy = v * Math.cos(a) - u * Math.sin(a);
      const radius = t => (dx / (16 + t)) ** 2 + (dy / (6.6 + t)) ** 2;
      return radius(half) <= 1 && radius(-half) >= 1;
    }) ? clay : null;
  };
}

// Draw on a 16-unit square so critical edges align with small ribbon pixels.
function stroke(width, ...points) {
  const lines = [];
  for (let i = 2; i < points.length; i += 2) {
    const x = points[i - 2], y = points[i - 1];
    const dx = points[i] - x, dy = points[i + 1] - y;
    lines.push({ x, y, dx, dy, length2: dx * dx + dy * dy });
  }
  return (u, v) => lines.some(({ x, y, dx, dy, length2 }) => {
    const t = Math.min(1, Math.max(0, ((u - x) * dx + (v - y) * dy) / length2));
    return (u - x - t * dx) ** 2 + (v - y - t * dy) ** 2 <= (width / 2) ** 2;
  });
}

function polygon(...points) {
  return (x, y) => {
    let inside = false;
    for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
      const x1 = points[i], y1 = points[i + 1], x2 = points[j], y2 = points[j + 1];
      if ((y1 > y) !== (y2 > y) && x < x1 + (x2 - x1) * (y - y1) / (y2 - y1)) inside = !inside;
    }
    return inside;
  };
}

function ribbon(size) {
  const small = size === 16;
  const pen = small ? 1.45 : 1.08;
  const paint = (base, accents) => (x, y) => {
    const u = x * 16 / size, v = y * 16 / size;
    if (accents.some(hit => hit(u, v))) return clay;
    if (base.some(hit => hit(u, v))) return ink;
    return null;
  };
  return {
    // Leave the paper open at the pencil tip and cut a clear band at the cap.
    edit: paint([
      stroke(pen, 5, 14.5, 2.6, 14.5, 1.9, 14.2, 1.5, 13.5, 1.5, 2.5, 1.9, 1.8, 2.6, 1.5,
        10.4, 1.5, 11.1, 1.8, 11.5, 2.5, 11.5, 4),
      stroke(pen, 4.4, 4.6, 8.4, 4.6),
      stroke(pen, 4.4, 7.5, 6.4, 7.5),
    ], [
      polygon(6.55, 14.7, 7.15, 11.65, 12.1, 6.7, 14.55, 9.15, 9.6, 14.1),
      polygon(12.7, 6.1, 13.5, 5.3, 14, 5.22, 15.95, 7.17, 15.87, 7.67, 15.15, 8.55),
    ]),
    present: paint([
      stroke(pen, 2, 2, 2, 10.5, 14, 10.5, 14, 2),
      stroke(small ? 2 : 1.6, 1.4, 2, 14.6, 2),
      stroke(pen, 8, 10.5, 8, 12.7),
      stroke(pen, 4.8, 14.6, 8, 12.5, 11.2, 14.6),
    ], [
      stroke(small ? 1.7 : 1.4, 5.2, 6.5, 10.7, 6.5),
      stroke(small ? 1.7 : 1.4, 8.7, 4.5, 10.8, 6.5, 8.7, 8.5),
    ]),
    // Draw 文 and A as custom outlines. A broader thin stroke keeps the
    // counters open while retaining the contrasting weight at 16 px.
    "font-zh": paint([
      polygon(.95, 4, 12, 4, 13.35, 2.65, 15.3, 4.4, 15, 5.15, 1.25, 5.15),
      polygon(10.2, 4.8, 12.35, 5.2, 11.1, 7.8, 9.65, 9.95, 7.8, 11.8, 5.4, 13.5,
        3.05, 14.55, .9, 15.1, .6, 14.4, 2.75, 13.3, 4.7, 12.1, 6.55, 10.5, 8.1, 8.75, 9.35, 6.75),
      polygon(4.7, 4.75, 6.05, 4.75, 7.05, 7.1, 8.6, 9.1, 10.25, 10.55, 12.15, 11.75,
        13.9, 12.45, 15.65, 12.95, 14, 14.95, 11.85, 14.05, 9.7, 12.65, 7.7, 10.65, 6.05, 8.1),
    ], [
      polygon(6.35, .9, 6.7, .45, 8.65, 1.05, 9.3, 1.7, 9.45, 2.45, 9, 3.1, 8.05, 3.2),
    ]),
    "font-en": paint([
      polygon(.8, 14.75, .8, 13.8, 2.2, 13.35, 7.45, 1.1, 8.9, 1.1, 13.85, 13.4,
        15.2, 13.8, 15.2, 14.75, 9, 14.75, 9, 13.8, 10.75, 13.4, 7.15, 4.2,
        small ? 4 : 3.65, 13.35, 5.65, 13.8, 5.65, 14.75),
    ], [
      polygon(5.2, 9, 9.35, 9, 9.9, 10.4, 4.7, 10.4),
    ]),
  };
}

function raster(size, sample) {
  const bytes = [];
  for (let y = 0; y < size; y++) {
    bytes.push(0); // PNG scanline filter
    for (let x = 0; x < size; x++) {
      let red = 0, green = 0;
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
        const color = sample(x + (i + .5) / 8, y + (j + .5) / 8);
        if (color === clay) red++;
        if (color === ink) green++;
      }
      const coverage = red + green;
      const rgb = green ? ink.map((c, k) => Math.round((green * c + red * clay[k]) / coverage)) : clay;
      bytes.push(...rgb, Math.round(255 * coverage / 64));
    }
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.concat([uint32(size), uint32(size), Buffer.from([8, 6, 0, 0, 0])])),
    chunk("IDAT", deflateSync(Buffer.from(bytes))), chunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const size of [16, 32, 80]) {
  for (const [name, sample] of Object.entries({ icon: brand(size), ...ribbon(size) })) {
    await writeFile(new URL(`../assets/${name}-${size}.png`, import.meta.url), raster(size, sample));
  }
}
