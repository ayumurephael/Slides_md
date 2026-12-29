import "katex/dist/katex.min.css";
import "./taskpane.css";
import "../ui/images/image-editor.css";
import { connectOffice } from "../commands/office-host";
import { buildHTML, saveHTML } from "../core/export/html-export";
import { workspace } from "../core/sync/workspace";
import { getRenderOptions, initFontManager, updateFontState } from "../fonts/font-manager";
import { connectWriterWindow, isWriterWindow, openWriterWindow } from "../office/writer-window";
import { confirmAction, resolveTarget, downloadMarkdown, readMarkdown } from "../ui/documents";
import sample from "../../examples/calibration.md";
import { Draft, type Scope } from "../ui/draft";
import { createEditor } from "../ui/editor/editor";
import { mountIcons } from "../ui/icons";
import { createPreview } from "../ui/preview";
import { createSlideNavigator } from "../ui/slide-navigator";
import { createSettings } from "../ui/toolbar";
import { createBackups } from "../ui/backups";
import { createOutline } from "../ui/outline";

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const app = byId("app");
const fileMenu = byId<HTMLDialogElement>("file-dialog");
const fileInput = byId<HTMLInputElement>("import-file");
const notification = byId("source-notification");
const syncButton = byId<HTMLButtonElement>("sync");
const status = byId("status-bar");
const snippets = document.querySelectorAll<HTMLButtonElement>("button[data-snippet]");

function report(message: string, kind: "error" | "success" | "progress" | "" = "") {
  status.dataset.kind = kind;
  status.textContent = message;
}

mountIcons();
initFontManager();
const draft = new Draft();
const editor = createEditor(byId("md-editor"));
const preview = createPreview();
const navigation = createSlideNavigator(editor.jump, preview.update);
const settings = createSettings(() => {
  preview.style();
  report("排版已更新。下次写入时生效。", "success");
}, !isWriterWindow());
let connected = false;
let busy = false;
let returning = false;
let selectionVersion = 0;
let pendingJump: number | undefined;
function locate(offset: number) { pendingJump = offset; }
const backups = createBackups({
  current: () => ({ source: draft.source, slideId: draft.slideId }),
  restore: ({ source, slideId }) => open(source, "已从本机备份恢复。请核对后再写入。", slideId),
  issue: message => report(message, "error"),
});
createOutline(() => ({ source: draft.source, offset: navigation.offset(), single: draft.single }),
  offset => { switchView("editor"); editor.jump(offset); },
  (source, offset) => { switchView("editor"); editor.applyRevision(source, offset); });

function updateControls() {
  byId("dirty").hidden = !draft.dirty;
  byId("draft-mode").textContent = draft.single ? "单页模式" : "整稿模式";
  syncButton.disabled = !connected || draft.single;
  syncButton.title = draft.single ? "请先从文件菜单加载整稿或新建稿件" : "预览变更并同步整份稿件";
}

editor.listen(({ source, pages }, offset) => {
  draft.source = source;
  if (draft.dirty) backups.changed();
  navigation.update(pages, offset);
  byId("quick-start").hidden = source.length > 0 || isWriterWindow();
  for (const button of snippets) button.hidden = source.length > 0;
  byId("characters").textContent = source.length.toLocaleString("zh-CN") + " 字符";
  updateControls();
}, navigation.move);

let live = true;
function switchView(view: "editor" | "preview") {
  app.dataset.view = view;
  byId("live-view").setAttribute("aria-pressed", String(view === "editor" && live));
  byId("edit-view").setAttribute("aria-pressed", String(view === "editor" && !live));
  byId("preview-view").setAttribute("aria-pressed", String(view === "preview"));
  if (view === "editor") editor.focus();
}
function setMode(enabled: boolean) {
  live = enabled;
  editor.setLive(enabled);
  switchView("editor");
}
byId("live-view").onclick = () => setMode(true);
byId("edit-view").onclick = () => setMode(false);
byId("preview-view").onclick = () => switchView("preview");
byId("focus-view").onclick = () => {
  const focused = app.classList.toggle("focus");
  const button = byId("focus-view");
  button.setAttribute("aria-pressed", String(focused));
  button.title = focused ? "恢复双栏预览" : "隐藏预览，居中写作";
  switchView("editor");
};
byId("split").onclick = () => { switchView("editor"); editor.split(); };
byId("bold").onclick = () => editor.wrap("**");
byId("formula").onclick = () => editor.wrap("$");
for (const button of snippets) {
  button.onclick = () => {
    switchView("editor");
    editor.insertSnippet(button.dataset.snippet!);
  };
}
byId("dismiss").onclick = () => { notification.hidden = true; };
byId("file-button").onclick = () => {
  byId("create-hint").textContent = "按“" + settings.layoutName() + "”版式新建，不插入分页符。";
  fileMenu.showModal();
};
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-close]")) {
  button.onclick = () => button.closest("dialog")!.close();
}
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-guide]")) {
  button.onclick = () => {
    if (fileMenu.open) fileMenu.close();
    byId<HTMLDialogElement>("guide-dialog").showModal();
  };
}

async function inspectSelection() {
  if (!connected || busy) return;
  const version = ++selectionVersion;
  notification.hidden = true;
  try {
    const slide = await workspace.current();
    if (version === selectionVersion && !busy) {
      notification.hidden = slide.id === draft.slideId || !slide.source;
    }
  } catch {
    // No selected slide, or Office is temporarily busy.
  }
}

// Task pane, menu, and Ribbon actions all go through one non-queuing lock.
// A second click must not replay a write after the selection changes.
async function run(action: () => Promise<void>) {
  if (busy || document.querySelector("dialog[open]")) return;
  busy = true;
  selectionVersion++;
  app.setAttribute("aria-busy", "true");
  app.inert = true;
  editor.lock(true);
  try {
    await action();
  } catch (error) {
    report(error instanceof Error ? error.message : "操作失败，请检查当前文稿。", "error");
  } finally {
    editor.lock(false);
    app.inert = false;
    app.removeAttribute("aria-busy");
    busy = false;
    if (pendingJump !== undefined) {
      const where = Math.min(pendingJump, draft.source.length);
      pendingJump = undefined;
      switchView("editor");
      editor.jump(where);
    }
  }
}

async function write(scope: Scope) {
  await run(async () => {
    if (!connected) throw new Error("请在 PowerPoint 中打开插件后写入。");
    if (draft.single && scope === "all") throw new Error("单页模式无法同步整稿。");
    const markdown = draft.source;
    if (!(scope === "all" ? markdown : navigation.source()).trim()) {
      throw new Error(scope === "all" ? "请先输入 Markdown。" : "当前稿件页为空，请输入内容或选择其他页。");
    }
    const expectedSlideId = scope === "current" ? (await workspace.current()).id : undefined;
    const result = await workspace.write({
      markdown, scope, expectedSlideId, offset: navigation.offset(), options: getRenderOptions(), layout: settings.layout(),
      progress: (message: string) => report(message, "progress"),
      singleId: draft.slideId ?? undefined, resolveTarget,
      confirm: (title, details, issues) => confirmAction(title, details, "确认写入", { issues, locate }),
    });
    if (result === "已取消写入") {
      report(result);
      return;
    }
    draft.savedCopy(markdown, scope, navigation.count());
    notification.hidden = true;
    updateControls();
    report(result, "success");
  });
}

byId("render-btn").onclick = () => write("current");
syncButton.onclick = () => write("all");

async function open(source: string, message: string, id: string | null = null) {
  if (draft.dirty && !await confirmAction(
    "替换当前稿件？", "还有未保存的修改。继续将替换编辑器中的内容，取消后可先导出 Markdown。", "替换稿件"
  )) return;
  await backups.flush();
  editor.setValue(draft.open(source, id));
  notification.hidden = true;
  switchView("editor");
  report(message);
}

const shareInput = byId<HTMLInputElement>("share-file");
async function saveCopy(file?: File) {
  report("正在本机检查 PowerPoint 文稿…", "progress");
  const { shareCopy } = await import("../office/share-copy");
  const saved = await shareCopy(confirmAction, file);
  report(saved ? "已请求下载无源码副本，请确认文件已保存。" : "已取消另存副本。");
}
shareInput.onchange = () => {
  const file = shareInput.files?.[0];
  if (file) void run(() => saveCopy(file));
};

async function menuAction(action: string) {
  fileMenu.close();
  if (action === "share-file") {
    shareInput.value = "";
    shareInput.click();
    return;
  }
  if (action === "import") {
    fileInput.value = "";
    fileInput.click();
    return;
  }
  await run(async () => {
    switch (action) {
      case "new": return open("", "已新建空白稿。");
      case "backups": return backups.open();
      case "share": return saveCopy();
      case "sample": return open(sample, "已打开科研示例，可通过页码切换查看。");
      case "export":
        downloadMarkdown(draft.source);
        report("已请求下载 Markdown，请确认文件已保存。");
        return;
      case "html": {
        if (!draft.source.trim()) throw new Error("请先输入 Markdown。");
        report("正在生成单文件 HTML 幻灯片…", "progress");
        const { document: html, warnings, issues } = await buildHTML(draft.source, getRenderOptions());
        if (issues.length) {
          const approved = await confirmAction(html ? "请核对 HTML 放映内容" : "请先修正稿件",
            html ? "下载前请检查以下内容。点击问题可返回编辑。" : "以下问题会影响结果，尚未下载文件。",
            "确认导出", { issues, locate });
          if (!html || !approved) { report("已取消导出。"); return; }
        }
        saveHTML(html);
        if (warnings.length) report("已导出，请核对降级内容或已省略的信息。" + warnings.join(" · "), "error");
        else report("已请求下载 HTML 幻灯片，请确认文件已保存。");
        return;
      }
      case "create":
        await workspace.newSlide(settings.layout());
        report("已新建幻灯片。稿件分页保持不变。", "success");
        return;
      case "current": {
        const slide = await workspace.current();
        if (slide.source === null) throw new Error("所选幻灯片没有可加载的源码。");
        return open(slide.source, "单页模式下仅可写入当前页。请从文件菜单加载整稿后再同步。", slide.id);
      }
      case "all": {
        const source = workspace.fullSource();
        if (source === null) throw new Error("此演示文稿尚未保存整稿源码。");
        return open(source, "已加载上次同步的整稿。");
      }
    }
  });
}

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-action]")) {
  button.onclick = () => menuAction(button.dataset.action!);
}
fileInput.onchange = () => {
  const file = fileInput.files?.[0];
  if (file) void run(async () => open(await readMarkdown(file), "已导入 " + file.name));
};

window.addEventListener("beforeunload", event => {
  if (returning || (!draft.dirty && !busy)) return;
  event.preventDefault();
  event.returnValue = true;
});

const snapshot = () => ({
  source: draft.source, offset: navigation.offset(), single: draft.single, settings: settings.snapshot(),
});
byId("expand").onclick = async () => {
  let syncOnReturn = false;
  await run(async () => {
    report("请在独立窗口中编辑，完成后返回此处。", "progress");
    const result = await openWriterWindow(snapshot(), connected, async revision => {
      settings.restore(revision.settings);
      editor.applyRevision(revision.source, revision.offset);
      syncOnReturn = !!revision.sync && connected;
    });
    report(result === "submitted" ? "已从独立窗口接收修改。" : "已关闭独立窗口。");
  });
  if (syncOnReturn) await write(draft.single ? "current" : "all");
};

function enableFullScreen() {
  const fullscreen = byId<HTMLButtonElement>("fullscreen");
  fullscreen.hidden = !document.fullscreenEnabled;
  fullscreen.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      report("此宿主限制全屏，可使用“专注”隐藏右侧预览。");
    }
  };
  document.addEventListener("fullscreenchange", () => {
    fullscreen.setAttribute("aria-pressed", String(!!document.fullscreenElement));
    fullscreen.title = document.fullscreenElement ? "退出全屏" : "全屏写作，Esc 退出";
  });
}

function standalone() {
  enableFullScreen();
  byId("expand").hidden = true;
  byId("save-md").hidden = byId("save-slides").hidden = false;
  byId("save-md").onclick = () => menuAction("export");
  byId("save-slides").onclick = () => menuAction("html");
  for (const node of document.querySelectorAll<HTMLElement>("[data-office], .menu h3, #create-hint")) node.hidden = true;
  byId("connection").textContent = "本地写作";
  report("稿件仅在此窗口中编辑。请在关闭前保存 Markdown。");
}

async function initWriter() {
  const office = new URLSearchParams(location.search).get("office") === "1";
  const submit = byId<HTMLButtonElement>("writer-return");
  const cancel = byId<HTMLButtonElement>("writer-cancel");
  const sync = byId<HTMLButtonElement>("writer-sync");
  document.title = "独立写作 · Slides MD";
  enableFullScreen();
  byId("connection").textContent = "独立写作";
  byId("expand").hidden = byId("render-btn").hidden = syncButton.hidden = true;
  // Avoid discarding an unreturned revision or changing the parent's document mode.
  for (const button of document.querySelectorAll<HTMLElement>("[data-action], .menu h3, #create-hint")) {
    if (!["export", "html"].includes(button.dataset.action ?? "")) button.hidden = true;
  }
  byId("quick-start").hidden = true;
  report("正在接收稿件…", "progress");
  await run(async () => {
    if (office) {
      if (typeof Office === "undefined") {
        await new Promise<void>((resolve, reject) => {
          const script = byId("office-js");
          const failed = () => reject(new Error("Office 加载失败。请返回原窗口。"));
          const timer = window.setTimeout(failed, 15000);
          script.addEventListener("load", () => { clearTimeout(timer); resolve(); }, { once: true });
          script.addEventListener("error", failed, { once: true });
        });
      }
      await Office.onReady();
    }
    const writer = await connectWriterWindow(office, initial => {
      settings.restore(initial.settings);
      editor.setValue(draft.open(initial.source, initial.single ? "writer" : null));
      editor.jump(initial.offset);
      if (draft.single) sync.textContent = "返回并写入";
    });
    const originalSettings = settings.snapshot();
    submit.hidden = cancel.hidden = false;
    sync.hidden = !office;
    function finish(sync: boolean) {
      void run(async () => {
        returning = true;
        try {
          await writer.submit({ ...snapshot(), sync });
        } catch (error) {
          returning = false;
          throw error;
        }
      });
    }
    submit.onclick = () => finish(false);
    sync.onclick = () => finish(true);
    cancel.onclick = () => run(async () => {
      if ((draft.dirty || settings.snapshot() !== originalSettings) &&
          !await confirmAction("放弃写作窗口中的修改？", "原窗口的稿件将保持不变。", "放弃修改")) return;
      returning = true;
      writer.cancel();
    });
    report("完成后返回原窗口。直接关闭会丢失本次修改。");
  });
}

if (!document.getElementById("office-js")) standalone();
else if (isWriterWindow()) void initWriter();
else connectOffice({
  ready() {
    connected = true;
    byId("connection").textContent = "PowerPoint";
    for (const button of document.querySelectorAll<HTMLButtonElement>("[data-office]")) button.disabled = false;
    updateControls();
    report("写入当前页会更新 PowerPoint 所选幻灯片。");
    void inspectSelection();
  },
  issue: message => report(message, "error"),
  selectionChanged: inspectSelection,
  render: () => write("current"),
  changeFont(key, name) {
    if (busy || document.querySelector("dialog[open]")) return;
    updateFontState({ [key]: name });
    preview.style();
    report("已选用 " + name + "。下次写入时生效。", "success");
  },
});
