import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

// A dependency can be present in the input graph but entirely tree-shaken.
// Walk emitted inputs, including CSS, fonts and lazy chunks, using the deepest
// node_modules boundary so nested versions keep their own license text.
function bundledPackages(metafile, root) {
  if (!metafile?.outputs) throw new Error("生成第三方声明需要 esbuild metafile。");
  const folders = new Set();
  for (const output of Object.values(metafile.outputs)) {
    for (const [input, info] of Object.entries(output.inputs)) {
      if (info.bytesInOutput === 0) continue;
      const file = relative(root, resolve(root, input.replaceAll("\\", "/")));
      const parts = file.replaceAll("\\", "/").split("/");
      const index = parts.lastIndexOf("node_modules");
      if (index === -1 || parts[0] === ".." || isAbsolute(file)) continue;
      const end = index + (parts[index + 1]?.startsWith("@") ? 3 : 2);
      if (end < parts.length) folders.add(join(root, ...parts.slice(0, end)));
    }
  }
  return [...folders].sort();
}

const licenseName = /^(?:licen[cs]es?|unlicense|copying|ofl)(?:[-_][\w-]+)?(?:\.(?:txt|md|rst))?$/i;
const noticeName = /^(?:notice|copyright|patents|third[-_]party[-_]notices?)(?:[-_][\w-]+)?(?:\.(?:txt|md|rst))?$/i;

async function packageNotice(folder) {
  const read = async name => (await readFile(join(folder, name), "utf8")).replace(/\r\n?/g, "\n").trim();
  const pkg = JSON.parse(await read("package.json"));
  const id = pkg.name + "@" + pkg.version;
  const files = (await readdir(folder, { withFileTypes: true }))
    .filter(entry => entry.isFile()).map(entry => entry.name).sort();
  const documents = [];
  let hasLicense = false;
  for (const name of files) {
    if (!licenseName.test(name) && !noticeName.test(name)) continue;
    const text = await read(name);
    if (!text) continue;
    if (licenseName.test(name)) hasLicense = true;
    documents.push("[" + name + "]\n" + text);
  }

  // Some packages (e.g. fastdom) publish their full MIT grant only in README.
  // A heading, SPDX identifier or link by itself is not the license text.
  const readme = files.find(name => /^readme(?:\.(?:md|txt))?$/i.test(name));
  if (!hasLicense && readme) {
    const section = (await read(readme)).split(/^#{1,6}[ \t]+/m).find(s => /^licen[cs]e\s*\n/i.test(s));
    if (section && /copyright/i.test(section) && /permission is hereby granted/i.test(section) && /as is/i.test(section)) {
      documents.push("[" + readme + "]\n" + section.trim());
      hasLicense = true;
    }
  }

  const license = typeof pkg.license === "string" ? pkg.license : pkg.license?.type;
  // The MathJax font npm tarballs declare the same SPDX license as @mathjax/src
  // but omit its standard text. Include an exact local copy for each package.
  if (!hasLicense && license === "Apache-2.0" &&
      ["@mathjax/mathjax-newcm-font", "@mathjax/mathjax-mhchem-font-extension"].includes(pkg.name)) {
    const apache = await read("../src/LICENSE");
    if (/Apache License\s+Version 2\.0/.test(apache)) {
      documents.push("[Apache-2.0 text from @mathjax/src/LICENSE]\n" + apache);
      hasLicense = true;
    }
  }
  const summary = id + "  |  " + (license || "See package license text below");
  if (!hasLicense) documents.push("Missing license text in the installed package. Verify before distribution.");
  return { summary, hasLicense, text: [summary, ...documents].join("\n\n") };
}

export async function writeNotices(metafile, root, dist) {
  const packages = await Promise.all(bundledPackages(metafile, root).map(packageNotice));
  const entries = [...new Set(packages.map(pkg => pkg.text))].sort();
  const missing = [...new Set(packages.filter(pkg => !pkg.hasLicense).map(pkg => pkg.summary))].sort();
  const header = ["Slides MD — Third-party notices", "Bundled packages: " + entries.length];
  if (missing.length) {
    header.push("", "License text missing from installed packages. Verify before distribution:", ...missing);
    console.warn("以下依赖缺少许可证正文，发布前请核查并补齐：\n" + missing.join("\n"));
  }
  const body = [header.join("\n"), ...entries].join("\n\n" + "=".repeat(78) + "\n\n");
  await mkdir(dist, { recursive: true });
  await writeFile(join(dist, "THIRD-PARTY-NOTICES.txt"), body + "\n");
  return { count: entries.length, missing };
}
