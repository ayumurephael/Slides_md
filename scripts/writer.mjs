import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeNotices } from "./notices.mjs";
import { surface } from "./surface.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = join(root, "release");
const { outputFiles, metafile } = await build({
  absWorkingDir: root,
  entryPoints: ["src/taskpane/taskpane.ts"],
  outdir: out, format: "esm", bundle: true, target: "es2022", minify: true, write: false,
  legalComments: "eof", metafile: true,
  loader: { ".md": "text", ".woff": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
});
await writeNotices(metafile, root, out);
const notice = await readFile(join(root, "LICENSE"), "utf8") + "\n" +
  await readFile(join(out, "THIRD-PARTY-NOTICES.txt"), "utf8");
const js = outputFiles.find(file => file.path.endsWith(".js")).text;
const css = outputFiles.find(file => file.path.endsWith(".css")).text;
const html = (await readFile(join(root, "src/taskpane/taskpane.html"), "utf8"))
  .replace(/<script async id="office-js"[^>]*><\/script>/, "")
  .replaceAll("<!-- surface -->", surface())
  .replace("</head>", () => "<style>" + css + "</style></head>")
  .replace("</body>", () => '<pre hidden>' + notice.replaceAll("&", "&amp;").replaceAll("<", "&lt;") +
    '</pre><script type="module">' + js.replace(/<\/script/gi, "<\\/script") + "</script></body>");
await writeFile(join(out, "Slides-MD-Writer.html"), html);
console.log("Slides MD → release/Slides-MD-Writer.html");
