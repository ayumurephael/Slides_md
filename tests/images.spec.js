const { test, expect } = require("@playwright/test");
const fs = require("node:fs/promises");
const esbuild = require("esbuild");

let server, origin;
test.beforeAll(async () => {
  server = await esbuild.context({});
  const { port } = await server.serve({
    host: "127.0.0.1", port: 0, servedir: process.env.SLIDES_TEST_DIST || "dist",
  });
  origin = "http://127.0.0.1:" + port;
});
test.afterAll(async () => { await server?.dispose(); });

async function load(page, source) {
  await page.route("https://**", route => route.abort());
  await page.goto(origin + "/taskpane.html");
  await page.locator("#import-file").setInputFiles({ name: "images.md", mimeType: "text/markdown", buffer: Buffer.from(source) });
  await expect(page.locator(".cm-image-preview").first()).toBeVisible();
}

async function save(page) {
  await page.click("#file-button");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click('[data-action="export"]')]);
  return fs.readFile(await download.path(), "utf8");
}

test("plain and regex replace-all preserve every hidden PNG byte, including after a mode switch", async ({ page }) => {
  const png = (await fs.readFile("docs/screenshots/compact.png")).toString("base64");
  const image = "![图](data:image/png;base64," + png + ")";
  await load(page, "See A\n\n" + image);
  const editor = page.locator(".cm-content");
  for (const regex of [false, true]) {
    await editor.focus();
    await page.keyboard.press("Control+f");
    const panel = page.locator(".cm-search");
    await panel.locator("input[name=search]").fill(regex ? "(A)" : "A");
    await panel.locator("input[name=replace]").fill("Z");
    await panel.locator("input[name=case]").check();
    if (regex) await panel.locator("input[name=re]").check();
    await expect(page.locator(".cm-search-summary")).toContainText("已排除 1 处图片数据 · 1 处匹配");
    await panel.locator("button[name=replaceAll]").click();
    await expect(editor).toContainText("See Z");
    await page.keyboard.press("Escape");
    expect(await save(page)).toBe("See Z\n\n" + image);
    await page.click("#undo");
    expect(await save(page)).toBe("See A\n\n" + image);
    await page.click("#edit-view");
  }
});

test("in-place image editing preserves original bytes, scales both previews, replaces and undoes", async ({ page }) => {
  const src = "data:image/png;base64," + (await fs.readFile("docs/screenshots/compact.png")).toString("base64");
  const source = "# A\n\n![样图](" + src + ' "实验记录")\n\n: 说明 {#fig:data}';
  await load(page, source);
  const thumbnail = page.locator(".cm-image-preview");
  const dialog = page.locator("#image-editor");
  await expect(thumbnail.locator("img")).toBeVisible();
  await thumbnail.click();
  await expect(dialog).toBeVisible();
  await dialog.locator("[name=alt]").fill("样品");
  await dialog.locator("[name=width]").fill("100");
  await dialog.locator("[type=submit]").click();
  await expect(thumbnail.locator("img")).toHaveAttribute("alt", "样品");
  await expect(thumbnail.locator("img")).toHaveAttribute("width", "100");
  await expect(page.locator("#md-preview img")).toHaveAttribute("width", "100");
  const revised = source.replace("样图", "样品").replace("实验记录", "实验记录 [width=100]");
  expect(await save(page)).toBe(revised);
  await page.click(".preview-bar [data-proof]");
  await expect(page.locator("#proof-content img").first()).toHaveCSS("width", "75px");

  await page.setViewportSize({ width: 280, height: 500 });
  await thumbnail.focus();
  await thumbnail.press("Enter");
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(d => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(1);
  const replacement = await fs.readFile("docs/screenshots/editor.png");
  await dialog.locator("input[type=file]").setInputFiles({ name: "b.png", mimeType: "image/png", buffer: replacement });
  await expect(dialog.locator("output")).toContainText("1160");
  await dialog.locator("[type=submit]").click();
  expect(await save(page)).toBe(revised.replace(src, "data:image/png;base64," + replacement.toString("base64")));
  await page.click("#undo");
  expect(await save(page)).toBe(revised);
  await page.click("#edit-view");
  await expect(thumbnail).toHaveCount(0);
  await page.click(".cm-image-data");
  await dialog.locator("[data-delete]").click();
  await expect(page.locator(".cm-image-data")).toHaveCount(0);
  await page.click("#undo");
  expect(await save(page)).toBe(revised);
  await page.click("#undo");
  expect(await save(page)).toBe(source);
});
