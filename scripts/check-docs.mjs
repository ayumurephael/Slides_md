import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import MarkdownIt from "markdown-it";

const root = fileURLToPath(new URL("../", import.meta.url));
const markdown = new MarkdownIt();
const docs = readdirSync(join(root, "docs"), { recursive: true })
  .filter(file => file.endsWith(".md")).map(file => join("docs", file));

// Check case even on Windows. GitHub paths are case-sensitive.
function existsInProject(file) {
  let dir = root;
  for (const part of relative(root, file).split(sep)) {
    if (part === ".." || !readdirSync(dir).includes(part)) return false;
    dir = join(dir, part);
  }
  return true;
}

const errors = [];
for (const file of ["README.md", ...docs]) {
  const source = join(root, file);
  const tokens = markdown.parse(readFileSync(source, "utf8"), {});
  for (const block of tokens) {
    for (const token of block.children ?? []) {
      const link = token.attrGet("href") || token.attrGet("src");
      if (!link || /^(?:[a-z]+:|\/\/|#)/i.test(link)) continue;
      const path = decodeURIComponent(link.split(/[?#]/, 1)[0]);
      if (!existsInProject(resolve(dirname(source), path))) errors.push(file + " → " + link);
    }
  }
}

if (errors.length) throw new Error("Broken local documentation links:\n" + errors.join("\n"));
console.log("Checked local links in " + (docs.length + 1) + " Markdown files.");
