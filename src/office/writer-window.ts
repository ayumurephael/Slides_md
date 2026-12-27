/** The writer edits a copy. Only an explicit submission can update the task pane. */
export interface WriterDraft {
  source: string;
  offset: number;
  single?: boolean;
  sync?: boolean;
  settings?: string;
}

interface WriterController {
  submit(draft: WriterDraft): Promise<void>;
  cancel(): void;
}

type Result = "submitted" | "cancelled";
type Receiver = (message: Message) => void;
type Closed = (error?: Error) => void;
interface Peer {
  send(message: Message): void;
  close(): void;
}

type Message =
  | { type: "ready" }
  | { type: "load" | "submit"; id: string; draft: WriterDraft }
  | { type: "loaded" | "cancel" | "accepted" | "rejected" | "done"; id: string };

const protocol = "slides-md.writer.v1";
const timeout = 30_000;

export function isWriterWindow(): boolean {
  return new URLSearchParams(window.location.search).get("writer") === "1";
}

function validDraft(value: unknown): value is WriterDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as WriterDraft;
  return typeof draft.source === "string" && Number.isInteger(draft.offset) &&
    draft.offset >= 0 && draft.offset <= draft.source.length &&
    (draft.settings === undefined || (typeof draft.settings === "string" && draft.settings.length <= 2048)) &&
    (draft.single === undefined || typeof draft.single === "boolean") &&
    (draft.sync === undefined || typeof draft.sync === "boolean");
}

function encode(message: Message) {
  return JSON.stringify({ protocol, ...message });
}

function receive(data: unknown, origin: string | undefined, local: string, listener: Receiver) {
  if (origin !== local || typeof data !== "string") return;
  let packet;
  try { packet = JSON.parse(data); } catch { return; }
  if (packet?.protocol !== protocol) return;
  const { type, id, draft } = packet;
  if (type === "ready") return listener({ type });
  if (typeof id !== "string" || !id) return;
  if ((type === "load" || type === "submit") && validDraft(draft)) {
    listener({ type, id, draft });
  } else if (type === "loaded" || type === "cancel" || type === "done" || type === "accepted" || type === "rejected") {
    listener({ type, id });
  }
}

function browserPeer(target: Window | null, parent: boolean, listener: Receiver, closed: Closed): Peer {
  if (!target || target.closed) {
    throw new Error(parent ? "无法打开写作窗口，请允许本站弹出窗口。" : "原编辑器已关闭，请重新打开写作窗口。");
  }
  const local = window;
  const origin = local.location.origin;
  const handle = (event: MessageEvent) => {
    if (event.source === target) receive(event.data, event.origin, origin, listener);
  };
  local.addEventListener("message", handle);
  const timer = setInterval(() => {
    if (!target.closed) return;
    clearInterval(timer);
    closed();
  }, 400);
  return {
    send: message => {
      if (target.closed) throw new Error("无法连接原窗口。请先导出 Markdown 备份。");
      target.postMessage(encode(message), origin);
    },
    close: () => {
      clearInterval(timer);
      local.removeEventListener("message", handle);
      if (parent && !target.closed) target.close();
    },
  };
}

function openOffice(url: URL, opened: (peer: Peer) => void, listener: Receiver, closed: Closed) {
  const supports = Office.context.requirements;
  if (url.protocol !== "https:" || !supports.isSetSupported("DialogApi", "1.2") ||
      !supports.isSetSupported("DialogOrigin", "1.1")) {
    throw new Error("独立写作窗口需要 HTTPS 和新版 Office 对话框支持。请在任务窗格继续编辑。");
  }
  const targetOrigin = url.origin;
  Office.context.ui.displayDialogAsync(url.href, {
    width: 100, height: 100, displayInIframe: false,
  }, result => {
    if (result.status !== Office.AsyncResultStatus.Succeeded) {
      const code = result.error?.code;
      if (code === 12009) return closed();
      return closed(new Error(code === 12007
        ? "PowerPoint 已打开一个对话框，请先关闭它。"
        : `无法打开写作窗口，请检查 Office 和弹窗权限（${code}）。`));
    }
    const dialog = result.value;
    opened({
      send: message => dialog.messageChild(encode(message), { targetOrigin }),
      close: () => dialog.close(),
    });
    try {
      dialog.addEventHandler(Office.EventType.DialogMessageReceived, event => {
        if ("message" in event) receive(event.message, event.origin, targetOrigin, listener);
      });
      dialog.addEventHandler(Office.EventType.DialogEventReceived, event => {
        if ("error" in event) closed(event.error === 12006 ? undefined :
          new Error(`写作窗口连接中断（${event.error}）。原稿已保留。`));
      });
    } catch {
      closed(new Error("无法监听写作窗口消息。"));
    }
  });
}

/** Called by the task pane from the user's click. No source or token travels in the URL. */
export function openWriterWindow(
  draft: WriterDraft, office: boolean, onSubmit: (draft: WriterDraft) => Promise<void>
): Promise<Result> {
  return new Promise((resolve, reject) => {
    if (!validDraft(draft)) throw new Error("稿件或光标位置无效。");
    const url = new URL("taskpane.html?writer=1", window.location.href);
    if (!/^https?:$/.test(url.protocol)) throw new Error("请从本地开发服务器或 HTTPS 网站打开编辑器。");
    if (office) url.searchParams.set("office", "1");
    const id = crypto.getRandomValues(new Uint32Array(4)).join("-");
    let peer: Peer | undefined;
    let state: "opening" | "loading" | "editing" | "saving" | "saved" | "closed" = "opening";
    let disconnected = false;
    let timer = setTimeout(() => finish(new Error("写作窗口连接超时。原稿已保留。")), timeout);
    function finish(error?: Error) {
      if (state === "closed") return;
      if (state === "saving") {
        disconnected = true;
        return; // The caller still holds the write lock until onSubmit settles.
      }
      clearTimeout(timer);
      const saved = state === "saved";
      state = "closed";
      try { peer?.close(); } catch { /* Office may have already closed it. */ }
      if (error && !saved) reject(error);
      else resolve(saved ? "submitted" : "cancelled");
    }
    const opened = (value: Peer) => {
      if (state === "closed") value.close();
      else peer = value;
    };
    async function handle(message: Message) {
      if (!peer || state === "closed") return;
      if (message.type === "ready") {
        if (state !== "opening") return;
        state = "loading";
        peer.send({ type: "load", id, draft });
        return;
      }
      if (message.id !== id) return;
      if (message.type === "loaded" && state === "loading") {
        clearTimeout(timer);
        state = "editing";
        return;
      }
      if (message.type === "done" && state === "saved") return finish();
      if (state !== "editing") return;
      if (message.type === "cancel") return finish();
      if (message.type !== "submit") return;
      state = "saving";
      try {
        // A child can request a write, but cannot change the parent's single-page scope.
        const { source, offset, sync, settings } = message.draft;
        await onSubmit({ source, offset, sync, settings, single: draft.single });
      } catch {
        state = "editing";
        if (disconnected) return finish(new Error("稿件回传失败。请检查原稿。"));
        peer.send({ type: "rejected", id });
        return;
      }
      state = "saved";
      if (disconnected) return finish();
      // Give the child a chance to clear any unsaved-changes prompt before closing.
      timer = setTimeout(finish, 500);
      peer.send({ type: "accepted", id });
    }
    const listener: Receiver = message => { handle(message).catch(finish); };
    try {
      if (office) {
        openOffice(url, opened, listener, finish);
      } else {
        const { availWidth, availHeight } = window.screen;
        const child = window.open(url.href, "_blank",
          `popup=yes,resizable=yes,width=${availWidth},height=${availHeight},left=0,top=0`);
        opened(browserPeer(child, true, listener, finish));
      }
    } catch (error) {
      finish(error instanceof Error ? error : new Error("无法打开写作窗口。"));
    }
  });
}

/** In Office, call after Office.onReady. All document access stays in the task pane. */
export function connectWriterWindow(
  office: boolean, onLoad: (draft: WriterDraft) => void
): Promise<WriterController> {
  return new Promise((resolve, reject) => {
    if (!isWriterWindow()) throw new Error("请从编辑器打开写作窗口。");
    const origin = window.location.origin;
    let peer: Peer;
    let id: string | undefined;
    let pending: { resolve(): void; reject(error: Error): void } | undefined;
    let retry: ReturnType<typeof setInterval> | undefined;
    let ended = false;
    let timer = setTimeout(() => close(new Error("未能连接原编辑器。请重新打开写作窗口。")), timeout);
    function close(error = new Error("原编辑器已关闭，请先导出 Markdown 备份。")) {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      clearInterval(retry);
      pending?.reject(error);
      if (!id) reject(error);
      peer?.close();
    }
    const controller: WriterController = {
      submit(value) {
        return new Promise((yes, no) => {
          if (!id || ended) throw new Error("连接已断开。请先导出 Markdown 备份。");
          if (pending) throw new Error("正在回传，请勿重复提交。");
          if (!validDraft(value)) throw new Error("稿件或光标位置无效。");
          pending = { resolve: yes, reject: no };
          timer = setTimeout(() => close(new Error("未收到确认。请先导出稿件，再检查原编辑器。")), timeout);
          try { peer.send({ type: "submit", id, draft: value }); } catch { close(); }
        });
      },
      cancel() {
        if (!id || pending || ended) return;
        try { peer.send({ type: "cancel", id }); } finally { close(); }
      },
    };
    const listener: Receiver = message => {
      if (ended || message.type === "ready") return;
      if (!id && message.type === "load") {
        try {
          onLoad(message.draft);
          peer.send({ type: "loaded", id: message.id });
        } catch { return close(new Error("写作窗口未能加载稿件。")); }
        clearTimeout(timer);
        clearInterval(retry);
        id = message.id;
        resolve(controller);
        return;
      }
      if (!id || id !== message.id || !pending) return;
      if (message.type === "rejected") {
        clearTimeout(timer);
        pending.reject(new Error("原编辑器未能接收稿件。请检查原窗口，再重试或导出 Markdown。"));
        pending = undefined;
      } else if (message.type === "accepted") {
        pending.resolve();
        pending = undefined;
        try { peer.send({ type: "done", id }); } finally { close(); }
      }
    };
    const ready = () => {
      if (!ended) {
        try { peer.send({ type: "ready" }); } catch { close(); }
      }
    };
    try {
      if (office) {
        const ui = Office.context.ui;
        peer = {
          send: message => ui.messageParent(encode(message), { targetOrigin: origin }),
          close: () => {}, // Only the task pane holds the Office.Dialog handle.
        };
        ui.addHandlerAsync(Office.EventType.DialogParentMessageReceived,
          event => receive(event.message, event.origin, origin, listener),
          result => {
            if (result.status !== Office.AsyncResultStatus.Succeeded) {
              return close(new Error("无法接收任务窗格消息。"));
            }
            // In a fast WebView the child can finish loading before the host
            // receives the displayDialogAsync callback and attaches handlers.
            if (ended) return;
            retry = setInterval(ready, 750);
            ready();
          });
      } else {
        peer = browserPeer(window.opener, false, listener, close);
        ready();
      }
    } catch { close(); }
  });
}
