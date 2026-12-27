import { build, context } from "esbuild";
import { cp, mkdir, readFile, writeFile, readdir, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { writeNotices } from "./notices.mjs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { surface } from "./surface.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const hosted = process.argv.includes("--hosted");
const dist = hosted ? join(root, "release", "site") : join(root, "dist");
const serving = process.argv.includes("--serve");
const local = "https://localhost:3000";
if (hosted && serving) throw new Error("托管发布不能使用开发服务。");
const origin = hosted ? "https://ayumurephael.github.io/Slides_md" : serving ? local : process.env.SLIDES_ORIGIN || local;
const target = new URL(origin);
if (target.protocol !== "https:" || (!hosted && target.origin !== origin) || /[<>&"']/.test(origin)) {
  throw new Error("SLIDES_ORIGIN 必须是 HTTPS 源地址，不含路径、尾部斜杠、查询或账号。");
}

const config = {
  absWorkingDir: root,
  entryPoints: { taskpane: "src/taskpane/taskpane.ts" },
  bundle: true,
  metafile: true,
  format: "esm",
  splitting: true,
  target: "es2022",
  outdir: dist,
  chunkNames: "chunks/[name]-[hash]",
  assetNames: "fonts/[name]-[hash]",
  loader: { ".md": "text", ".woff": "file", ".woff2": "file", ".ttf": "file" },
  minify: !serving,
  legalComments: "linked",
  plugins: [{
    name: "taskpane",
    setup(builder) {
      builder.onEnd(async result => {
        if (result.errors.length) return;
        await mkdir(dist, { recursive: true });
        const html = (await readFile(join(root, "src/taskpane/taskpane.html"), "utf8"))
          .replaceAll("<!-- surface -->", surface())
          .replace("</head>", '  <link rel="stylesheet" href="./taskpane.css">\n  <script type="module" src="./taskpane.js"></script>\n</head>');
        const manifest = (await readFile(join(root, "manifest.xml"), "utf8"))
          .replace("<AppDomain>" + local + "</AppDomain>", "<AppDomain>" + target.origin + "</AppDomain>")
          .replaceAll(local, origin);
        await Promise.all([
          writeNotices(result.metafile, root, dist),
          cp(join(root, "LICENSE"), join(dist, "LICENSE.txt")),
          cp(join(root, "assets"), join(dist, "assets"), { recursive: true }),
          writeFile(join(dist, "taskpane.html"), html),
          // Keep published receipt hashes stable across checkout line endings.
          writeFile(join(dist, "manifest.xml"), hosted ? manifest.replace(/\r?\n/g, "\r\n") : manifest),
          writeFile(join(dist, "index.html"), '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=./taskpane.html">'),
        ]);
        // Production builds remove only obsolete hashed esbuild outputs.
        if (!serving) {
          const files = new Set(Object.keys(result.metafile.outputs).map(name => join(root, name)));
          for (const subdir of ["chunks", "fonts"]) {
            const dir = join(dist, subdir);
            for (const entry of await readdir(dir, { withFileTypes: true })) {
              if (!entry.isFile() || !/-[A-Z0-9]{8}\.(?:js(?:\.LEGAL\.txt)?|woff2?|ttf)$/.test(entry.name)) continue;
              const path = join(dir, entry.name);
              if (!files.has(path)) await unlink(path);
            }
          }
        }
      });
    },
  }],
};

if (serving) {
  const { default: certs } = await import("office-addin-dev-certs");
  const directory = join(homedir(), ".office-addin-dev-certs");
  const { cert, key } = process.argv.includes("--existing-certs")
    ? { cert: await readFile(join(directory, "localhost.crt")), key: await readFile(join(directory, "localhost.key")) }
    : await certs.getHttpsServerOptions();
  const runtime = await context(config);
  await runtime.watch();
  const { createServer } = await import("node:https");
  const mime = { html: "text/html", js: "text/javascript", css: "text/css", woff2: "font/woff2", woff: "font/woff",
    ttf: "font/ttf", png: "image/png", xml: "application/xml", txt: "text/plain" };
  // Serve only the fixed distribution tree on the loopback interface.
  createServer({ cert, key }, async (req, res) => {
    try {
      const path = new URL(req.url, local).pathname.slice(1) || "index.html";
      const ext = path.split(".").pop();
      if (!/^(?:(?:assets|fonts|chunks)\/)?[a-zA-Z0-9_.-]+$/.test(path) || !Object.hasOwn(mime, ext)) throw Error();
      const bytes = await readFile(join(dist, path));
      res.writeHead(200, { "Content-Type": mime[ext], "Cache-Control": "no-store" });
      res.end(bytes);
    } catch {
      res.writeHead(404).end();
    }
  }).listen(3000, "localhost", () => console.log(local + "/taskpane.html"));
} else {
  await build(config);
  if (hosted) {
    const { packageSite } = await import("./package-site.mjs");
    await packageSite(root, dist, origin);
  }
  console.log("Slides MD → " + dist + "/manifest.xml · " + origin);
}
