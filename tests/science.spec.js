const { test, expect } = require("@playwright/test");
const { readFile } = require("node:fs/promises");
const { pathToFileURL } = require("node:url");
const esbuild = require("esbuild");

let server, origin;

test.beforeAll(async () => {
  server = await esbuild.context({});
  const { port } = await server.serve({ host: "127.0.0.1", port: 0, servedir: "dist" });
  origin = "http://127.0.0.1:" + port;
});
test.afterAll(async () => { await server?.dispose(); });

// Allow split bundles and fonts from this build only. No test needs a CDN or a real document.
async function openManuscript(page, name, source) {
  const blocked = [];
  await page.context().route(/^https?:/, route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (url.hostname !== "appsforoffice.microsoft.com") blocked.push(url.href);
    return route.abort();
  });
  await page.goto(origin + "/taskpane.html");
  await expect(page.locator(".cm-content")).toBeVisible();
  await page.locator("#import-file").setInputFiles({
    name, mimeType: name.endsWith(".tex") ? "application/x-tex" : "text/markdown",
    buffer: Buffer.from(source),
  });
  await expect(page.locator("#md-preview")).toBeVisible();
  return blocked;
}

async function offlinePresentation(page, testInfo, review = []) {
  await page.click("#file-button");
  const download = page.waitForEvent("download");
  await page.click('[data-action="html"]');
  if (review.length) {
    await expect(page.locator("#prompt-dialog")).toBeVisible();
    for (const message of review) await expect(page.locator("#prompt-locations")).toContainText(message);
    await page.click("#prompt-accept");
  }
  const file = testInfo.outputPath("science.html");
  await (await download).saveAs(file);
  const viewer = await page.context().newPage();
  await page.context().setOffline(true);
  await viewer.goto(pathToFileURL(file).href);
  await expect(viewer.locator("section:visible")).toHaveCount(1);
  return viewer;
}

// Decode the actual <img>, then inspect its SVG without attaching markup to the page.
async function inspectVector(img) {
  await expect(img).toBeVisible({ timeout: 12000 });
  await expect(img).toHaveAttribute("src", /^data:image\/svg\+xml/);
  const details = await img.evaluate(async node => {
    await node.decode();
    const xml = decodeURIComponent(node.src.slice(node.src.indexOf(",") + 1));
    const doc = new DOMParser().parseFromString(xml, "image/svg+xml");
    return {
      alt: node.alt,
      area: node.naturalWidth * node.naturalHeight,
      paths: doc.querySelectorAll("path[d]").length,
      text: doc.documentElement.textContent,
      invalid: !!doc.querySelector("parsererror, foreignObject, image, script, a, style"),
    };
  });
  expect(details.area).toBeGreaterThan(0);
  expect(details.paths).toBeGreaterThan(0);
  expect(details.invalid).toBe(false);
  return details;
}

test("TeX frames preserve chemistry, physics, cross-references and matrices in offline HTML", async ({ page }, testInfo) => {
  const source = String.raw`\documentclass{beamer}
\usepackage{amsmath}
\begin{document}
\begin{frame}{反应速率}
\begin{itemize}
  \item \textbf{反应} $\ce{2H2 + O2 -> 2H2O}$
  \item 参见 \eqref{rate}，时间为 $\units[5]{s}$。
\end{itemize}
$$\dv{c}{t} = -kc \tag{A.1}\label{rate}$$
\end{frame}
\begin{frame}{测量矩阵}
\begin{tabular}{lc}
样本 & 值 \\
甲 & 0.125 \\
\end{tabular}

$$\begin{Bmatrix}a&b\\c&d\\e&f\\g&h\end{Bmatrix}$$
\end{frame}
\end{document}`;
  const blocked = await openManuscript(page, "kinetics.tex", source);
  const preview = page.locator("#md-preview");
  await expect(page.locator("#page-count")).toHaveText("1 / 2");
  await expect(preview.locator("h1")).toHaveText("反应速率");
  await expect(preview.locator("li strong")).toHaveText("反应");
  await expect(preview).toContainText("参见 (A.1)");
  const chemistry = String.raw`\ce{2H2 + O2 -> 2H2O}`;
  const units = String.raw`\units[5]{s}`;
  // Both extensions exercise the local MathJax path beyond the default KaTeX preview.
  await inspectVector(preview.getByAltText(chemistry, { exact: true }));
  await inspectVector(preview.getByAltText(units, { exact: true }));
  const equation = await inspectVector(preview.locator(".math-block img"));
  expect(equation.alt).toContain("\\dv{c}{t}");
  await page.click("#next");
  await expect(preview.locator("h1")).toHaveText("测量矩阵");
  await expect(preview.locator("td").last()).toHaveText("0.125");
  await expect(preview.locator(".math-block .katex")).toBeVisible();

  const viewer = await offlinePresentation(page, testInfo);
  const slide = viewer.locator("section:visible");
  await expect(viewer.locator("output")).toHaveText("1 / 2");
  await expect(slide).toContainText("参见 (A.1)");
  await expect(slide.locator("img")).toHaveCount(3);
  for (const alt of [chemistry, units, equation.alt]) await inspectVector(slide.getByAltText(alt, { exact: true }));
  await viewer.keyboard.press("ArrowRight");
  await expect(slide).toContainText("测量矩阵");
  await expect(slide).toContainText("0.125");
  const matrix = await inspectVector(slide.locator("img"));
  expect(matrix.alt).toContain("\\begin{Bmatrix}");
  expect(blocked).toEqual([]);
});

test("Mermaid labels survive SVG export while raw HTML stays literal", async ({ page }, testInfo) => {
  const literal = "<script>window.scienceExample = true</script>";
  const source = [
    "# 校准流程", "", literal, "", "```mermaid", "flowchart LR", "A[取样] --> B[校准] --> C[复核]", "```",
  ].join("\n");
  const blocked = await openManuscript(page, "process.md", source);
  const preview = page.locator("#md-preview");
  const checkContent = async (root, img) => {
    const graph = await inspectVector(img);
    for (const label of ["取样", "校准", "复核"]) expect(graph.text).toContain(label);
    await expect(root).toContainText(literal);
    await expect(root.locator("script")).toHaveCount(0);
    expect(await root.evaluate(() => window.scienceExample)).toBeUndefined();
  };
  await checkContent(preview, preview.locator("img"));
  const viewer = await offlinePresentation(page, testInfo);
  await checkContent(viewer.locator("section:visible"), viewer.getByAltText("Mermaid", { exact: true }));
  expect(blocked).toEqual([]);
});

test("unsupported diagrams, invalid math and unavailable TikZ keep source and report fallback", async ({ page }, testInfo) => {
  const source = [
    "# 保存原文", "", "```mermaid", "flowchart LR", "A --> B", "style A fill:red", "```", "",
    "$$\\unknownCommand{x}$$", "", "```tikz", "\\draw (0,0) -- (1,1);", "```",
  ].join("\n");
  const blocked = await openManuscript(page, "fallback.md", source);
  const preview = page.locator("#md-preview");
  await expect(preview.locator("pre[data-mermaid]")).toHaveAttribute("title", /保留源码/);
  await expect(preview.locator("code[data-math]")).toHaveAttribute("title", /保留源码/, { timeout: 12000 });
  await expect(preview).toContainText("\\draw (0,0)");
  expect(blocked).toEqual([]);

  const viewer = await offlinePresentation(page, testInfo, ["Mermaid", "公式", "TikZ"]);
  expect(blocked).toContain("https://tikzjax.com/v1/tikzjax.js");
  const slide = viewer.locator("section:visible");
  await expect(slide.locator("img")).toHaveCount(0);
  for (const literal of ["style A fill:red", "\\unknownCommand{x}", "\\draw (0,0) -- (1,1);"]) {
    await expect(slide).toContainText(literal);
  }
  const status = page.locator("#status-bar");
  for (const warning of ["降级", "Mermaid", "公式", "TikZ"]) await expect(status).toContainText(warning);
  await expect(page.locator("iframe")).toHaveCount(0);
});

test("public copy omits speaker notes from titles, body and metadata and typesets local commands", async ({ page }, info) => {
  const source = [
    "\\begin{frame}{公开<!-- PRIVATE -->标题}", "% PRIVATE", "公开结果",
    "\\note[item]{PRIVATE", "---", "# PRIVATE", "}",
    "$$\\newcommand{\\foo}{x}\\foo$$", "\\end{frame}",
  ].join("\n");
  await openManuscript(page, "review.tex", source);
  await expect(page.locator("#page-count")).toHaveText("1 / 1");
  await expect(page.locator("#md-preview h1")).toHaveText("公开标题");
  await expect(page.locator("#md-preview")).not.toContainText("PRIVATE");
  await expect(page.locator("#md-preview .katex")).toBeVisible();
  const viewer = await offlinePresentation(page, info, ["注释", "备注"]);
  await expect(viewer).toHaveTitle("公开标题");
  await expect(viewer.locator("section:visible")).toContainText("公开结果");
  await inspectVector(viewer.locator("section:visible img"));
  expect(await readFile(info.outputPath("science.html"), "utf8")).not.toContain("PRIVATE");
  await expect(page.locator(".cm-content")).toContainText("PRIVATE");
});

test("unrecoverable overflow blocks download and links back to the row containing the extra field", async ({ page }) => {
  const source = "# 首页\n---\n# 实验记录\n\nA | B\n---|---\n12 | 34 | 99999";
  await openManuscript(page, "table.md", source);
  const downloads = [];
  page.on("download", file => downloads.push(file));
  await page.click("#file-button");
  await page.click('[data-action="html"]');
  await expect(page.locator("#prompt-dialog")).toBeVisible();
  const link = page.locator("#prompt-locations button");
  await expect(link).toContainText(/第 2 页.*行 5.*3 列.*2 列/);
  await expect(page.locator("#prompt-accept")).toBeHidden();
  await link.click();
  await expect(page.locator("#page-count")).toHaveText("2 / 2");
  await expect(page.locator(".cm-content")).toContainText("99999");
  expect(downloads).toEqual([]);
});

test("returning from the final render review never starts a download", async ({ page }) => {
  await openManuscript(page, "image.md", "# 结果\n\n![实验数据](./figures/result.png)");
  const downloads = [];
  page.on("download", file => downloads.push(file));
  await page.click("#file-button");
  await page.click('[data-action="html"]');
  await expect(page.locator("#prompt-locations")).toContainText("图片加载失败");
  await page.click('#prompt-dialog button[value="cancel"]');
  await expect(page.locator("#status-bar")).toHaveText("已取消导出。");
  expect(downloads).toEqual([]);
});
