import { activeSection, parseSlideSections, type SlideSection } from "../core/document/sections";
import { derivePages } from "../core/document/document-references";

export function createSlideNavigator(
  jump: (offset: number) => void,
  preview: (source: string, switched: boolean) => void,
) {
  const previous = document.querySelector<HTMLButtonElement>("#previous")!;
  const next = document.querySelector<HTMLButtonElement>("#next")!;
  const picker = document.querySelector<HTMLSelectElement>("#page-jump")!;
  const label = document.getElementById("page-title")!;
  const count = document.getElementById("page-count")!;
  const contents = document.getElementById("proof-index")!;
  let pages = parseSlideSections("");
  let display = pages;
  let index = -1;
  let caret = 0;

  function move(offset: number, edited = false) {
    caret = offset;
    const page = activeSection(pages, caret);
    const switched = page.index !== index;
    if (!edited && !switched) return;
    index = page.index;
    if (switched || !contents.childElementCount || edited) {
      const start = Math.min(Math.max(0, index - 2), Math.max(0, pages.length - 5));
      const nearby = pages.slice(start, start + 5);
      const key = JSON.stringify([index, nearby.map(p => p.title), pages.length]);
      if (contents.dataset.key !== key) {
        contents.dataset.key = key;
        contents.hidden = pages.length < 2;
        contents.replaceChildren(...nearby.map(({ index: n, title }) => {
          const button = document.createElement("button");
          button.textContent = title;
          button.dataset.page = String(n + 1).padStart(2, "0");
          if (n === index) button.setAttribute("aria-current", "page");
          button.onclick = () => jump(pages[n].startOffset);
          return button;
        }));
      }
    }
    previous.disabled = index === 0;
    next.disabled = index === pages.length - 1;
    picker.selectedIndex = index;
    count.textContent = (index + 1) + " / " + pages.length;
    label.textContent = page.title;
    preview(display[index].source, switched);
  }

  function update(sections: SlideSection[], offset: number) {
    const before = pages;
    pages = sections;
    display = derivePages(pages);
    if (picker.length !== pages.length || pages.some((p, i) => before[i]?.title !== p.title)) {
      picker.replaceChildren(...pages.map(page => new Option((page.index + 1) + "  " + page.title)));
    }
    move(offset, true);
  }

  previous.onclick = () => jump(pages[index - 1].startOffset);
  next.onclick = () => jump(pages[index + 1].startOffset);
  picker.onchange = () => jump(pages[picker.selectedIndex].startOffset);
  update(pages, 0);

  return {
    move, update,
    offset: () => caret,
    source: () => pages[index].source,
    count: () => pages.length,
  };
}
