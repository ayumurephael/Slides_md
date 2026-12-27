import { connectWriterWindow, isWriterWindow, openWriterWindow, type WriterDraft } from "./writer-window";

const origin = "https://localhost:3000";
const draft = { source: "未公开的稿件", offset: 2, single: true };
const revision = { source: "更新后的稿件", offset: 3, single: false, sync: true, settings: '{"layout":"blank"}' };
const savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

function setWindow(value: unknown) {
  Object.defineProperty(globalThis, "window", { value, configurable: true });
}

function page(writer: boolean) {
  const url = new URL("/taskpane.html" + (writer ? "?writer=1" : "?debug=1#test"), origin);
  return {
    location: url, screen: { availWidth: 1680, availHeight: 1000 }, closed: false,
    close: jest.fn(), open: jest.fn(), postMessage: jest.fn(),
    addEventListener: jest.fn(), removeEventListener: jest.fn(),
  };
}

function browser() {
  const parent = page(false);
  const child = { ...page(true), opener: parent };
  parent.open.mockReturnValue(child);
  child.postMessage.mockImplementation((data, to) => {
    if (to === origin) child.addEventListener.mock.calls[0][1]({ data, origin, source: parent });
  });
  parent.postMessage.mockImplementation((data, to) => {
    if (to === origin) parent.addEventListener.mock.calls[0][1]({ data, origin, source: child });
  });
  setWindow(parent);
  return { parent, child };
}

function office() {
  const handlers = new Map<string, (arg: unknown) => void>();
  const dialog = {
    addEventHandler: (name: string, callback: (arg: unknown) => void) => handlers.set(name, callback),
    close: jest.fn(),
    messageChild: jest.fn((message: string) => handlers.get("fromParent")?.({ origin, message })),
  };
  const ui = {
    displayDialogAsync: jest.fn((_url, _opts, done) => done({ status: "ok", value: dialog })),
    addHandlerAsync: jest.fn((name, callback, done) => {
      handlers.set(name, callback);
      done({ status: "ok" });
    }),
    messageParent: jest.fn((message: string) => handlers.get("fromChild")?.({ origin, message })),
  };
  const requirements = { isSetSupported: jest.fn(() => true) };
  Object.assign(globalThis, { Office: {
    context: { ui, requirements }, AsyncResultStatus: { Succeeded: "ok" },
    EventType: { DialogMessageReceived: "fromChild", DialogEventReceived: "event", DialogParentMessageReceived: "fromParent" },
  } });
  setWindow(page(false));
  return { handlers, dialog, ui, requirements };
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => {
  jest.useRealTimers();
  if (savedWindow) Object.defineProperty(globalThis, "window", savedWindow);
  else Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "Office");
});

test("the browser writer receives a copy and only an explicit submit updates the parent", async () => {
  const { parent, child } = browser();
  const submit = jest.fn(async (_draft: WriterDraft) => {});
  const result = openWriterWindow(draft, false, submit);
  expect(isWriterWindow()).toBe(false);
  expect(parent.open).toHaveBeenCalledWith(origin + "/taskpane.html?writer=1", "_blank", expect.stringContaining("resizable=yes"));
  setWindow(child);
  expect(isWriterWindow()).toBe(true);
  const load = jest.fn();
  const writer = await connectWriterWindow(false, load);
  expect(load).toHaveBeenCalledWith(draft);
  expect(submit).not.toHaveBeenCalled();
  await writer.submit(revision);
  expect(await result).toBe("submitted");
  expect(submit).toHaveBeenCalledWith({ ...revision, single: true });
  expect(child.close).toHaveBeenCalledTimes(1);
  expect(parent.removeEventListener).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

test("origin, window identity, session, message and cursor validation precede any write", async () => {
  const { parent, child } = browser();
  const submit = jest.fn();
  const result = openWriterWindow(draft, false, submit);
  setWindow(child);
  const writer = await connectWriterWindow(false, jest.fn());
  const reply = JSON.parse(child.postMessage.mock.calls[0][0]);
  const message = { ...reply, type: "submit", draft: revision };
  const event = { data: JSON.stringify(message), origin, source: child };
  const handle = parent.addEventListener.mock.calls[0][1];
  handle({ ...event, source: parent });
  handle({ ...event, origin: "https://other.test" });
  handle({ ...event, data: "{" });
  handle({ ...event, data: JSON.stringify({ ...message, id: "wrong" }) });
  handle({ ...event, data: JSON.stringify({ ...message, draft: { source: "", offset: 1 } }) });
  handle({ ...event, data: JSON.stringify({ ...message, draft: { ...revision, settings: "a".repeat(2049) } }) });
  handle({ ...event, data: JSON.stringify({ ...message, draft: { ...revision, settings: [] } }) });
  expect(submit).not.toHaveBeenCalled();
  writer.cancel();
  expect(await result).toBe("cancelled");
  expect(submit).not.toHaveBeenCalled();
});

test("closing a browser popup before returning or blocking it does not touch the original", async () => {
  const { parent, child } = browser();
  const submit = jest.fn();
  const result = openWriterWindow(draft, false, submit);
  child.closed = true;
  jest.advanceTimersByTime(500);
  expect(await result).toBe("cancelled");
  parent.open.mockReturnValue(null);
  await expect(openWriterWindow(draft, false, submit)).rejects.toThrow("允许本站弹出");
  expect(submit).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});

test("a failed return leaves the editor available and does not replay a duplicate submit", async () => {
  const { child } = browser();
  const submit = jest.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue(undefined);
  const result = openWriterWindow(draft, false, submit);
  setWindow(child);
  const writer = await connectWriterWindow(false, jest.fn());
  const first = writer.submit(revision);
  await expect(writer.submit(revision)).rejects.toThrow("重复提交");
  await expect(first).rejects.toThrow("重试");
  expect(child.close).not.toHaveBeenCalled();
  await writer.submit(revision);
  await expect(result).resolves.toBe("submitted");
  expect(submit).toHaveBeenCalledTimes(2);
});

test("Office opens a full-size independent dialog and restricts both directions to the task pane origin", async () => {
  const { ui, dialog, handlers } = office();
  const submit = jest.fn();
  const result = openWriterWindow(draft, true, submit);
  expect(ui.displayDialogAsync).toHaveBeenCalledWith(origin + "/taskpane.html?writer=1&office=1",
    { width: 100, height: 100, displayInIframe: false }, expect.any(Function));
  handlers.get("fromChild")!({ origin: "https://example.org", message: JSON.stringify({ protocol: "slides-md.writer.v1", type: "ready" }) });
  expect(dialog.messageChild).not.toHaveBeenCalled();
  setWindow(page(true));
  const writer = await connectWriterWindow(true, jest.fn());
  await writer.submit(revision);
  await expect(result).resolves.toBe("submitted");
  expect(ui.messageParent).toHaveBeenCalledWith(expect.any(String), { targetOrigin: origin });
  expect(dialog.messageChild).toHaveBeenCalledWith(expect.any(String), { targetOrigin: origin });
  expect(dialog.close).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledTimes(1);
});

test("Office close and startup timeout leave the original unchanged", async () => {
  const host = office();
  const submit = jest.fn();
  const cancelled = openWriterWindow(draft, true, submit);
  host.handlers.get("event")!({ error: 12006 });
  await expect(cancelled).resolves.toBe("cancelled");
  const late = openWriterWindow(draft, true, submit);
  jest.advanceTimersByTime(31_000);
  await expect(late).rejects.toThrow("超时");
  expect(submit).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});

test("an Office host without secure dialog support never opens a browser window", async () => {
  const { requirements, ui } = office();
  requirements.isSetSupported.mockReturnValue(false);
  await expect(openWriterWindow(draft, true, jest.fn())).rejects.toThrow("对话框支持");
  expect(ui.displayDialogAsync).not.toHaveBeenCalled();
  expect(window.open).not.toHaveBeenCalled();
});
