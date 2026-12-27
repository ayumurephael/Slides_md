import type { EditorView } from "@codemirror/view";
import { pageSelectionWarning, formatSelection, linkSelection, type FormatAction } from "./format-actions";
import "./insert-menu.css";

const commands: [FormatAction | "link" | "image", string, string, string?][] = [
  ["bold", "加粗", "B", "Ctrl+B"], ["italic", "斜体", "I", "Ctrl+I"],
  ["underline", "下划线", "U"], ["mark", "高亮", "Aa"],
  ["strike", "删除线", "S"], ["code", "行内代码", "<>"],
  ["link", "链接", "↗", "Ctrl+K"], ["image", "本地图片", "▧"],
  ["formula", "行内公式", "ƒ"], ["math", "独立公式", "∑"],
  ["table", "表格", "⊞"], ["task", "任务列表", "☑"],
  ["quote", "引用", "❝"], ["fence", "代码块", "{ }"],
  ["footnote", "脚注", "¹"],
];

export function createInsertMenu(view: EditorView, pickImage: () => void) {
  const trigger = document.querySelector<HTMLButtonElement>("#insert-button")!;
  const dialog = document.createElement("dialog");
  dialog.id = "insert-dialog";
  dialog.setAttribute("aria-labelledby", "insert-heading");
  dialog.innerHTML =
    '<header><h2 id="insert-heading">插入与格式</h2><button type="button" aria-label="关闭">✕</button></header>' +
    '<div class="insert-list"></div>' +
    '<small>可直接粘贴截图、拖入本地图片或从 Excel 复制单元格。单张图片最多 8 MiB，原图将嵌入稿件。</small>' +
    '<form hidden><label>显示文字<input id="insert-link-label" autocomplete="off"></label>' +
    '<label>链接地址<input id="insert-link-url" type="url" placeholder="https://" autocomplete="off" required></label>' +
    '<small>支持 HTTPS、HTTP 和 mailto 邮件链接。</small>' +
    '<div class="dialog-actions"><button type="button">取消</button><button type="submit" class="primary">插入链接</button></div></form>';
  const list = dialog.querySelector<HTMLElement>(".insert-list")!;
  const heading = dialog.querySelector("h2")!;
  const help = dialog.querySelector("small")!;
  const form = dialog.querySelector("form")!;
  const label = form.querySelector<HTMLInputElement>("#insert-link-label")!;
  const url = form.querySelector<HTMLInputElement>("#insert-link-url")!;
  document.body.append(dialog);
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-controls", dialog.id);
  const allowed = () => !view.state.readOnly && !view.compositionStarted;
  function open(link: boolean) {
    if (!allowed()) return;
    const warning = pageSelectionWarning(view.state);
    if (warning) {
      view.dispatch(warning);
      view.focus();
      return;
    }
    list.hidden = help.hidden = link;
    form.hidden = !link;
    heading.textContent = link ? "插入链接" : "插入与格式";
    if (!dialog.open) dialog.showModal();
    if (link) {
      const { from, to } = view.state.selection.main;
      const text = view.state.sliceDoc(from, to);
      label.value = text;
      url.value = /^(?:https?:\/\/|mailto:)/i.test(text) ? text : "";
      url.setCustomValidity("");
      url.focus();
      url.select();
    } else list.querySelector("button")!.focus();
  }
  trigger.onclick = () => open(false);
  dialog.onclose = () => { if (allowed()) view.focus(); };
  for (const close of dialog.querySelectorAll('button[type="button"]')) {
    close.addEventListener("click", () => dialog.close());
  }
  for (const [action, title, symbol, shortcut] of commands) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.insert = action;
    button.setAttribute("aria-label", title);
    const icon = document.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = symbol;
    button.append(icon, title);
    if (shortcut) {
      const key = document.createElement("kbd");
      key.textContent = shortcut;
      button.append(key);
    }
    button.onclick = () => {
      if (!allowed()) return;
      if (action === "link") return open(true);
      dialog.close();
      if (action === "image") pickImage();
      else view.dispatch(formatSelection(view.state, action));
    };
    list.append(button);
  }
  url.oninput = () => url.setCustomValidity("");
  form.onsubmit = event => {
    event.preventDefault();
    if (!allowed()) return;
    const spec = linkSelection(view.state, label.value, url.value);
    if (!spec) {
      url.setCustomValidity("请输入完整的网页或电子邮件地址，请勿包含账号密码。");
      url.reportValidity();
      return;
    }
    dialog.close();
    view.dispatch(spec);
  };
  return { link: () => open(true) };
}
