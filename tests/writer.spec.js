const { test, expect } = require("@playwright/test");
const { pathToFileURL } = require("node:url");
const { existsSync } = require("node:fs");
const { resolve } = require("node:path");

const file = resolve("release", "Slides-MD-Writer.html");

test("portable writer opens offline, previews math, saves Markdown and exports a runnable deck", async ({page, context}, testInfo) => {
  expect(existsSync(file), "Run npm run build:writer before the browser suite.").toBe(true);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await context.setOffline(true);
  await page.goto(pathToFileURL(file).href);
  await expect(page.locator("#connection")).toHaveText("本地写作");
  await expect(page.locator("[data-office]:visible")).toHaveCount(0);
  await page.screenshot({path: testInfo.outputPath("portable.png")});
  await page.click("#editor-hint button");
  await expect(page.locator("#md-preview .katex").first()).toBeVisible();
  await page.click(".preview-bar [data-proof]");
  await expect(page.locator("#proof-content img")).toHaveCount(5);
  await page.screenshot({path: testInfo.outputPath("portable-writing.png")});
  const download = async (id, name) => {
    const event = page.waitForEvent("download");
    await page.click(id);
    await (await event).saveAs(testInfo.outputPath(name));
  };
  await download("#save-md", "sample.md");
  await download("#save-slides", "sample.html");
  const presentation = await context.newPage();
  await presentation.goto(pathToFileURL(testInfo.outputPath("sample.html")).href);
  await expect(presentation.locator("output")).toHaveText("1 / 3");
  expect(errors).toEqual([]);
});
