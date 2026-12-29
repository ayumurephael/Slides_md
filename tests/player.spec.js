const { test, expect } = require("@playwright/test");
const { writeFile } = require("node:fs/promises");
const { pathToFileURL } = require("node:url");
const esbuild = require("esbuild");

// Exercise the exported document independently of the editor and its build output.
let service, origin;
test.beforeAll(async () => {
  service = await esbuild.context({
    stdin: {
      contents: 'export { buildHTML } from "./src/core/export/html-export"; export { DEFAULT_RENDER_OPTIONS } from "./src/types/ir"',
      resolveDir: process.cwd(),
    },
    write: false, bundle: true, splitting: true, format: "esm", outdir: "coverage/player-memory",
  });
  const { port } = await service.serve({ host: "127.0.0.1", port: 0 });
  origin = "http://127.0.0.1:" + port;
});
test.afterAll(async () => { await service?.dispose(); });

const title = '实验 <图> & "记录"';
const source = [
  "# " + title, "", "测量 $x$，见 @fig:rates，参考 [@example]。",
  "---", "# 结果", "", "```chart", "line", "| 时间 | 速率 |", "|---|---|", "| 0 | 1 |", "| 1 | 3 |",
  "```", ": 速率 {#fig:rates}",
  "---", "# 参考资料", "", "[@example]: 研究组，2026。", "",
  "<script>window.manuscriptTag = true</script>",
].join("\n");

async function viewer(page, testInfo) {
  await page.goto(origin + "/");
  const result = await page.evaluate(async md => {
    const { buildHTML, DEFAULT_RENDER_OPTIONS } = await import("/stdin.js");
    return buildHTML(md, { ...DEFAULT_RENDER_OPTIONS, theme: "journal" });
  }, source);
  expect(result.warnings).toEqual([]);
  const file = testInfo.outputPath("player.html");
  await writeFile(file, result.document);
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(file).href);
  await expect(page.locator("output")).toHaveText("1 / 3");
}

test("offline player uses escaped titles, a keyboard outline, page jump and fullscreen", async ({ page }, testInfo) => {
  await viewer(page, testInfo);
  const slide = page.locator("section:visible");
  await expect(slide).toHaveCount(1);
  await expect(slide).toContainText("图 1");
  await expect(page.locator("#title")).toHaveText(title);
  await expect(page).toHaveTitle(title);
  await expect(page.locator("#prev")).toBeDisabled();
  await expect(page.locator("script")).toHaveCount(1);
  expect(await page.evaluate(() => window.manuscriptTag)).toBeUndefined();
  expect(await page.locator("script").evaluate(el => el.nonce.length)).toBeGreaterThan(16);
  await page.screenshot({ path: testInfo.outputPath("stage.png") });

  await page.keyboard.press("o");
  const buttons = page.locator("#outline-pages button");
  await expect(buttons.first()).toBeFocused();
  await expect(buttons.first()).toContainText(title);
  await page.keyboard.press("ArrowDown");
  await expect(buttons.nth(1)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#outline")).toBeHidden();
  await expect(page.locator("output")).toHaveText("1 / 3");
  await page.click("#contents");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(page.locator("#next")).toBeDisabled();
  await expect(slide).toContainText("研究组，2026。");
  await expect(slide).toContainText("<script>");
  await page.keyboard.press("g");
  await page.fill("#page-number", "2");
  await page.keyboard.press("Enter");
  await expect(page.locator("output")).toHaveText("2 / 3");
  await expect(page.locator("#progress")).toHaveJSProperty("value", 2);
  await expect(page.locator("#title")).toHaveText("结果");
  await expect(slide.locator("img")).toBeVisible();
  await page.click("#full");
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await page.keyboard.press("f");
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
});

test("click, swipe and print expose each slide exactly once on narrow displays", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await viewer(page, testInfo);
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(320);
  await page.mouse.click(248, 250);
  await expect(page.locator("output")).toHaveText("2 / 3");
  await page.mouse.click(60, 250);
  await expect(page.locator("output")).toHaveText("1 / 3");
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 260, y: 250 }] });
  await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 55, y: 250 }] });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.locator("output")).toHaveText("2 / 3");
  await page.click("#jump");
  await page.fill("#page-number", "3");
  await page.keyboard.press("Escape");
  await expect(page.locator("output")).toHaveText("2 / 3");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("nav")).toBeHidden();
  await expect(page.locator("section:visible")).toHaveCount(3);
  await expect(page.locator("section").first()).toHaveCSS("transform", "none");
});
