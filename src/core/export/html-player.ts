import type { PageSize } from "../../office/contract";

// This script is constant. Manuscript content only reaches DOM text and escaped
// attributes in html-export, never a JavaScript literal or an HTML event handler.
const script = String.raw`
"use strict";
const byId = id => document.getElementById(id);
const stage = byId("stage");
const slides = Array.from(stage.children);
const outline = byId("outline");
const list = byId("outline-pages");
const number = byId("page-number");
const jump = byId("jump");
const last = slides.length - 1;
const titleAt = i => slides[i].getAttribute("aria-label") || "第 " + (i + 1) + " 页";
let page = 0;

function fit() {
  const slide = slides[page];
  const pad = document.fullscreenElement ? 0 : Math.min(48, stage.clientWidth * .04);
  const scale = Math.min((stage.clientWidth - pad) / slide.offsetWidth, (stage.clientHeight - pad) / slide.offsetHeight);
  stage.style.setProperty("--scale", Math.max(.01, scale));
}
function show(index) {
  slides[page].hidden = true;
  list.children[page]?.removeAttribute("aria-current");
  page = Math.min(last, Math.max(0, index));
  slides[page].hidden = false;
  list.children[page]?.setAttribute("aria-current", "page");
  byId("title").textContent = titleAt(page);
  byId("counter").textContent = (page + 1) + " / " + slides.length;
  byId("progress").value = page + 1;
  byId("prev").disabled = page === 0;
  byId("next").disabled = page === last;
  fit();
}
function openOutline() {
  if (outline.open) { outline.close(); return; }
  if (!list.children.length) {
    slides.forEach((slide, i) => {
      const button = document.createElement("button");
      const marker = document.createElement("span");
      marker.textContent = String(i + 1).padStart(2, "0");
      button.append(marker, document.createTextNode(titleAt(i)));
      button.onclick = () => { show(i); outline.close(); };
      list.append(button);
    });
  }
  list.children[page].setAttribute("aria-current", "page");
  outline.showModal();
  list.children[page].focus();
}
function startJump() {
  jump.hidden = true;
  number.hidden = false;
  number.value = page + 1;
  number.focus();
  number.select();
}
function endJump(commit) {
  if (number.hidden) return;
  if (commit && number.checkValidity()) show(number.valueAsNumber - 1);
  number.hidden = true;
  jump.hidden = false;
}
async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    byId("full").title = "浏览器未允许全屏，可使用 F11";
  }
}
byId("progress").max = slides.length;
number.max = slides.length;
jump.onclick = startJump;
number.onblur = () => endJump(false);
byId("prev").onclick = () => show(page - 1);
byId("next").onclick = () => show(page + 1);
byId("contents").onclick = openOutline;
byId("close-outline").onclick = () => outline.close();
byId("print").onclick = () => window.print();
byId("full").onclick = fullscreen;
document.addEventListener("fullscreenchange", () => {
  const active = !!document.fullscreenElement;
  byId("full").setAttribute("aria-pressed", String(active));
  byId("full").title = active ? "退出全屏 (F)" : "全屏 (F)";
  if (active) stage.focus();
  fit();
});
window.addEventListener("resize", fit);
document.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  const key = event.key.toLowerCase();
  if (event.target === number) {
    if (key !== "enter" && key !== "escape") return;
    if (key === "enter" && !number.reportValidity()) return;
    endJump(key === "enter");
    jump.focus();
  } else if (outline.open) {
    const buttons = Array.from(list.children);
    const current = buttons.indexOf(document.activeElement);
    if (key === "escape" || key === "o") outline.close();
    else if (key === "g") { outline.close(); startJump(); }
    else if (key === "home") buttons[0].focus();
    else if (key === "end") buttons[last].focus();
    else if (["arrowup", "arrowleft"].includes(key)) buttons[Math.max(0, current - 1)].focus();
    else if (["arrowdown", "arrowright"].includes(key)) buttons[Math.min(last, current + 1)].focus();
    else return;
  } else if (event.target.closest?.("a,button") && [" ", "enter"].includes(key)) return;
  else if (["arrowright", "arrowdown", "pagedown"].includes(key) || (key === " " && !event.shiftKey)) show(page + 1);
  else if (["arrowleft", "arrowup", "pageup", " "].includes(key)) show(page - 1);
  else if (key === "home") show(0);
  else if (key === "end") show(last);
  else if (key === "o") openOutline();
  else if (key === "g") startJump();
  else if (key === "f" || (key === "escape" && document.fullscreenElement)) fullscreen();
  else return;
  event.preventDefault();
});

// A swipe can synthesize a click. Handling both gestures on pointerup avoids a
// second page turn and leaves selection, links and the control bar untouched.
let down;
stage.addEventListener("pointerdown", event => {
  down = event.isPrimary && event.button === 0 && !event.target.closest("a") ? event : null;
});
stage.addEventListener("pointercancel", () => { down = null; });
stage.addEventListener("pointerup", event => {
  const start = down;
  down = null;
  if (!start || start.pointerId !== event.pointerId || event.target.closest("a")) return;
  const dx = event.clientX - start.clientX, dy = event.clientY - start.clientY;
  if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.5 && event.pointerType !== "mouse") {
    show(page + (dx < 0 ? 1 : -1));
  } else if (Math.hypot(dx, dy) < 7 && window.getSelection().isCollapsed) {
    show(page + (event.clientX < stage.clientWidth * .3 ? -1 : 1));
  }
});
show(0);
`;

const styles = `
*{box-sizing:border-box}
:root{color-scheme:dark;--bar:64px;--muted:#b4bbb9;--accent:#f1ac82;--wall:#1b1e20}
body{margin:0;background:var(--wall);color:#f6f5ef;font:14px/1.4 "Segoe UI","Microsoft YaHei",sans-serif}
main{position:relative;height:calc(100dvh - var(--bar));overflow:hidden;background:radial-gradient(ellipse at top,#313638,#191c1e);outline:0;touch-action:pan-y pinch-zoom}
section{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(var(--scale,1));overflow:hidden;box-shadow:0 18px 60px #0005}
article{position:absolute;inset:0;transform-origin:top left}
article>*{position:absolute;white-space:pre;font-size:0}
article img{-webkit-user-drag:none}
article a{text-decoration:none}
nav{height:var(--bar);position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;padding:0 clamp(10px,2.1vw,36px);gap:12px;background:var(--wall)}
progress{position:absolute;top:0;left:0;width:100%;height:2px;appearance:none;border:none}
progress::-webkit-progress-bar{background:#ffffff18}
progress::-webkit-progress-value{background:var(--accent);transition:width .2s ease}
nav>div,dialog header{min-width:0;display:flex;align-items:center;gap:6px}
nav>div:last-child{justify-content:flex-end}
#title{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#dedfda;margin-left:6px}
button,input{font:inherit;border:0;border-radius:8px;background:none;color:inherit;font-variant-numeric:tabular-nums}
button{cursor:pointer;padding:8px;min-height:38px;min-width:38px}
button:hover:enabled{background:#ffffff14}
button:disabled{opacity:.32;cursor:default}
button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
button svg{display:block;margin:auto;pointer-events:none}
#jump,#page-number{width:86px;height:38px;text-align:center;font:italic 18px/1.1 Georgia,serif}
#page-number{background:#303638}
dialog{position:fixed;padding:18px;width:min(460px,92vw);color:inherit;background:#24282b;border:1px solid #ffffff20;border-radius:16px;box-shadow:0 24px 72px #0006}
dialog::backdrop{background:#080a0ca6;backdrop-filter:blur(4px)}
dialog header{justify-content:space-between;margin:0 0 12px 10px;font-size:17px}
#outline-pages{max-height:55dvh;overflow:auto;padding:3px}
#outline-pages button{display:flex;gap:14px;text-align:left;align-items:baseline;width:100%;padding:12px;overflow-wrap:anywhere}
#outline-pages span{color:var(--muted);font-size:12px}
#outline-pages [aria-current],#outline-pages [aria-current] span{background:#f1ac8214;color:var(--accent)}
dialog footer{padding:14px 8px 0;border-top:1px solid #ffffff17;margin-top:12px;color:var(--muted);font-size:12px}
:fullscreen main{height:100dvh;background:#101214}
:fullscreen nav{position:fixed;bottom:0;left:0;right:0;opacity:0;transition:opacity .15s}
:fullscreen nav:hover,:fullscreen nav:focus-within{opacity:1}
@media(max-width:640px){:root{--bar:86px}nav{grid-template-columns:auto 1fr auto;gap:2px;padding-top:24px}nav>div{gap:0}nav>div:nth-last-child(2){justify-content:center}#title{position:absolute;left:10px;right:10px;top:10px;font-size:12px;text-align:center}#jump,#page-number{width:66px;font-size:16px}button{min-width:32px;padding:6px}}
@media(max-width:350px){#print{display:none}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
@media print{
  body,main{background:#fff;display:block;overflow:visible;height:auto;print-color-adjust:exact}
  section,section[hidden]{display:block!important;position:relative;top:0;left:0;transform:none;box-shadow:none;break-after:page}
  section:last-child{break-after:auto}
  nav,dialog,dialog::backdrop{display:none!important}
}
`;

const icon = (path: string) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const controls = `
<nav aria-label="放映控制">
  <progress id="progress" aria-label="放映进度"></progress>
  <div><button id="contents" title="大纲 (O)" aria-label="大纲" aria-haspopup="dialog">${icon("M4 6h2m4 0h10M4 12h2m4 0h10M4 18h2m4 0h10")}</button><span id="title"></span></div>
  <div>
    <button id="prev" title="上一页" aria-label="上一页">${icon("M15 5l-7 7 7 7")}</button>
    <button id="jump" title="跳转到指定页 (G)" aria-label="跳转到指定页"><output id="counter" aria-live="polite"></output></button>
    <input id="page-number" hidden type="number" inputmode="numeric" min="1" required aria-label="页码">
    <button id="next" title="下一页" aria-label="下一页">${icon("M9 5l7 7-7 7")}</button>
  </div>
  <div>
    <button id="print" title="打印 (Ctrl+P)" aria-label="打印">${icon("M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1")}</button>
    <button id="full" title="全屏 (F)" aria-label="全屏" aria-pressed="false">${icon("M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5")}</button>
  </div>
</nav>
<dialog id="outline" aria-labelledby="outline-title">
  <header><strong id="outline-title">幻灯片大纲</strong><button id="close-outline" aria-label="关闭大纲">${icon("M6 6l12 12M18 6L6 18")}</button></header>
  <div id="outline-pages"></div>
  <footer>方向键选择　Enter 跳转　Esc 返回　G 输入页码</footer>
</dialog>`;

export function playerDocument(title: string, slides: string[], size: PageSize, paper: string): string {
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>${styles}
section{background:${paper};width:${size.width}px;height:${size.height}px}
@page{size:${size.width}px ${size.height}px;margin:0}
</style></head><body>
<main id="stage" tabindex="-1" aria-label="幻灯片">${slides.join("\n")}</main>
${controls}
<script nonce="${nonce}">${script}</script></body></html>`;
}
