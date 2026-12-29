import { isolateHistory } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { decodeImage } from "../../core/media/media";
import { tableCursor } from "../tables/table-model";

const supported = /^image\/(png|jpeg|webp|gif)$/i;
const limit = 8 * 1024 * 1024;

export async function readImageFile(file: File): Promise<{ alt: string; url: string }> {
  if (!supported.test(file.type)) throw new Error("请选择 PNG、JPEG、WebP 或 GIF 图片。");
  if (file.size > limit) throw new Error("单张图片超过 8 MiB，请压缩后重试。");
  const image = await decodeImage(file);
  const { naturalWidth: width, naturalHeight: height } = image;
  if (width * height > 32 * 1024 * 1024 || Math.max(width, height) > 16384) {
    throw new Error("图片像素尺寸过大，请缩小后重试。");
  }
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onabort = reader.onerror = () => reject(new Error("无法读取本地图片。"));
    reader.readAsDataURL(file);
  });
  const alt = file.name.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N} .()-]/gu, " ").trim().slice(0, 80);
  return { alt: alt && alt !== "image" ? alt : "图片", url };
}

function status(message: string, kind: string) {
  const bar = document.getElementById("status-bar");
  if (bar) {
    bar.textContent = message;
    bar.dataset.kind = kind;
  }
}

export function localImages() {
  let reading = false;
  async function insert(view: EditorView, files: File[], dropAt?: number) {
    if (reading || !files.length || view.state.readOnly || view.compositionStarted) return;
    const { state } = view;
    const position = dropAt ?? state.selection.main.head;
    const inline = dropAt === undefined && !!tableCursor(state);
    reading = true;
    status("正在读取本地图片…", "progress");
    try {
      const images = [];
      for (const file of files) {
        const { alt, url } = await readImageFile(file);
        images.push("![" + alt + "](" + url + ")");
      }
      // Neither a file read nor a clipboard decode may edit a replacement
      // document, write through an Office lock, or interrupt an IME session.
      if (view.state.doc !== state.doc || view.state.readOnly || view.compositionStarted) {
        throw new Error("文稿状态已变化。图片未插入，请重试。");
      }
      const line = state.doc.lineAt(position);
      const before = inline || position === 0 ? "" : line.from === position ? "\n" : "\n\n";
      const after = inline ? "" : line.to === position && position !== state.doc.length ? "\n" : "\n\n";
      const text = before + images.join(inline ? " " : "\n\n") + after;
      view.dispatch({
        changes: { from: position, insert: text }, selection: { anchor: position + text.length },
        scrollIntoView: true, userEvent: "input.image", annotations: isolateHistory.of("full"),
      });
      view.focus();
      const large = files.reduce((size, file) => size + file.size, 0) > 1024 * 1024;
      status("已嵌入 " + images.length + " 张图片。" +
        (large ? "大图可能影响 PPT 保存，建议同时导出 Markdown 备份。" : ""), large ? "" : "success");
    } catch (error) {
      status(error instanceof Error ? error.message : "本地图片读取失败。", "error");
    } finally {
      reading = false;
    }
  }

  const paste = EditorView.domEventHandlers({
    paste(event, view) {
      const files = Array.from(event.clipboardData?.files ?? []).filter(file => file.type.startsWith("image/"));
      if (!files.length || view.compositionStarted) return false;
      event.preventDefault();
      void insert(view, files);
      return true;
    },
  });
  function attach(view: EditorView) {
    const picker = document.createElement("input");
    picker.id = "insert-image-file";
    picker.hidden = true;
    picker.type = "file";
    picker.multiple = true;
    picker.accept = "image/png,image/jpeg,image/webp,image/gif";
    document.body.append(picker);
    picker.onchange = () => {
      const files = Array.from(picker.files ?? []);
      picker.value = "";
      void insert(view, files);
    };
    // The empty-document welcome layer sits above the editable element.
    const target = view.dom.closest("#editor-container") ?? view.dom;
    target.addEventListener("dragover", event => {
      const data = (event as DragEvent).dataTransfer;
      if (!data?.types.includes("Files")) return;
      event.preventDefault();
      data.dropEffect = view.state.readOnly ? "none" : "copy";
    }, true);
    target.addEventListener("drop", event => {
      const { dataTransfer, clientX, clientY } = event as DragEvent;
      if (!dataTransfer?.files.length) return;
      event.preventDefault();
      event.stopPropagation();
      const at = view.posAtCoords({ x: clientX, y: clientY }) ?? view.state.selection.main.head;
      void insert(view, Array.from(dataTransfer.files), at);
    }, true);
    return () => picker.click();
  }
  return { paste, attach };
}
