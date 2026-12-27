const { test, expect } = require("@playwright/test");
const esbuild = require("esbuild");

let service, origin;
test.beforeAll(async () => {
  service = await esbuild.context({});
  const server = await service.serve({ host: "127.0.0.1", port: 0, servedir: "dist" });
  origin = "http://127.0.0.1:" + server.port;
});
test.afterAll(async () => { await service?.dispose(); });

// Only replace the two Office globals. The application still runs its actual
// editor, layout, media conversion, Office adapter and document settings code.
function installOffice() {
  if (location.pathname !== "/taskpane.html") return;
  const load = () => {};
  const ok = done => queueMicrotask(() => done({ status: "ok" }));
  const saved = JSON.parse(sessionStorage.getItem("mock-presentation") || "null");
  const cache = new Map(saved?.settings);
  let serial = saved?.serial ?? 0;
  let selected = ["manual"];
  let selectedShapes = ["logo"];
  const master = { id: "master", load, layouts: { load, items: [{ id: "blank", name: "空白" }] } };

  function slide(id, records = []) {
    const items = [];
    function add(record) {
      const shape = {
        id: record.id ?? String(++serial), name: "", ...record, load,
        lineFormat: {}, fill: { setSolidColor: load },
        setZOrder(position) {
          if (position !== "SendToBack") throw new Error("Unexpected z-order change");
          items.splice(items.indexOf(shape), 1);
          items.unshift(shape);
          shape.sentBack = true;
        },
        delete() { items.splice(items.indexOf(shape), 1); },
      };
      if (shape.type !== "Graphic" && shape.type !== "Image") {
        shape.textFrame = { textRange: {
          text: record.text, load, paragraphFormat: {},
          getSubstring: () => ({ font: {}, setHyperlink: load }),
        } };
      }
      items.push(shape);
      return shape;
    }
    for (const record of records) add(record);
    return {
      id, slideMaster: master, add,
      setSelectedShapes(ids) { selectedShapes = ids; },
      shapes: {
        items, load,
        getItem: id => items.find(s => s.id === id),
        addTextBox: (text, box) => add({ type: "TextBox", text, ...box }),
        addGeometricShape: (_type, box) => add({ type: "GeometricShape", text: "", ...box }),
      },
    };
  }

  const slides = saved ? saved.slides.map(s => slide(s.id, s.shapes)) : [
    slide("manual", [{ id: "logo", name: "原始标志", type: "Image", left: 5, top: 6, width: 50, height: 50 }]),
  ];
  const getItem = id => {
    const target = slides.find(s => s.id === id);
    if (!target) throw new Error("Unknown slide ID " + id);
    return target;
  };
  const presentation = {
    pageSetup: { load, slideWidth: 960, slideHeight: 540 },
    slides: {
      items: slides, getItem, load,
      add({ slideMasterId, layoutId }) {
        if (slideMasterId !== master.id || layoutId !== "blank") throw new Error("Unknown layout");
        slides.push(slide("page-" + ++serial));
      },
    },
    getSelectedSlides: () => ({ load, items: selected.map(getItem) }),
    setSelectedSlides(ids) { selected = ids; },
    getSelectedShapes: () => ({ load, items: selectedShapes }),
  };
  window.officeSnapshot = () => ({
    serial, selected, settings: [...cache],
    slides: slides.map(s => ({
      id: s.id,
      shapes: s.shapes.items.map(({ id, name, type, left, top, width, height, text, sentBack }) =>
        ({ id, name, type, left, top, width, height, text, sentBack })),
    })),
  });
  window.PowerPoint = { run: fn => fn({ presentation, sync: async () => {} }) };
  window.Office = {
    onReady: async () => ({ host: "PowerPoint" }), HostType: { PowerPoint: "PowerPoint" },
    EventType: { DocumentSelectionChanged: "selection" }, actions: { associate: load },
    AsyncResultStatus: { Succeeded: "ok" }, CoercionType: { XmlSvg: "svg", Image: "png" },
    context: {
      requirements: { isSetSupported: name => ["PowerPointApi", "ImageCoercion"].includes(name) },
      document: {
        addHandlerAsync: load,
        settings: {
          get: key => cache.get(key), set: (key, value) => cache.set(key, value),
          remove: key => cache.delete(key),
          refreshAsync(done) {
            const latest = JSON.parse(sessionStorage.getItem("mock-presentation") || "null");
            cache.clear();
            for (const [key, value] of latest?.settings ?? []) cache.set(key, value);
            ok(done);
          },
          saveAsync(done) {
            // A fresh task pane can only recover data acknowledged by saveAsync.
            sessionStorage.setItem("mock-presentation", JSON.stringify(window.officeSnapshot()));
            ok(done);
          },
        },
        setSelectedDataAsync(data, options, done) {
          if (selectedShapes.length || selected.length !== 1) throw new Error("Unsafe image selection");
          const { coercionType, imageLeft, imageTop, imageWidth, imageHeight } = options;
          const svg = coercionType === "svg";
          if (svg ? !data.includes("<svg") : !data.startsWith("iVBOR")) throw new Error("Invalid media");
          const image = getItem(selected[0]).add({
            type: svg ? "Graphic" : "Image", left: imageLeft, top: imageTop,
            width: imageWidth, height: imageHeight,
          });
          selectedShapes = [image.id];
          ok(done);
        },
      },
    },
  };
}

async function loadPane(page, office = true) {
  await page.route("https://appsforoffice.microsoft.com/**", route => route.abort());
  if (office) await page.addInitScript(installOffice);
  await page.goto(origin + "/taskpane.html");
  await expect(page.locator(".cm-content")).toBeVisible();
  if (office) await expect(page.locator("#connection")).toHaveText("PowerPoint");
}

async function file(page, action) {
  await page.click("#file-button");
  await page.click('#file-dialog [data-action="' + action + '"]');
  if (action === "backups") await expect(page.locator("#backup-message")).not.toBeEmpty();
}

async function edit(page, text) {
  // Closing a modal dispatches "close" asynchronously. Wait for the pane to
  // unlock CodeMirror before sending real keyboard input to the focused page.
  const editor = page.locator('#app:not([inert]) .cm-content[contenteditable="true"]');
  await expect(editor).toBeVisible();
  await editor.focus();
  await expect(editor).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(text);
}

test("Office sample deck cancels cleanly, survives a pane reload and resyncs without duplicates", async ({ page }) => {
  await loadPane(page);
  const snapshot = () => page.evaluate(() => window.officeSnapshot());
  const details = page.locator("#prompt-details");
  const status = page.locator("#status-bar");
  const sync = page.locator("#sync");
  const accept = page.locator("#prompt-accept");
  await expect(page.locator("#connection")).toHaveText("PowerPoint");
  const original = await snapshot();
  await page.click("#editor-hint button");
  await expect(page.locator("#page-count")).toHaveText("1 / 3");
  await sync.click();
  await expect(page.locator("#prompt-title")).toHaveText("确认同步整稿");
  await expect(details).toContainText("温度传感器校准 → PPT 第 1 页");
  await expect(details).toContainText("保留 1 个原有对象");
  expect((await details.innerText()).match(/新幻灯片（新建）/g)).toHaveLength(2);
  await page.click('#prompt-dialog button[value="cancel"]');
  await expect(status).toHaveText("已取消写入");
  expect(await snapshot()).toEqual(original);
  expect(await page.evaluate(() => sessionStorage.getItem("mock-presentation"))).toBeNull();

  await sync.click();
  await accept.click();
  await expect(status).toContainText("新建 2 页 · 更新 1 页 · 未变 0 页");
  const written = await snapshot();
  expect(written.selected).toEqual(original.selected);
  expect(written.slides[0].shapes[1]).toEqual(original.slides[0].shapes[0]);
  const pages = written.slides;
  const titles = ["温度传感器校准", "三点校准记录", "误差评估"];
  expect(pages).toHaveLength(3);
  const settings = new Map(written.settings);
  expect(JSON.parse(settings.get("slideMD_mapping")).sectionToSlideId).toEqual(pages.map(s => s.id));
  for (const [i, { id, shapes }] of pages.entries()) {
    expect(settings.get("slideMD_src_" + id)).toContain("# " + titles[i]);
    expect(shapes.map(s => s.text).join("")).toContain(titles[i]);
    expect(shapes.every(s => s.name.startsWith("SlideMD_") || (i === 0 && s.id === "logo"))).toBe(true);
    expect(shapes[0]).toMatchObject({ type: "GeometricShape", left: 0, top: 0,
      width: 960, height: 540, sentBack: true });
    expect(shapes.filter(s => s.sentBack)).toHaveLength(1);
  }
  expect(pages[0].shapes.some(s => s.type === "Graphic")).toBe(true);

  await page.reload();
  await expect(page.locator("#quick-start")).toBeVisible();
  await page.click("#file-button");
  await page.click('#file-dialog [data-action="all"]');
  await expect(status).toHaveText("已加载上次同步的整稿。");
  await expect(page.locator("#page-count")).toHaveText("1 / 3");
  await expect(page.locator("#md-preview h1")).toHaveText(titles[0]);
  await sync.click();
  await expect(details).toBeVisible();
  for (const [i, title] of titles.entries()) {
    await expect(details).toContainText(title + " → PPT 第 " + (i + 1) + " 页（未变）");
  }
  await accept.click();
  await expect(status).toContainText("新建 0 页 · 更新 0 页 · 未变 3 页");
  expect(await snapshot()).toEqual(written);
});

test("local backups are opt-in and single-page recovery cannot silently write to a destination", async ({ page }) => {
  await loadPane(page);
  await edit(page, "first");
  await page.click("#render-btn");
  await expect(page.locator("#status-bar")).toContainText("当前页已");
  const original = await page.evaluate(() => window.officeSnapshot());
  expect(original.slides[0].shapes[0].sentBack).toBe(true);
  expect(original.slides[0].shapes[1].name).toBe("原始标志");
  await file(page, "current");
  await expect(page.locator("#draft-mode")).toHaveText("单页模式");
  await file(page, "backups");
  const enabled = page.locator("#backup-dialog input");
  const close = page.locator("#backup-dialog [data-close]");
  await expect(enabled).not.toBeChecked();
  await expect(page.locator("#backup-dialog option")).toHaveCount(0);
  await enabled.check();
  await close.click();
  await edit(page, " revised");
  await expect(page.locator(".cm-content")).toHaveText("first revised");
  await expect(page.locator("#dirty")).toBeVisible();
  await file(page, "new");
  await expect(page.locator("#prompt-title")).toHaveText("替换当前稿件？");
  await page.click("#prompt-accept");
  await expect(page.locator("#quick-start")).toBeVisible();
  await file(page, "backups");
  await expect(page.locator("#backup-dialog textarea")).toHaveValue("first revised");
  await page.click("#backup-restore");
  await expect(page.locator("#draft-mode")).toHaveText("单页模式");
  await expect(page.locator("#sync")).toBeDisabled();
  await page.click("#render-btn");
  await expect(page.locator("#prompt-title")).toHaveText("所选幻灯片已更改");
  await page.click('#prompt-dialog button[value="cancel"]');
  expect(await page.evaluate(() => window.officeSnapshot())).toEqual(original);
});

test("parallel panes keep separate versions, retain unsaved changes on cancel and invalidate a cleared version", async ({ page, context }) => {
  await loadPane(page, false);
  await file(page, "backups");
  await page.check("#backup-dialog input");
  await page.click("#backup-dialog [data-close]");
  const other = await context.newPage();
  await loadPane(other, false);
  await Promise.all([edit(page, "draft one"), edit(other, "draft two")]);
  await file(other, "backups");
  await page.bringToFront();
  await file(page, "backups");
  const list = page.locator("#backup-dialog select");
  const labels = await list.locator("option").allTextContents();
  expect(labels).toHaveLength(2);
  await list.selectOption({ index: labels.findIndex(label => label.includes("draft two")) });
  await expect(page.locator("#backup-dialog textarea")).toHaveValue("draft two");
  await page.click("#backup-restore");
  await expect(page.locator("#prompt-title")).toContainText("替换当前稿件");
  await page.click('#prompt-dialog button[value="cancel"]');
  await expect(page.locator(".cm-content")).toHaveText("draft one");
  await file(page, "backups");
  await page.click("#backup-clear");
  await page.click("#prompt-accept");
  await expect(page.locator("#backup-dialog input")).not.toBeChecked();
  await expect(list.locator("option")).toHaveCount(0);
  await other.bringToFront();
  await other.click("#backup-restore");
  await expect(other.locator("#backup-message")).toContainText("已变化");
  await other.click("#backup-dialog [data-close]");
  await edit(other, " more");
  await file(other, "backups");
  await expect(other.locator("#backup-dialog option")).toHaveCount(0);
});

test("writer edits are recoverable from the main pane without submitting the writer", async ({ page, context }) => {
  await context.route("https://appsforoffice.microsoft.com/**", route => route.abort());
  await loadPane(page, false);
  await file(page, "backups");
  await page.check("#backup-dialog input");
  await page.click("#backup-dialog [data-close]");
  const popup = page.waitForEvent("popup");
  await page.click("#expand");
  const writer = await popup;
  await expect(writer.locator("#writer-return")).toBeVisible();
  await edit(writer, "independent unsent revision");
  const other = await context.newPage();
  await loadPane(other, false);
  await expect(async () => {
    await file(other, "backups");
    const count = await other.locator("#backup-dialog option").count();
    await other.click("#backup-dialog [data-close]");
    expect(count).toBe(1);
  }).toPass({ timeout: 8000 });
  await writer.close();
  await page.bringToFront();
  await file(page, "backups");
  await expect(page.locator("#backup-dialog textarea")).toHaveValue("independent unsent revision");
  await page.click("#backup-restore");
  await expect(page.locator(".cm-content")).toHaveText("independent unsent revision");
});

test("a denied IndexedDB write reports a failure without losing the editor draft", async ({ page }) => {
  await loadPane(page, false);
  await file(page, "backups");
  await page.check("#backup-dialog input");
  await page.click("#backup-dialog [data-close]");
  await page.evaluate(() => {
    IDBObjectStore.prototype.add = () => { throw new DOMException("full", "QuotaExceededError"); };
  });
  await edit(page, "not saved");
  await expect(page.locator("#status-bar")).toContainText("无法访问本机备份");
  await expect(page.locator(".cm-content")).toHaveText("not saved");
  await file(page, "backups");
  await expect(page.locator("#backup-dialog option")).toHaveCount(0);
});

test("current-page write cannot silently replace another mapped page or its saved source", async ({ page }) => {
  await loadPane(page);
  const md = "# A\n\nfirst\n---\n# B\n\nsecond";
  await page.locator("#import-file").setInputFiles({ name: "ab.md", mimeType: "text/markdown", buffer: Buffer.from(md) });
  await page.click("#sync");
  await page.click("#prompt-accept");
  const status = page.locator("#status-bar");
  await expect(status).toContainText("新建 1 页 · 更新 1 页");
  await page.evaluate(() => PowerPoint.run(async ctx => ctx.presentation.setSelectedSlides([window.officeSnapshot().slides[1].id])));
  const snap = () => page.evaluate(() => window.officeSnapshot());
  const before = await snap();
  await page.click("#render-btn");
  await expect(page.locator("#prompt-details")).toContainText("PPT 第 2 页「B」");
  await expect(page.locator("#prompt-accept")).toHaveText("更新关联页");
  await expect(page.locator("#prompt-other")).toHaveText("复制到所选页");
  await page.keyboard.press("Escape");
  await expect(status).toHaveText("已取消写入");
  expect(await snap()).toEqual(before);
  await page.click("#render-btn");
  await page.click("#prompt-accept");
  await expect(status).toContainText("无变化");
  expect(new Map((await snap()).settings).get("slideMD_fullSource")).toBe(md);
  await page.click("#render-btn");
  await page.click("#prompt-other");
  await expect(status).toContainText("已更新");
  expect(new Map((await snap()).settings).get("slideMD_fullSource")).not.toContain("second");
});

test("invalid data can be located and cannot be written", async ({ page }) => {
  await loadPane(page);
  const before = await page.evaluate(() => window.officeSnapshot());
  await edit(page, "# A\n---\n# B\n\n|x|y|\n|---|---|\n|1|2|99999|");
  await page.click("#sync");
  await expect(page.locator("#prompt-accept")).toBeHidden();
  await page.click("#prompt-locations button");
  await expect(page.locator("#page-count")).toHaveText("2 / 2");
  await expect(page.locator(".cm-content")).toBeFocused();
  expect(await page.evaluate(() => window.officeSnapshot())).toEqual(before);
});
