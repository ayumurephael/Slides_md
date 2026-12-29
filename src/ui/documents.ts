import type { Diagnostic } from "../core/document/validation";
import type { TargetChoice, TargetDecision } from "../core/sync/write-plan";

interface Review {
  issues?: Diagnostic[];
  locate?: (offset: number) => void;
  alternative?: string;
}

/** Always focus cancel. An issue jump closes the dialog without approving the change. */
function prompt(title: string, details: string, accept: string, review: Review = {}): Promise<string> {
  const dialog = document.querySelector<HTMLDialogElement>("#prompt-dialog")!;
  const primary = document.querySelector<HTMLButtonElement>("#prompt-accept")!;
  const other = document.querySelector<HTMLButtonElement>("#prompt-other")!;
  const list = document.getElementById("prompt-locations")!;
  document.getElementById("prompt-title")!.textContent = title;
  document.getElementById("prompt-details")!.textContent = details;
  document.getElementById("prompt-details")!.scrollTop = 0;
  primary.textContent = accept;
  primary.hidden = !!review.issues?.some(issue => issue.blocking);
  other.hidden = !review.alternative;
  other.textContent = review.alternative || "";
  list.hidden = !review.issues?.length;
  list.replaceChildren();
  for (const issue of review.issues ?? []) {
    const offset = issue.offset;
    const link = offset !== undefined && review.locate;
    const node = document.createElement(link ? "button" : "div");
    node.dataset.blocking = String(issue.blocking);
    node.textContent = "第 " + issue.page + " 页" + (issue.line ? " · 行 " + issue.line : "") +
      "　" + issue.message + (link ? " ↗" : "");
    if (link) node.onclick = () => { dialog.close("cancel"); link(offset); };
    list.append(node);
  }
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener("close", () => {
      list.replaceChildren();
      resolve(dialog.returnValue);
    }, { once: true });
  });
}

export async function confirmAction(title: string, details: string, accept = "确认写入", review?: Review) {
  return await prompt(title, details, accept, review) === "accept" && !review?.issues?.some(i => i.blocking);
}

export async function resolveTarget(choice: TargetChoice): Promise<TargetDecision> {
  const { source, associated, selected } = choice;
  const answer = await prompt("所选幻灯片已更改", [
    "稿件来源　" + source,
    associated ? "原关联页　" + associated : "没有可确认的原关联页。",
    "当前选区　" + selected,
    "复制到所选页将替换该页已有的插件内容和已存源码。手工对象会保留。",
  ].join("\n"), associated ? "更新关联页" : "复制到所选页",
  { alternative: associated ? "复制到所选页" : undefined });
  if (answer === "accept") return associated ? "associated" : "selected";
  return answer === "other" && associated ? "selected" : "cancel";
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
