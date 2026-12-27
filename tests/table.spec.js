const { test, expect } = require("@playwright/test");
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

test.beforeEach(async ({ page, context }) => {
  await context.route("https://**", route => route.abort());
  await page.goto(origin + "/taskpane.html");
  await page.locator(".cm-content").focus();
});

const selection = page => page.evaluate(() => document.getSelection().toString());
const action = (page, name) => page.locator('[data-table="' + name + '"]');

async function paste(page, text) {
  return page.locator(".cm-content").evaluate((node, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

test("Tab moves between cells, appends a row, and toolbar changes are undoable", async ({ page }, info) => {
  await page.click('[data-snippet="table"]');
  const editor = page.locator(".cm-content");
  await expect(page.locator(".cm-table-tools")).toBeVisible();
  expect(await selection(page)).toBe("温度");
  await page.keyboard.press("Shift+Tab");
  expect(await selection(page)).toBe("单位");
  for (const expected of ["温度", "25", "°C"]) {
    await page.keyboard.press("Tab");
    expect(await selection(page)).toBe(expected);
  }
  await page.keyboard.press("Tab");
  await expect(editor.locator(".cm-line")).toHaveCount(5);
  await page.keyboard.press("Control+z");
  await expect(editor.locator(".cm-line")).toHaveCount(4);
  await page.keyboard.press("Control+y");
  await expect(editor.locator(".cm-line")).toHaveCount(5);
  await expect(action(page, "column-before")).toBeVisible();
  await action(page, "column-before").click();
  await action(page, "center").click();
  await expect(editor).toContainText(":---:");
  await expect(action(page, "center")).toHaveAttribute("aria-pressed", "true");
  await action(page, "column-delete").click();
  await expect(editor).not.toContainText(":---:");
  await action(page, "row-delete").click();
  await expect(editor.locator(".cm-line")).toHaveCount(4);
  await page.screenshot({ path: info.outputPath("table-tools.png") });
  await page.setViewportSize({ width: 250, height: 535 });
  expect(await page.locator(".cm-table-tools").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("table-small.png") });
});

test("chart actions validate the data and preserve the original table for undo", async ({ page }) => {
  await paste(page, "月\t温度\n1\t12\n2\t15");
  for (const kind of ["bar", "line"]) {
    await action(page, kind).click();
    await expect(page.locator(".cm-content")).toContainText("\x60\x60\x60chart");
    await expect(page.locator(".cm-content")).toContainText(kind);
    await page.keyboard.press("Control+z");
    await expect(page.locator(".cm-content")).not.toContainText("\x60\x60\x60chart");
  }
  await page.keyboard.insertText("kg");
  await action(page, "bar").click();
  await expect(page.locator(".cm-table-tools [role=status]")).toContainText("数值");
});

test("inactive charts render as local SVG, follow theme changes and reopen without losing data", async ({ page }, info) => {
  const chart = "~~~chart\nline\n| 测点 | 温度 |\n| --- | ---: |\n| A | 20.2 |\n| B | 24.9 |\n~~~";
  const invalid = "~~~chart\nbar\n| 横轴 | 数据 |\n| --- | --- |\n| A | NaN |\n~~~";
  const text = "实验记录\n\n" + chart + "\n\n" + invalid + "\n\n结论";
  await page.locator("#import-file").setInputFiles({ name: "chart.md", mimeType: "text/markdown", buffer: Buffer.from(text) });
  const editor = page.locator(".cm-content");
  const plot = editor.locator(".cm-chart-preview img[data-chart]");
  await expect(plot).toBeVisible();
  await expect.poll(() => plot.evaluate(el => el.naturalWidth)).toBeGreaterThan(0);
  await expect(plot).toHaveAttribute("src", /^data:image\/svg\+xml/);
  await expect(editor).toContainText("NaN");
  const original = await plot.getAttribute("src");
  await page.click("#style-button");
  await page.locator("#themes label").nth(1).click();
  await page.click("#style-dialog button[type=submit]");
  await expect(plot).not.toHaveAttribute("src", original);
  await page.screenshot({ path: info.outputPath("live-chart.png"), animations: "disabled" });
  await plot.click();
  await expect(plot).toHaveCount(0);
  await expect(editor).toContainText("| B | 24.9 |");
  await page.keyboard.press("Control+Home");
  await expect(plot).toBeVisible();
  await page.click("#edit-view");
  await expect(plot).toHaveCount(0);
  await expect(editor).toContainText("| A | 20.2 |");
  await page.click("#live-view");
  await expect(plot).toBeVisible();
  await expect(page.locator("#dirty")).toBeHidden();
});

test("Excel paste respects quotes, escapes pipes, expands cells, and keeps page text intact", async ({ page }) => {
  await paste(page, 'A\tB\r\n"line 1\nline 2"\ta|b\r\n');
  const editor = page.locator(".cm-content");
  await expect(editor).toContainText("| A | B |");
  await expect(editor).toContainText("line 1<br>line 2");
  await expect(editor).toContainText("a\\|b");
  await paste(page, "3\t4\n5\t6");
  await expect(editor).toContainText("|  | 5 | 6 |");
  await page.keyboard.press("Control+z");
  await expect(editor).not.toContainText("|  | 5 | 6 |");
  await page.keyboard.press("Control+z");
  await expect(page.locator("#quick-start")).toBeVisible();
  await paste(page, "普通文本");
  await expect(editor).toContainText("普通文本");
  await expect(page.locator(".cm-table-tools")).toHaveCount(0);
});

test("clicking a rendered table selects the exact cell even with formulas and code", async ({ page }) => {
  const text = "# 实验\n\n| $x|y$ | \u0060a|b\u0060 |\n| --- | --- |\n| u\\|v | 0.32 |\n\n正文";
  await page.locator("#import-file").setInputFiles({ name: "table.md", mimeType: "text/markdown", buffer: Buffer.from(text) });
  await page.locator(".cm-table-preview td").last().click();
  expect(await selection(page)).toBe("0.32");
  await page.keyboard.press("Shift+Tab");
  expect(await selection(page)).toBe("u\\|v");
  await page.keyboard.press("Shift+Tab");
  expect(await selection(page)).toBe("\u0060a|b\u0060");
  await page.click("#edit-view");
  await page.keyboard.press("Shift+Tab");
  expect(await selection(page)).toBe("$x|y$");
  await page.keyboard.press("Control+End");
  await expect(page.locator(".cm-table-tools")).toHaveCount(0);
});

test("insertion dialog and shortcuts retain the selection and reject unsafe link protocols", async ({ page }, info) => {
  const editor = page.locator(".cm-content");
  await page.keyboard.insertText("研究数据");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b");
  await expect(editor).toContainText("**研究数据**");
  await page.keyboard.press("Control+b");
  await expect(editor).toHaveText("研究数据");
  await page.click("#insert-button");
  await page.screenshot({ path: info.outputPath("insert-menu.png"), animations: "disabled" });
  await page.click('[data-insert="italic"]');
  await expect(editor).toHaveText("*研究数据*");
  // The insert dialog restores focus in its asynchronous close handler.
  await expect(editor).toBeFocused();
  await page.keyboard.press("Control+i");
  await expect(editor).toHaveText("研究数据");
  await page.keyboard.press("Control+k");
  await expect(page.locator("#insert-link-label")).toHaveValue("研究数据");
  await page.fill("#insert-link-url", "javascript:alert(1)");
  await page.click("#insert-dialog [type=submit]");
  await expect(page.locator("#insert-dialog")).toBeVisible();
  await page.fill("#insert-link-url", "https://example.org");
  await page.click("#insert-dialog [type=submit]");
  await expect(editor).toHaveText("[研究数据](https://example.org/)");
  await expect(editor).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(editor).toHaveText("研究数据");
});

test("file picker, clipboard image, drag-and-drop all embed real local bytes with one-step undo", async ({ page }, info) => {
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 460;
    canvas.height = 220;
    const c = canvas.getContext("2d");
    c.fillStyle = "#315249";
    c.fillRect(0, 0, 460, 220);
    c.fillStyle = "white";
    c.font = "28px serif";
    c.fillText("Surface measurements", 25, 65);
    return canvas.toDataURL().split(",")[1];
  });
  for (const mode of ["file", "paste", "drop"]) {
    if (mode === "file") {
      await page.click("#insert-button");
      await page.click('[data-insert="image"]');
      await page.locator("#insert-image-file").setInputFiles({ name: "data.png", mimeType: "image/png", buffer: Buffer.from(bytes, "base64") });
    } else {
      await page.locator(".cm-content").focus();
      await page.locator(".cm-content").evaluate((node, { bytes, mode }) => {
        const data = new DataTransfer();
        const binary = Uint8Array.from(atob(bytes), c => c.charCodeAt(0));
        data.items.add(new File([binary], "image.png", { type: "image/png" }));
        const event = mode === "paste"
          ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })
          : new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
        node.dispatchEvent(event);
      }, { bytes, mode });
    }
    await expect(page.locator(".cm-image-data")).toContainText("PNG");
    await expect(page.locator("#md-preview img")).toHaveAttribute("src", "data:image/png;base64," + bytes);
    await page.click("#edit-view");
    await expect(page.locator(".cm-image-data")).toBeVisible();
    await expect(page.locator(".cm-content")).not.toContainText("base64,");
    if (mode === "file") {
      await page.screenshot({ path: info.outputPath("local-image.png") });
      await page.click("#file-button");
      const [download] = await Promise.all([page.waitForEvent("download"), page.click('[data-action="export"]')]);
      const source = await require("node:fs/promises").readFile(await download.path(), "utf8");
      expect(source).toContain("![data](data:image/png;base64," + bytes + ")");
    }
    await page.locator(".cm-content").focus();
    await page.keyboard.press("Control+z");
    await expect(page.locator("#quick-start")).toBeVisible();
    await page.click("#live-view");
  }
});

test("280 × 500 pane keeps insertion, table operations and a large pasted image usable", async ({ page }, info) => {
  await page.setViewportSize({ width: 280, height: 500 });
  await page.click("#insert-button");
  const menu = page.locator("#insert-dialog");
  await expect(menu).toBeVisible();
  expect(await menu.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("compact-insert.png"), animations: "disabled" });
  await page.click('[data-insert="table"]');
  await action(page, "right").click();
  await expect(page.locator(".cm-content")).toContainText("---:");
  await action(page, "column-after").click();
  await action(page, "row-after").click();
  const panel = page.locator(".cm-table-tools");
  expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("compact-table.png") });
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await expect(page.locator("#quick-start")).toBeVisible();
  const bytes = await page.locator(".cm-content").evaluate(async node => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 2048;
    const context = canvas.getContext("2d");
    const pixels = context.createImageData(canvas.width, canvas.height);
    for (let i = 0; i < pixels.data.length; i += 65536) {
      crypto.getRandomValues(pixels.data.subarray(i, i + 65536));
    }
    context.putImageData(pixels, 0, 0);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    const data = new DataTransfer();
    data.items.add(new File([blob], "large.png", { type: "image/png" }));
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    return blob.size;
  });
  expect(bytes).toBeGreaterThan(1024 * 1024);
  await expect(page.locator(".cm-image-data")).toContainText("PNG");
  await page.click("#edit-view");
  await page.keyboard.insertText("文末仍可编辑");
  await expect(page.locator(".cm-content")).toContainText("文末仍可编辑");
  expect(await page.locator(".cm-content").evaluate(el => el.innerText.length)).toBeLessThan(100);
  await page.screenshot({ path: info.outputPath("compact-image.png") });
  await page.click("#preview-view");
  const image = page.locator("#md-preview img");
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(el => el.naturalHeight)).toBe(2048);
  expect((await image.boundingBox()).width).toBeLessThan(280);
  await page.click("#edit-view");
  await page.keyboard.press("Control+z");
  await expect(page.locator(".cm-image-data")).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(page.locator("#quick-start")).toBeVisible();
});
