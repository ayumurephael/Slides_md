const { test, expect } = require("@playwright/test");
const esbuild = require("esbuild");

let service, origin;
test.beforeAll(async () => {
  service = await esbuild.context({});
  const server = await service.serve({ host: "127.0.0.1", port: 0, servedir: process.env.SLIDES_TEST_DIST || "dist" });
  origin = "http://127.0.0.1:" + server.port;
});
test.afterAll(async () => { await service?.dispose(); });
test.beforeEach(async ({ page }) => {
  await page.route("https://**", route => route.abort());
  await page.goto(origin + "/taskpane.html");
  await expect(page.locator(".cm-content")).toBeVisible();
});
async function manuscript(page, source) {
  await page.locator("#import-file").setInputFiles({ name: "draft.md", buffer: Buffer.from(source), mimeType: "text/markdown" });
  await expect(page.locator("#app:not([inert]) .cm-content")).toBeVisible();
  await expect(page.locator("#quick-start")).toBeHidden();
}

test("in-place cells preserve formulas, selection, source, navigation and undo", async ({ page }, info) => {
  const source = "# 比较\n\n| 测点 | 参数 | 数值 |\n|---|:---:|---:|\n| A | $x$ | 27 |\n| B | $y$ | 39 |\n\n记录";
  await manuscript(page, source);
  await page.locator(".cm-table-preview td").last().click();
  const active = page.locator(".cm-grid-active");
  await expect(active).toHaveText("39");
  await expect(page.locator(".cm-grid-row .katex")).toHaveCount(2);
  await page.keyboard.insertText("42");
  await expect(active).toHaveText("42");
  await expect(page.locator("#md-preview td").last()).toHaveText("42");
  const all = page.locator(".cm-grid-cell");
  await expect(all).toHaveCount(9);
  const x = await all.evaluateAll(cells => cells.map(c => c.getBoundingClientRect().x));
  expect(x.slice(0, 3)).toEqual(x.slice(3, 6));
  expect(x.slice(0, 3)).toEqual(x.slice(6, 9));
  await page.screenshot({ path: info.outputPath("grid.png") });
  await all.nth(4).click();
  await expect(active).toHaveText("$x$");
  await page.keyboard.press("Tab");
  await expect(active).toHaveText("27");
  await page.click("#edit-view");
  await expect(page.locator(".cm-content")).toContainText("| B | $y$ | 42 |");
  await page.keyboard.press("Control+z");
  await expect(page.locator(".cm-content")).toContainText("| B | $y$ | 39 |");
});

test("captions and cross-page references return to source, follow definitions and survive a page copy", async ({ page }) => {
  const text = "# 实验\n\n: 记录 {#tbl:s}\n\n---\n\n# 结论\n\n见 @tbl:s 和 \\eqref{rate}。\n\n$$x\\label{rate}$$";
  await manuscript(page, text);
  await expect(page.locator(".cm-caption")).toContainText("表 1");
  const ref = page.locator(".cm-reference").first();
  await expect(ref).toHaveText("表 1");
  await expect(page.locator(".cm-reference").last()).toHaveText("(1)");
  await ref.click();
  await expect(page.locator(".cm-content")).toContainText("@tbl:s");
  await page.keyboard.press("Control+End");
  await ref.click({ modifiers: ["Control"] });
  await expect(page.locator("#page-count")).toHaveText("1 / 2");
  await expect(page.locator(".cm-content")).toContainText("{#tbl:s}");
  await page.click("#outline");
  await page.getByRole("button", { name: "复制第 1 页" }).click();
  await expect(page.locator(".cm-caption")).toHaveCount(2);
  await expect(page.locator(".cm-caption").last()).toContainText("表 2");
  await expect(ref).toHaveText("表 1");
  await page.click("#edit-view");
  await expect(page.locator(".cm-content")).toContainText("{#tbl:s-copy}");
});

test("keyboard, toolbar and insert menu all protect page boundaries without dirtying the draft", async ({ page }) => {
  await manuscript(page, "A\n---\nB");
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b");
  await expect(page.locator(".cm-format-notice")).toContainText("分页");
  await page.click("#insert-button");
  await expect(page.locator("#insert-dialog")).not.toBeVisible();
  await expect(page.locator("#dirty")).toBeHidden();
  await expect(page.locator("#page-count")).toContainText("/ 2");
  await page.keyboard.press("Control+Home");
  await expect(page.locator(".cm-format-notice")).not.toBeVisible();
});

test("editing a compact empty cell never merges neighbouring measurements", async ({ page }) => {
  await manuscript(page, "# 实验\n\n|A|B|C|\n|---|---|---|\n|1||3|\n|4|5|6|\n\n结论");
  await page.locator(".cm-table-preview td").nth(1).click();
  await expect(page.locator(".cm-grid-active.cm-grid-empty")).toBeVisible();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Delete");
  await expect(page.locator("#dirty")).toBeHidden();
  await page.keyboard.insertText("2");
  await expect(page.locator(".cm-grid-active")).toHaveText("2");
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-grid-active")).toHaveText("5");
  await page.click("#edit-view");
  await expect(page.locator(".cm-content")).toContainText("|1|2|3|");
});

test("editing one formula keeps other formatted fragments on the same line rendered", async ({ page }) => {
  await manuscript(page, "# 实验\n\n结果 $x$ 与 $y$，正文 **结论**。");
  const formulas = page.locator(".cm-content .cm-equation");
  await expect(formulas).toHaveCount(2);
  await formulas.first().click();
  await expect(formulas).toHaveCount(1);
  await expect(page.locator(".cm-content")).toContainText("$x$");
  await expect(page.locator(".cm-content")).not.toContainText("**结论**");
  await page.keyboard.press("Control+End");
  await expect(formulas).toHaveCount(2);
});
