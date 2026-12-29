import { activeSection, frontMatter, parseSlideSections } from "../core/document/sections";
import { editPageOrder, type PageEdit } from "../core/document/page-order";
import { parseMarkdown } from "../core/document/markdown-parser";
import "./outline.css";

type Manuscript = { source: string; offset: number; single: boolean };
function button(text: string, title: string, run: () => void) {
  const control = document.createElement("button");
  control.textContent = text;
  control.title = title;
  control.setAttribute("aria-label", title);
  control.onclick = run;
  return control;
}

export function createOutline(
  current: () => Manuscript, jump: (offset: number) => void,
  replace: (source: string, offset: number) => void,
) {
  const dialog = document.querySelector<HTMLDialogElement>("#outline-dialog")!;
  const search = dialog.querySelector("input")!;
  const list = dialog.querySelector("ol")!;
  const feedback = dialog.querySelector("small")!;
  const opener = document.getElementById("outline")!;
  function show() {
    const { source, offset, single } = current();
    const pages = parseSlideSections(source);
    const active = activeSection(pages, offset).index;
    function stale() {
      const now = current();
      if (source === now.source && single === now.single) return false;
      feedback.textContent = "稿件已改变，请重新打开大纲。";
      return true;
    }
    function navigate(to: number) {
      if (stale()) return;
      dialog.close();
      jump(to);
    }
    function edit(index: number, action: PageEdit) {
      try {
        if (stale()) return;
        const result = editPageOrder(source, index, action);
        dialog.close();
        replace(result.source, result.offset);
      } catch (error) {
        if (error instanceof Error) feedback.textContent = error.message;
      }
    }
    search.value = "";
    feedback.textContent = single ? "单页模式仅支持跳转。" : "调整稿件页序后可撤销。同步前可在 PowerPoint 核对变更。";
    const rows = pages.map(({ title, index, source, startOffset }) => {
      const li = document.createElement("li");
      if (index === active) li.setAttribute("aria-current", "page");
      const main = button(title, "跳到第 " + (index + 1) + " 页 " + title, () => navigate(startOffset));
      main.dataset.page = String(index + 1).padStart(2, "0");
      li.append(main);
      if (!single) {
        const up = button("↑", "上移第 " + (index + 1) + " 页", () => edit(index, "up"));
        const down = button("↓", "下移第 " + (index + 1) + " 页", () => edit(index, "down"));
        up.disabled = !index;
        down.disabled = index === pages.length - 1;
        li.append(up, down, button("复制", "复制第 " + (index + 1) + " 页", () => edit(index, "copy")));
      }
      if (/^#{1,6} /m.test(source)) {
        const skip = index === 0 ? frontMatter(source).length : 0;
        const body = source.slice(skip);
        const tokens = parseMarkdown(body);
        const starts = [skip];
        for (const match of body.matchAll(/\n/g)) starts.push(match.index! + 1 + skip);
        let first = true;
        for (const [i, token] of tokens.entries()) {
          if (token.type !== "heading_open" || !token.map) continue;
          const text = tokens[i + 1]?.content;
          if (!text) continue;
          if (first) {
            first = false;
            if (text === title) continue;
          }
          const pos = startOffset + starts[token.map[0]];
          const sub = button(text, text, () => navigate(pos));
          sub.className = "outline-sub";
          li.append(sub);
        }
      }
      return li;
    });
    list.replaceChildren(...rows);
    search.oninput = () => {
      const needle = search.value.toLocaleLowerCase().trim();
      rows.forEach((row, i) => {
        row.hidden = !!needle && String(i + 1) !== needle && !pages[i].source.toLocaleLowerCase().includes(needle);
      });
      feedback.textContent = "找到 " + rows.filter(row => !row.hidden).length + " / " + rows.length + " 页";
    };
    search.onkeydown = event => {
      if (event.isComposing || event.key !== "Enter") return;
      event.preventDefault();
      rows.find(row => !row.hidden)?.querySelector("button")?.click();
    };
    dialog.showModal();
    rows[active]?.scrollIntoView({ block: "nearest" });
    search.focus();
  }
  opener.onclick = show;
  document.addEventListener("keydown", event => {
    if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.key.toLowerCase() !== "o" ||
      event.isComposing || document.querySelector("dialog[open]") || opener.closest("[inert]")) return;
    event.preventDefault();
    show();
  }, true);
}
