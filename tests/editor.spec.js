const { test, expect } = require("@playwright/test");
const { pathToFileURL } = require("node:url");
const esbuild = require("esbuild");

let service, origin;
test.beforeAll(async () => {
  service = await esbuild.context({});
  const server = await service.serve({ host: "127.0.0.1", port: 0, servedir: "dist" });
  origin = "http://127.0.0.1:" + server.port;
});
test.afterAll(async () => { await service?.dispose(); });

test.beforeEach(async ({ page, context }) => {
  await context.route("https://appsforoffice.microsoft.com/**", route => route.abort());
  await page.goto(origin + "/taskpane.html");
  await expect(page.locator(".cm-content")).toBeVisible();
});

test("narrow task pane, navigation, modes, history and settings", async ({page}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.screenshot({ path: testInfo.outputPath("empty.png") });
  await page.click("#editor-hint button");
  await expect(page.locator("#page-count")).toHaveText("1 / 3");
  await page.screenshot({ path: testInfo.outputPath("sample.png") });
  await page.click("#preview-view");
  await expect(page.locator("#md-preview .katex").first()).toBeVisible();
  await page.click("#next");
  await expect(page.locator("#md-preview table")).toBeVisible();
  await page.click("#edit-view");
  await page.click("#split");
  await expect(page.locator("#page-count")).toContainText("/ 4");
  await page.click("#undo");
  await expect(page.locator("#page-count")).toContainText("/ 3");
  await page.click("#redo");
  await expect(page.locator("#page-count")).toContainText("/ 4");
  await page.click("#style-button");
  await page.fill("#font-size", "24");
  await page.selectOption("#page-format", "standard");
  await page.click("#style-dialog button[type=submit]");
  await expect(page.locator("#page-ratio")).toHaveText("4:3");
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(320);
});

test("standalone writer returns a revision as one undo step", async ({ page }, testInfo) => {
  await page.click("#editor-hint button");
  const child = page.waitForEvent("popup");
  await page.click("#expand");
  const writer = await child;
  await expect(writer.locator("#writer-return")).toBeVisible();
  await expect(writer.locator("#md-preview h1")).toHaveText("温度传感器校准");
  await writer.click("#fullscreen");
  await expect.poll(() => writer.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await writer.click("#focus-view");
  await expect(writer.locator("#preview-container")).toBeHidden();
  await writer.click("#focus-view");
  await writer.click("#fullscreen");
  await writer.locator(".cm-content").focus();
  await writer.keyboard.press("Control+End");
  await writer.keyboard.insertText("\n\n独立窗口修改");
  await expect(writer.locator("#md-preview")).toContainText("独立窗口修改");
  await writer.screenshot({ path: testInfo.outputPath("writer.png") });
  await writer.click("#writer-return");
  await expect(page.locator("#md-preview")).toContainText("独立窗口修改");
  await page.click("#undo");
  await expect(page.locator(".cm-content")).not.toContainText("独立窗口修改");
});

test("disconnected HTML presentation with SVG math, keyboard navigation and fullscreen", async ({page, context}, testInfo) => {
  await page.screenshot({ path: testInfo.outputPath("cover.png") });
  await page.click("#editor-hint button");
  await expect(page.locator("#md-preview .katex").first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("wide.png") });
  await page.click("#file-button");
  const download = page.waitForEvent("download");
  await page.click('[data-action="html"]');
  const file = await download;
  const dest = testInfo.outputPath("slides.html");
  await file.saveAs(dest);
  const viewer = await context.newPage();
  await context.setOffline(true);
  await viewer.goto(pathToFileURL(dest).href);
  await expect(viewer.locator("section:visible")).toHaveCount(1);
  await expect(viewer.locator("output")).toHaveText("1 / 3");
  const images = viewer.locator("section:visible img");
  expect(await images.count()).toBeGreaterThanOrEqual(3);
  expect(await images.evaluateAll(nodes => nodes.every(n => n.src.startsWith("data:image/svg+xml") && n.naturalWidth))).toBe(true);
  await viewer.screenshot({ path: testInfo.outputPath("presentation.png") });
  await viewer.keyboard.press("ArrowRight");
  await expect(viewer.locator("section:visible")).toContainText("三点校准记录");
  await viewer.keyboard.press("End");
  await expect(viewer.locator("output")).toHaveText("3 / 3");
  await viewer.click("#full");
  await expect.poll(() => viewer.evaluate(() => !!document.fullscreenElement)).toBe(true);
});

test("research snippets, import, table preview and math fallback", async ({ page }, testInfo) => {
  for (const snippet of ["heading", "table", "formula"]) {
    await page.click('[data-snippet="' + snippet + '"]');
    await expect(page.locator("#quick-start")).toBeHidden();
    await page.keyboard.press("Control+z");
    await expect(page.locator("#quick-start")).toBeVisible();
  }
  const source = "# Results 2026\n\n| α | β |\n| --- | --- |\n| 0.2 | 0.3 |\n\n- [x] **检查** ==标记==\n\n$$\\ce{H2O}$$";
  await page.locator("#import-file").setInputFiles({ name: "paper.md", mimeType: "text/markdown", buffer: Buffer.from(source) });
  await expect(page.locator("#md-preview td").last()).toHaveText("0.3");
  await expect(page.locator("#md-preview mark")).toHaveText("标记");
  await expect(page.locator("#md-preview .math-block")).toBeVisible();
  await page.click("#style-button");
  await page.screenshot({ path: testInfo.outputPath("settings.png"), animations: "disabled" });
});

test("LaTeX completion, keyboard fields and in-editor search", async ({ page }) => {
  await page.locator(".cm-content").focus();
  await page.keyboard.type("$\\fr");
  const option = page.locator(".cm-tooltip-autocomplete li").filter({ hasText: "\\frac" }).first();
  await expect(option).toBeVisible();
  await option.click();
  await page.keyboard.type("x");
  await page.keyboard.press("Tab");
  await page.keyboard.type("y");
  await page.keyboard.press("Tab");
  await page.keyboard.type("$");
  await expect(page.locator("#md-preview .katex .mfrac")).toBeVisible();
  await expect(page.locator(".cm-content")).toContainText("$\\frac{x}{y}$");
  await page.keyboard.press("Control+f");
  await expect(page.locator(".cm-search input[name=search]")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-search")).toHaveCount(0);
});

test("slide-size preview tracks navigation and the layout settings", async ({page}, testInfo) => {
  await page.click("#welcome [data-guide]");
  await expect(page.locator("#guide-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.click("#editor-hint [data-action=sample]");
  await page.click(".preview-bar [data-proof]");
  await expect(page.locator("#proof-content")).toContainText("温度传感器校准");
  await expect(page.locator("#proof-content img")).toHaveCount(5);
  await expect(page.locator("#proof-caption")).toContainText("16:9");
  await page.screenshot({ path: testInfo.outputPath("proof.png") });
  await page.click("#next");
  await expect(page.locator("#proof-content")).toContainText("三点校准记录");
  await page.click("#style-button");
  await page.selectOption("#page-format", "standard");
  await page.click("#style-dialog button[type=submit]");
  await expect(page.locator("#proof-caption")).toContainText("4:3");
  await page.setViewportSize({ width: 310, height: 510 });
  await page.click("#preview-view");
  const proof = page.locator("#proof-page");
  await expect(proof).toBeVisible();
  const rect = await proof.boundingBox();
  expect(rect.width/rect.height).toBeCloseTo(4/3, 2);
  await page.click(".source-bar [data-proof]");
  await expect(page.locator("#md-preview table")).toBeVisible();
});

test("task pane and dialog widths keep text and controls inside the window", async ({page}, testInfo) => {
  for (const width of [250, 295, 328, 510, 680, 900, 1024, 1440]) {
    await page.setViewportSize({width, height: width < 600 ? 502 : 800});
    for (const selector of ["#app", ".app-header", ".source-bar", ".actions", ".document-info"]) {
      const overflow = await page.locator(selector).evaluate(el => el.scrollWidth - el.clientWidth);
      expect(overflow, width + " / " + selector).toBeLessThanOrEqual(1);
    }
    if (width === 328) await page.screenshot({path:testInfo.outputPath("compact.png")});
  }
});

test("searchable outline reorders and duplicates with a single undo, then jumps to subheadings", async ({page}, info) => {
  const source = "---\ntitle: Paper\n---\n# First\n## Intro\n\n---\n# Second\n\nPlot\n\n---\n# Last";
  await page.locator("#import-file").setInputFiles({name:"lab.md",mimeType:"text/markdown",buffer:Buffer.from(source)});
  await page.click("#outline");
  await expect(page.locator("#outline-dialog li")).toHaveCount(3);
  await page.locator("#outline-dialog input").fill("plot");
  await page.keyboard.press("Enter");
  await expect(page.locator("#page-title")).toHaveText("Second");
  await page.keyboard.press("Control+Shift+o");
  await page.screenshot({path:info.outputPath("outline.png"), animations:"disabled"});
  await page.getByRole("button",{name:"上移第 2 页"}).click();
  await expect(page.locator("#page-title")).toHaveText("Second");
  await expect(page.locator("#page-count")).toHaveText("1 / 3");
  await page.click("#undo");
  await expect(page.locator("#page-title")).toHaveText("Second");
  await expect(page.locator("#page-count")).toHaveText("2 / 3");
  await page.click("#outline");
  await page.getByRole("button",{name:"复制第 2 页"}).click();
  await expect(page.locator("#page-count")).toHaveText("3 / 4");
  await page.click("#undo");
  await page.click("#outline");
  await page.locator(".outline-sub").click();
  await expect(page.locator("#page-count")).toHaveText("1 / 3");
});

test("quick theme, proof zoom, cross-page chart and independent manuscript font size", async ({page}, info) => {
  await page.click("#editor-hint button");
  const editor = page.locator(".cm-live .cm-scroller");
  await expect(editor).toHaveCSS("font-size","14px");
  await page.click(".preview-bar [data-proof]");
  await page.click('#proof-index [data-page="03"]');
  await expect(page.locator("#proof-content")).toContainText("表 1");
  await expect(page.locator("#proof-content")).toContainText("图 1");
  await expect(page.locator("#proof-content img")).toHaveCount(1);
  await expect.poll(() => page.locator("#proof-content img").evaluate(n=>n.naturalWidth)).toBeGreaterThan(0);
  await page.screenshot({path:info.outputPath("academic.png"), animations:"disabled"});
  await page.click('#proof-controls [data-theme="industry"]');
  await expect(page.locator("#proof-content > div").first()).toHaveCSS("background-color","rgb(247, 250, 253)");
  await page.click("#proof-expand");
  await expect(page.locator("#zoom-dialog img")).toBeVisible();
  await page.screenshot({path:info.outputPath("industrial.png"), animations:"disabled"});
  await page.keyboard.press("Escape");
  await page.click("#style-button");
  await expect(page.locator('[name=theme][value=industry]')).toBeChecked();
  await page.fill("#editor-size","12");
  await expect(page.locator("#font-size")).toHaveValue("18");
  await page.click("#style-dialog button[type=submit]");
  await expect(editor).toHaveCSS("font-size","12px");
  await page.click('#proof-index [data-page="02"]');
  await expect(page.locator("#proof-content")).toContainText("三点校准记录");
  await page.click('#proof-controls [data-theme="minimal"]');
  await expect(page.locator("#proof-content > div").first()).toHaveCSS("background-color","rgb(255, 255, 255)");
  await page.setViewportSize({width:280,height:500});
  await page.click("#preview-view");
  await expect(page.locator("#proof-index")).toBeVisible();
  expect(await page.locator("#preview-container").evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
});
