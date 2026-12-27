const { test, expect } = require("@playwright/test");
const { readFile } = require("node:fs/promises");
const { strFromU8, strToU8, unzipSync, zipSync } = require("fflate");
const esbuild = require("esbuild");

let service, origin;
test.beforeAll(async () => {
  service = await esbuild.context({});
  const { port } = await service.serve({ host: "127.0.0.1", port: 0, servedir: "dist" });
  origin = "http://127.0.0.1:" + port;
});
test.afterAll(async () => { await service?.dispose(); });
test.beforeEach(async ({ page }) => {
  await page.route("**/*", route => route.request().url().startsWith(origin + "/") ? route.continue() : route.abort());
});

const app = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const other = "658153b5-27d0-41bd-803b-343debaf31ee";
const mime = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const we = "http://schemas.microsoft.com/office/webextensions/webextension/2010/11";
const ownPart = "ppt/webextensions/webextension1.xml";
const legacyPart = "ppt/archived-data.xml";
const foreignPart = "ppt/webextensions/webextension2.xml";
const xml = source => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + source);
function extension(id, fields, alias) {
  const props = Object.entries(fields).map(([name, value]) =>
    `<we:property name="${name}" value="&quot;${value}&quot;"/>`).join("");
  return xml(`<we:webextension xmlns:we="${we}" id="{E2FB2805-71B0-485C-A85D-F7FB749EB64A}">
    <we:reference id="${id}" version="2.1.0.0" store="developer" storeType="Registry"/>
    <we:alternateReferences>${alias ? '<we:reference id="' + alias + '"/>' : ""}</we:alternateReferences>
    <we:properties>${props}</we:properties><we:bindings/><we:snapshot/>
  </we:webextension>`);
}

// Only synthetic data. Model both the standard path and a part known solely
// from its content type so an old or detached manuscript cannot escape cleanup.
function fixture() {
  const p = "http://schemas.openxmlformats.org/presentationml/2006/main";
  const r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const rels = "http://schemas.openxmlformats.org/package/2006/relationships";
  const extensions = [ownPart, legacyPart, foreignPart].map(path =>
    `<Override PartName="/${path}" ContentType="application/vnd.ms-office.webextension+xml"/>`).join("");
  return {
    "[Content_Types].xml": xml(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="png" ContentType="image/png"/>
      <Override PartName="/ppt/presentation.xml" ContentType="${mime}.main+xml"/>
      <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
      ${extensions}</Types>`),
    "_rels/.rels": xml(`<Relationships xmlns="${rels}"><Relationship Id="rId1" Type="${r}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`),
    "ppt/presentation.xml": xml(`<p:presentation xmlns:p="${p}" xmlns:r="${r}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`),
    "ppt/_rels/presentation.xml.rels": xml(`<Relationships xmlns="${rels}"><Relationship Id="rId1" Type="${r}/slide" Target="slides/slide1.xml"/></Relationships>`),
    "ppt/slides/slide1.xml": xml(`<p:sld xmlns:p="${p}"><p:cSld name="保留图表"><p:spTree/></p:cSld></p:sld>`),
    "ppt/media/image1.png": Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
    [ownPart]: extension("{" + app.toUpperCase() + "}", {
      slideMD_fullSource: "PRIVATE-WORKING", slideMD_src_256: "PRIVATE-PAGE",
      slideMD_mapping: "PRIVATE-MAP", slideMD_state_256: "PRIVATE-STATE",
    }),
    [legacyPart]: extension(app, { slideMD_src_999: "PRIVATE-DETACHED", oldSettings: "PRIVATE-LEGACY" }),
    [foreignPart]: extension(other, { data: "保留开发组数据" }, app),
  };
}

async function verifyDownload(page, original, name) {
  const review = page.locator("#prompt-details");
  await expect(review).toContainText("6 条");
  await expect(review).toContainText("备注");
  const pending = page.waitForEvent("download");
  await page.click("#prompt-accept");
  const file = await pending;
  expect(file.suggestedFilename()).toBe(name);
  const copy = unzipSync(await readFile(await file.path()));
  expect(Object.keys(copy).sort()).toEqual(Object.keys(original).sort());
  for (const [path, bytes] of Object.entries(original)) {
    if (path !== ownPart && path !== legacyPart) {
      expect(Buffer.from(copy[path]).equals(bytes), path).toBe(true);
      continue;
    }
    const result = strFromU8(copy[path]);
    expect(strFromU8(bytes)).toContain("PRIVATE-");
    expect(result).not.toMatch(/PRIVATE-|slideMD_|<we:property\b/);
    expect(result.toLowerCase()).toContain(app);
    expect(result).toContain("we:bindings");
  }
}

test("PPTX sharing only downloads a reviewed copy and preserves slides, relationships, images and other add-ins", async ({ page }) => {
  await page.goto(origin + "/taskpane.html");
  const original = fixture();
  const input = { name: "校准.pptx", mimeType: mime, buffer: Buffer.from(zipSync(original)) };
  const downloads = [];
  page.on("download", file => downloads.push(file));
  async function choose() {
    await page.click("#file-button");
    const chosen = page.waitForEvent("filechooser");
    await page.click('[data-action="share-file"]');
    await (await chosen).setFiles(input);
    await expect(page.locator("#prompt-dialog")).toBeVisible();
  }
  await choose();
  await page.click('#prompt-dialog button[value="cancel"]');
  await expect(page.locator("#status-bar")).toContainText("取消");
  expect(downloads).toHaveLength(0);
  await choose();
  await verifyDownload(page, original, "校准-无源码.pptx");
  expect(downloads).toHaveLength(1);
  const retained = await page.locator("#share-file").evaluate(async input => Array.from(new Uint8Array(await input.files[0].arrayBuffer())));
  expect(Buffer.from(retained).equals(input.buffer)).toBe(true);
});

test("damaged packages, foreign settings with an ambiguous owner and signed presentations cannot be downloaded", async ({ page }) => {
  await page.goto(origin + "/taskpane.html");
  await page.locator(".cm-content").waitFor();
  const downloads = [];
  page.on("download", file => downloads.push(file));
  const original = fixture();
  const missing = { ...original };
  delete missing[legacyPart];
  const invalid = [
    [missing, /缺少/],
    [{ ...original, [foreignPart]: extension(other, { slideMD_src_5: "PRIVATE-UNKNOWN" }) }, /归属/],
    [{ ...original, [ownPart]: strToU8("<broken") }, /XML/],
    [{ ...original, "ppt/presentation.xml": xml("<notPresentation/>") }, /PowerPoint/],
    [{ ...original, "_xmlsignatures/sig1.xml": xml("<Signature/>") }, /签名/],
  ];
  for (const [parts, reason] of invalid) {
    await page.locator("#share-file").setInputFiles({ name: "bad.pptx", mimeType: mime, buffer: Buffer.from(zipSync(parts)) });
    await expect(page.locator('#status-bar[data-kind="error"]')).toHaveText(reason);
    await expect(page.locator("#prompt-dialog")).not.toBeVisible();
    await expect(page.locator("#app")).not.toHaveAttribute("inert");
  }
  expect(downloads).toHaveLength(0);
});

function installSnapshot(base64) {
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  const done = (cb, value) => queueMicrotask(() => cb({ status: "ok", value }));
  window.snapshotLog = [];
  window.Office = {
    HostType: { PowerPoint: "PowerPoint" }, FileType: { Compressed: "compressed" },
    AsyncResultStatus: { Succeeded: "ok" }, EventType: { DocumentSelectionChanged: "selection" },
    onReady: async () => ({ host: "PowerPoint" }), actions: { associate() {} },
    context: { requirements: { isSetSupported: () => true }, document: {
      addHandlerAsync() {},
      getFileAsync(type, { sliceSize }, cb) {
        window.snapshotLog.push(type);
        done(cb, {
          size: bytes.length, sliceCount: Math.ceil(bytes.length / sliceSize),
          getSliceAsync(index, callback) {
            window.snapshotLog.push(index);
            if (index === 1 && window.failRead) {
              callback({ status: "error", error: { message: "模拟分片读取中断" } });
              return;
            }
            const data = Array.from(bytes.subarray(index * sliceSize, (index + 1) * sliceSize));
            done(callback, { index, size: data.length, data });
          },
          closeAsync(callback) { window.snapshotLog.push("closed"); done(callback); },
        });
      },
    } },
  };
}

test("a failed Office snapshot closes its file, sends no download and can be retried in the same pane", async ({ page }) => {
  const parts = fixture();
  // Use uncompressed synthetic padding so the 1 MiB Office boundary is real.
  parts["ppt/media/extra.bin"] = new Uint8Array(1024 * 1024);
  await page.addInitScript(installSnapshot, Buffer.from(zipSync(parts, { level: 0 })).toString("base64"));
  await page.goto(origin + "/taskpane.html");
  await expect(page.locator("#connection")).toHaveText("PowerPoint");
  const downloads = [];
  page.on("download", file => downloads.push(file));
  const run = async fail => {
    await page.evaluate(flag => { window.failRead = flag; window.snapshotLog = []; }, fail);
    await page.click("#file-button");
    await page.click('[data-action="share"]');
  };
  await run(true);
  await expect(page.locator('#status-bar[data-kind="error"]')).toContainText("模拟分片读取中断");
  expect(await page.evaluate(() => window.snapshotLog)).toEqual(["compressed", 0, 1, "closed"]);
  expect(downloads).toHaveLength(0);
  await run(false);
  await verifyDownload(page, parts, "Slides-MD-无源码.pptx");
  expect(await page.evaluate(() => window.snapshotLog)).toEqual(["compressed", 0, 1, "closed"]);
  expect(downloads).toHaveLength(1);
});
