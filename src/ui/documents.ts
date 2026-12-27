/** All replacements use one prompt. A cancelled import leaves the document unchanged. */
export function confirmAction(title: string, details: string, accept = "确认写入"): Promise<boolean> {
  const dialog = document.querySelector<HTMLDialogElement>("#prompt-dialog")!;
  document.getElementById("prompt-title")!.textContent = title;
  document.getElementById("prompt-details")!.textContent = details;
  document.getElementById("prompt-accept")!.textContent = accept;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "accept"), { once: true });
  });
}

export async function readMarkdown(file: File): Promise<string> {
  try {
    const data = await file.arrayBuffer();
    const source = new TextDecoder("utf-8", { fatal: true }).decode(data);
    if (source.includes("\0")) throw new Error();
    return source;
  } catch {
    throw new Error("无法读取文件。请选择 UTF-8 编码的 Markdown 或 LaTeX 文本文件。");
  }
}

export function downloadMarkdown(source: string) {
  const blob = new Blob([source], { type: "text/markdown;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "Slides-MD.md";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}
