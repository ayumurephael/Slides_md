import { registerRibbonCommands, type RibbonFont } from "./ribbon-commands";

interface HostCallbacks {
  ready: () => void;
  issue: (message: string) => void;
  selectionChanged: () => void;
  render: () => Promise<void>;
  changeFont: (key: RibbonFont, name: string) => void;
}

/** Editor and preview remain usable if the Microsoft script fails to load. */
export function connectOffice(ui: HostCallbacks): void {
  async function connect() {
    const info = await Office.onReady();
    if (info.host !== Office.HostType.PowerPoint) return;
    if (!Office.context.requirements.isSetSupported("PowerPointApi", "1.8")) {
      ui.issue("写入需要 PowerPoint API 1.8 或更高版本。请更新 Microsoft 365。");
      return;
    }
    ui.ready();

    try {
      registerRibbonCommands(ui.render, ui.changeFont);
    } catch {
      ui.issue("功能区命令不可用，请通过此窗格操作。");
    }

    let timer: number;
    try {
      Office.context.document.addHandlerAsync(Office.EventType.DocumentSelectionChanged, () => {
        clearTimeout(timer);
        timer = window.setTimeout(ui.selectionChanged, 200);
      });
    } catch {
      // Manual source loading still works without selection events.
    }
  }

  const start = () => connect().catch(() => ui.issue("无法连接 Office。仍可编辑、预览和导出。"));
  if (typeof Office !== "undefined" && typeof Office.onReady === "function") void start();
  else document.getElementById("office-js")?.addEventListener("load", start, { once: true });
}
