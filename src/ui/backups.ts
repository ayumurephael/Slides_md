import { confirmAction } from "./documents";
import "./backups.css";

interface Draft { source: string; slideId: string | null }
interface BackupUI {
  current(): Draft;
  restore(draft: Draft): Promise<void>;
  issue(message: string): void;
}

interface Entry {
  key: string;
  time: number;
  single: boolean;
  title: string;
}

const consent = "slides-md.backups.enabled";
const limit = 20;
const catalog = "versions";
const storeName = "manuscripts";
const unavailable = "无法访问本机备份。请检查浏览器存储权限和剩余空间，并导出 Markdown。";

function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("slides-md.backups", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Catalog and bodies share one transaction. Independent task panes and writer
// windows always append to the latest list and only prune their own store.
async function access<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, versions: Entry[], finish: (value: T) => void) => void,
): Promise<T> {
  const db = await connect();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error);
      const read = store.get(catalog);
      read.onsuccess = () => {
        try {
          run(store, read.result ?? [], result => { value = result; });
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
    });
  } finally {
    db.close();
  }
}

function readDraft(key: string) {
  return access<Draft | null>("readonly", (store, versions, finish) => {
    const entry = versions.find(v => v.key === key);
    if (!entry) return finish(null);
    const read = store.get(key);
    read.onsuccess = () => {
      const source = read.result;
      // A slide ID is meaningful only within its original presentation.
      // The sentinel forces a destination prompt before any single-page write.
      finish(typeof source === "string" ? { source, slideId: entry.single ? "backup" : null } : null);
    };
  });
}

function same(a: Draft, b: Draft): boolean {
  return a.source === b.source && a.slideId === b.slideId;
}

export function createBackups(ui: BackupUI) {
  let timer: number | undefined;
  let pending: { draft: Draft; generation: string } | undefined;
  let queue = Promise.resolve();
  let last: typeof pending;

  function flush() {
    clearTimeout(timer);
    const job = pending;
    pending = undefined;
    if (!job) return queue;
    queue = queue.then(async () => {
      const { draft, generation } = job;
      if (last?.generation === generation && same(last.draft, draft)) return;
      await access<void>("readwrite", (store, versions) => {
        // A disable, clear or re-enable invalidates work queued by other windows.
        if (localStorage.getItem(consent) !== generation) return;
        const { source, slideId } = draft;
        const title = source.slice(0, 200).trimStart().split(/\r?\n/, 1)[0].replace(/^#+\s*/, "").slice(0, 60);
        const key = crypto.randomUUID();
        store.add(source, key);
        versions.unshift({ key, time: Date.now(), single: slideId !== null, title });
        for (const expired of versions.splice(limit)) store.delete(expired.key);
        store.put(versions, catalog);
      });
      last = job;
    }).catch(() => ui.issue(unavailable));
    return queue;
  }

  function changed() {
    let generation: string | null;
    try { generation = localStorage.getItem(consent); }
    catch { return; } // Storage is opt-in. Opening the manager reports restricted access.
    if (!generation) return;
    const draft = ui.current();
    if (!draft.source || (pending && pending.draft.slideId !== draft.slideId)) void flush();
    if (!draft.source) return;
    if (pending && same(pending.draft, draft)) return;
    clearTimeout(timer);
    pending = { draft, generation };
    timer = window.setTimeout(flush, 1000);
  }

  function forgetQueue() {
    clearTimeout(timer);
    pending = last = undefined;
  }
  window.addEventListener("storage", event => {
    if (event.key === consent || event.key === null) forgetQueue();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) void flush(); });
  window.addEventListener("pagehide", flush);

  async function open() {
    await flush();
    const current = ui.current();
    const dialog = document.createElement("dialog");
    dialog.id = "backup-dialog";
    dialog.setAttribute("aria-labelledby", "backup-title");
    dialog.innerHTML = `
      <header><h2 id="backup-title">本机备份</h2><button data-close aria-label="关闭">×</button></header>
      <label class="backup-toggle"><input type="checkbox"> 自动备份编辑中的稿件</label>
      <small>开启后，暂停输入 1 秒会保存一个版本。当前浏览器或 Office 窗口的存储区共保留最近 20 份明文稿件，包括内嵌图片。在共享设备上请谨慎开启。</small>
      <p id="backup-message" role="status"></p>
      <select aria-label="备份版本"></select>
      <textarea aria-label="备份源码" readonly spellcheck="false"></textarea>
      <small>恢复只替换编辑器内容。单页备份写入前需重新确认目标页。</small>
      <div class="dialog-actions">
        <button id="backup-clear">关闭并清空</button>
        <button class="primary" id="backup-restore" disabled>恢复稿件</button>
      </div>`;
    const toggle = dialog.querySelector("input")!;
    const list = dialog.querySelector("select")!;
    const preview = dialog.querySelector("textarea")!;
    const message = dialog.querySelector("p")!;
    const restore = dialog.querySelector<HTMLButtonElement>("#backup-restore")!;
    const clear = dialog.querySelector<HTMLButtonElement>("#backup-clear")!;
    let selected: Draft | null = null;
    let result: Draft | null = null;

    async function view() {
      const key = list.value;
      preview.value = "";
      selected = null;
      restore.disabled = true;
      if (!key) return;
      try {
        const draft = await readDraft(key);
        if (key !== list.value) return;
        if (!draft) { message.textContent = "该版本已清除或过期。请重新打开备份列表。"; return; }
        selected = draft;
        preview.value = draft.source;
        message.textContent = `${draft.slideId ? "单页" : "整稿"} · ${draft.source.length.toLocaleString("zh-CN")} 字符`;
        restore.disabled = false;
      } catch { message.textContent = unavailable; }
    }

    async function refresh() {
      try {
        toggle.checked = !!localStorage.getItem(consent);
        const versions = await access<Entry[]>("readonly", (_, entries, finish) => finish(entries));
        list.replaceChildren(...versions.map(entry => {
          const date = new Date(entry.time).toLocaleString("zh-CN", { hour12: false });
          return new Option(`${date} · ${entry.single ? "单页" : "整稿"} · ${entry.title || "未命名"}`, entry.key);
        }));
        list.hidden = preview.hidden = !versions.length;
        clear.disabled = !versions.length;
        message.textContent = versions.length ? "" : "暂无备份。开启后将从下一次编辑开始保存。";
        await view();
      } catch {
        list.hidden = preview.hidden = true;
        clear.disabled = restore.disabled = true;
        message.textContent = unavailable;
      }
    }

    dialog.querySelector<HTMLButtonElement>("[data-close]")!.onclick = () => dialog.close();
    toggle.onchange = () => {
      try {
        if (toggle.checked) localStorage.setItem(consent, crypto.randomUUID());
        else localStorage.removeItem(consent);
        forgetQueue();
        message.textContent = toggle.checked ? "已开启，下次编辑后自动备份。" : "已关闭。历史备份仍保留在本机。";
      } catch {
        toggle.checked = !toggle.checked;
        message.textContent = unavailable;
      }
    };
    list.onchange = view;
    clear.onclick = async () => {
      if (!await confirmAction("关闭并清空本机备份？", "将删除此存储区内所有稿件的备份，无法撤销。当前编辑器和 PPT 内容保持不变。", "关闭并清空")) return;
      try {
        localStorage.removeItem(consent);
        toggle.checked = false;
        forgetQueue();
        await access<void>("readwrite", store => {
          if (localStorage.getItem(consent)) throw new Error("concurrent change");
          store.clear();
        });
        await refresh();
      } catch { message.textContent = "清空未完成。请核对备份开关和存储权限后重试。"; }
    };
    restore.onclick = async () => {
      if (!selected) return;
      const key = list.value;
      restore.disabled = true;
      try {
        const latest = await readDraft(key);
        if (!dialog.open || list.value !== key) return;
        if (!latest || !same(selected, latest) || !same(current, ui.current())) {
          message.textContent = "稿件或备份已变化。请重新打开备份列表。";
          return;
        }
        result = latest;
        dialog.close();
      } catch { message.textContent = unavailable; }
    };
    document.body.append(dialog);
    try {
      const closed = new Promise<void>(resolve => dialog.addEventListener("close", () => resolve(), { once: true }));
      dialog.showModal();
      await refresh();
      await closed;
    } finally {
      dialog.remove();
    }
    if (result) await ui.restore(result);
  }
  return { changed, open, flush };
}
