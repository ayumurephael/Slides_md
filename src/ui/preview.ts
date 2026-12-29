import { renderMarkdownHTML } from "../core/document/markdown-parser";
import { getFontState, getRenderOptions, updateFontState } from "../fonts/font-manager";
import { slideTheme } from "../core/layout/slide-theme";
import { enhanceMathPreview } from "../core/media/math-preview";
import { buildSlideHTML } from "../core/export/html-export";
import { pageSize } from "../core/sync/workspace";
import { powerpoint } from "../office/powerpoint";
import { isWriterWindow } from "../office/writer-window";
import type { PageSize } from "../office/contract";

export function createPreview() {
  const root = document.getElementById("md-preview")!;
  const container = document.getElementById("preview-container")!;
  const empty = document.getElementById("welcome")!;
  const ratio = document.getElementById("page-ratio")!;
  const proof = document.getElementById("proof")!;
  const page = document.getElementById("proof-page")!;
  const content = document.getElementById("proof-content")!;
  const caption = document.getElementById("proof-caption")!;
  const presets = document.querySelectorAll<HTMLButtonElement>("#proof-controls [data-theme]");
  const expand = document.querySelector<HTMLButtonElement>("#proof-expand")!;
  const zoom = document.querySelector<HTMLDialogElement>("#zoom-dialog")!;
  const large = document.getElementById("zoom-page")!;
  const toggles = document.querySelectorAll<HTMLButtonElement>("button[data-proof]");
  let slideMode = false;
  let source = "";
  let pageWidth = 0;
  let pending = false;
  let active: AbortController | undefined;
  let timer: number | undefined;

  function style() {
    const options = getRenderOptions();
    for (const preset of presets) preset.setAttribute("aria-pressed", String(preset.dataset.theme === options.theme));
    document.getElementById("md-editor")!.style.setProperty("--writing-size", getFontState().editorSize + "px");
    page.style.backgroundColor = slideTheme(options).paper;
    window.dispatchEvent(new Event("slides-md:style"));
    root.style.fontFamily = options.fontFamily + ", var(--serif)";
    root.style.color = options.fontColor;
    // This is a readable content preview, not a physical-size PowerPoint canvas.
    root.style.fontSize = getFontState().editorSize + "px";
    root.style.setProperty("--code-font", '"' + options.codeFontFamily + '", monospace');
    ratio.textContent = options.pageFormat === "wide" ? "16:9" :
      options.pageFormat === "standard" ? "4:3" : "自动比例";
    if (source) update(source, true);
  }

  for (const preset of presets) {
    preset.onclick = () => {
      const theme = preset.dataset.theme;
      if (theme === "journal" || theme === "industry" || theme === "minimal") {
        updateFontState({ theme }, !isWriterWindow());
        style();
      }
    };
  }
  function fitZoom() {
    if (!zoom.open || !pageWidth) return;
    const height = parseFloat(content.style.height);
    const scale = Math.min(large.clientWidth / pageWidth, (window.innerHeight - 128) / height);
    large.style.height = height * scale + "px";
    const copy = large.firstElementChild as HTMLElement;
    copy.style.transform = "scale(" + scale + ")";
    copy.style.left = (large.clientWidth - pageWidth * scale) / 2 + "px";
  }
  expand.onclick = () => {
    const copy = content.cloneNode(true) as HTMLElement;
    copy.id = "zoom-content";
    large.replaceChildren(copy);
    zoom.showModal();
    fitZoom();
  };
  window.addEventListener("resize", fitZoom);
  zoom.onclose = () => large.replaceChildren();

  function fit(width: number) {
    if (width && pageWidth) content.style.transform = "scale(" + width / pageWidth + ")";
  }

  function setPageSize({ width, height }: PageSize) {
    pageWidth = width;
    page.style.aspectRatio = width + " / " + height;
    content.style.width = width + "px";
    content.style.height = height + "px";
    fit(page.getBoundingClientRect().width);
  }

  // At most one layout runs at a time. The only queued job is the most
  // recent debounced page, including when a narrow or focused view hides it.
  async function paintSlide() {
    if (!pending || active || !page.clientWidth) return;
    pending = false;
    active = new AbortController();
    const { signal } = active;
    try {
      const options = getRenderOptions();
      const auto = !options.pageFormat || options.pageFormat === "auto";
      let detected: PageSize | null = null;
      if (auto && !isWriterWindow() && typeof PowerPoint !== "undefined") {
        detected = await powerpoint.pageSize().catch(() => null);
        if (signal.aborted) return;
      }
      const size = pageSize(options, detected);
      const result = await buildSlideHTML(source, options, size, signal);
      if (signal.aborted) return;
      setPageSize(size);
      // Only escaped drawing primitives from the HTML exporter enter this
      // surface. SVG remains an image, never a subtree of the task pane.
      content.innerHTML = result.html;
      expand.disabled = false;
      const format = detected ? "按 PowerPoint 页面尺寸" :
        auto ? "未读取到页面尺寸，按 16:9 预览" : options.pageFormat === "standard" ? "4:3" : "16:9";
      caption.textContent = [format, ...result.warnings].join(" · ");
    } catch (error) {
      if (signal.aborted) return;
      content.replaceChildren();
      caption.textContent = "无法生成幻灯片预览。" +
        (error instanceof Error ? error.message : "请检查排版或切回内容预览。");
    } finally {
      active = undefined;
      if (!signal.aborted) proof.removeAttribute("aria-busy");
      if (pending) void paintSlide();
    }
  }

  new ResizeObserver(([entry]) => {
    fit(entry.contentRect.width);
    if (pending && entry.contentRect.width) void paintSlide();
  }).observe(page);

  function update(next: string, switched: boolean) {
    source = next;
    clearTimeout(timer);
    active?.abort();
    pending = false;
    if (switched) container.scrollTop = 0;
    const blank = !source.trim();
    expand.disabled = true;
    empty.hidden = !blank;
    root.hidden = blank || slideMode;
    proof.hidden = blank || !slideMode;
    if (root.hidden) root.replaceChildren();
    if (proof.hidden || switched) {
      content.replaceChildren();
      caption.textContent = "";
      proof.removeAttribute("aria-busy");
    }
    if (blank) return;
    if (slideMode) {
      if (!pageWidth || switched) setPageSize(pageSize(getRenderOptions()));
      proof.setAttribute("aria-busy", "true");
      caption.textContent = "正在排版…";
      const schedule = () => { pending = true; void paintSlide(); };
      if (switched) schedule();
      else timer = window.setTimeout(schedule, 320);
      return;
    }
    function paint() {
      try {
        // Only the HTML serializer for the escaped, typed slide model may render here.
        root.innerHTML = renderMarkdownHTML(source);
        void enhanceMathPreview(root);
      } catch {
        root.textContent = "无法预览此页。请检查 Markdown 和公式语法。";
      }
    }
    if (switched) paint();
    else timer = window.setTimeout(paint, 160);
  }

  for (const toggle of toggles) {
    toggle.onclick = () => {
      slideMode = !slideMode;
      for (const button of toggles) {
        button.setAttribute("aria-pressed", String(slideMode));
        button.title = slideMode ? "切回内容预览" : "按幻灯片比例查看排版";
      }
      container.setAttribute("aria-label", slideMode ? "当前页幻灯片预览" : "当前页内容预览");
      update(source, true);
    };
  }
  window.addEventListener("online", () => {
    if (slideMode && source.trim()) update(source, false);
  });

  style();
  return { update, style };
}
