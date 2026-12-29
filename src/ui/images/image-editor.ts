import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { imageWidth, withImageWidth } from "../../core/document/image-width";
import { readImageFile } from "./image-input";

export interface EditableImage {
  source: string;
  alt: string;
  rawAlt: string;
  src: string;
  title: string;
  suffix: string;
  open: string;
  close: string;
  beforeTitle: string;
  afterTitle: string;
}

// Lezer has already identified a Markdown Image and its destination. Work
// with its offsets rather than searching for ')' in balanced external URLs.
export function editableImage(source: string, start: number, end: number): EditableImage | undefined {
  if (source[start] === "<" && source[end - 1] === ">") { start++; end--; }
  const head = /^!\[(.*)\](\([ \t]*<?)$/.exec(source.slice(0, start));
  const tail = /^(>?)(?:([ \t]+["'(])(.*)(["')]))?([ \t]*\))$/.exec(source.slice(end));
  if (!head || !tail || head[2].endsWith("<") !== (tail[1] === ">")) return;
  if (tail[2] && (tail[2].endsWith("(") ? tail[4] !== ")" : !tail[2].endsWith(tail[4]))) return;
  return {
    source, rawAlt: head[1], src: source.slice(start, end), title: tail[3] ?? "", suffix: source.slice(end),
    alt: head[1].replace(/\\([\\[\]|])/g, "$1"),
    open: head[2], close: tail[1], beforeTitle: tail[2] ?? ' "', afterTitle: (tail[4] ?? '"') + tail[5],
  };
}

export function updateImage(image: EditableImage, alt: string, src: string, width?: number): string {
  const text = alt === image.alt ? image.rawAlt
    : alt.replace(/[\\[\]|]/g, "\\$&");
  const body = "![" + text + "]" + image.open + src;
  if (width === imageWidth(image.title)) return body + image.suffix;
  const title = withImageWidth(image.title, width);
  const tail = title ? image.beforeTitle + title + image.afterTitle : image.afterTitle.slice(1);
  return body + image.close + tail;
}

export function loadPreview(element: HTMLImageElement, src: string) {
  // Avoid sending referrers or cookies and use the same raster formats as
  // the attachment picker. Relative paths can be repaired via “替换图片”.
  element.draggable = false;
  element.referrerPolicy = "no-referrer";
  element.decoding = "async";
  if (/^https:\/\//i.test(src)) {
    let url: URL;
    try { url = new URL(src); } catch { return false; }
    if (url.username || url.password) return false;
    element.crossOrigin = "anonymous";
  } else if (!/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(src)) return false;
  element.src = src;
  return true;
}

export function openImageEditor(view: EditorView, from: number, image: EditableImage) {
  const { state } = view;
  if (state.readOnly || view.compositionStarted || document.querySelector("dialog[open]")) return;
  const to = from + image.source.length;
  if (state.sliceDoc(from, to) !== image.source) return;
  const dialog = document.createElement("dialog");
  dialog.id = "image-editor";
  dialog.setAttribute("aria-labelledby", "image-heading");
  dialog.innerHTML = '<form><header><h2 id="image-heading">编辑图片</h2>' +
    '<button type="button" data-close aria-label="关闭">×</button></header>' +
    '<div class="image-view"><img alt="图片预览"><span></span></div>' +
    '<input hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif">' +
    '<div class="image-info"><button type="button" data-replace>替换图片</button><output></output></div>' +
    '<label>替代文字<input type="text" name="alt" autocomplete="off"></label>' +
    '<label>显示宽度（px）<input type="number" name="width" min="1" max="16384" placeholder="自动" step="1"></label>' +
    '<small>等比缩放，保留原图。清空宽度可还原自动排版，成稿会按可用空间调整。</small>' +
    '<p role="alert" hidden></p><div class="dialog-actions">' +
    '<button type="button" data-delete>移除</button><button type="button" data-close>取消</button>' +
    '<button class="primary" type="submit">应用</button></div></form>';

  const form = dialog.querySelector("form")!;
  const alt = form.querySelector<HTMLInputElement>("[name=alt]")!;
  const width = form.querySelector<HTMLInputElement>("[name=width]")!;
  const file = form.querySelector<HTMLInputElement>("[type=file]")!;
  const replace = form.querySelector<HTMLButtonElement>("[data-replace]")!;
  const save = form.querySelector<HTMLButtonElement>("[type=submit]")!;
  const remove = form.querySelector<HTMLButtonElement>("[data-delete]")!;
  const preview = form.querySelector("img")!;
  const info = form.querySelector("output")!;
  const failure = form.querySelector("span")!;
  const error = form.querySelector("p")!;
  let src = image.src;
  alt.value = image.alt;
  width.value = String(imageWidth(image.title) ?? "");
  function resize() {
    preview.style.width = width.value && width.validity.valid ? width.value + "px" : "";
  }
  width.oninput = resize;
  function paint() {
    preview.hidden = false;
    failure.textContent = "";
    info.textContent = "";
    preview.onload = () => { info.textContent = preview.naturalWidth + " × " + preview.naturalHeight + " px"; };
    const failed = () => { preview.hidden = true; failure.textContent = "预览不可用，可替换图片"; };
    preview.onerror = failed;
    if (!loadPreview(preview, src)) failed();
    resize();
  }
  replace.onclick = () => file.click();
  file.onchange = async () => {
    const next = file.files?.[0];
    if (!next) return;
    file.value = "";
    error.hidden = true;
    replace.disabled = save.disabled = remove.disabled = true;
    try {
      const result = await readImageFile(next);
      if (!dialog.open) return;
      src = result.url;
      paint();
    } catch (e) {
      error.textContent = e instanceof Error ? e.message : "替换图片失败。";
      error.hidden = false;
    } finally {
      replace.disabled = save.disabled = remove.disabled = false;
    }
  };
  function commit(insert: string) {
    if (!dialog.open || save.disabled) return;
    if (state.doc !== view.state.doc || view.state.readOnly || view.compositionStarted) {
      error.textContent = "稿件已变化，请关闭窗口后重新选择图片。";
      error.hidden = false;
      return;
    }
    if (insert !== image.source) {
      view.dispatch({
        changes: { from, to, insert }, selection: { anchor: from + insert.length },
        scrollIntoView: true, userEvent: "input.image", annotations: isolateHistory.of("full"),
      });
    }
    dialog.close();
  }
  form.onsubmit = event => {
    event.preventDefault();
    commit(updateImage(image, alt.value, src, width.value ? width.valueAsNumber : undefined));
  };
  remove.onclick = () => commit("");
  for (const button of form.querySelectorAll<HTMLButtonElement>("[data-close]")) button.onclick = () => dialog.close();
  dialog.onclose = () => {
    dialog.remove();
    if (!view.state.readOnly && !document.querySelector("dialog[open]")) view.focus();
  };
  document.body.append(dialog);
  dialog.showModal();
  paint();
}
