import { type Media, renderCache } from "./media";
import { parseSvg } from "./svg-media";

const TIMEOUT_MS = 45_000;

/**
 * TikZJax scans at page load. Each job runs in a fresh opaque origin with no
 * access to Office, the parent DOM or local storage. Install the source as
 * textContent so TeX comparisons, alignment markers and arrows survive intact.
 */
function frameDocument(code: string): string {
  const source = JSON.stringify(code).replace(/</g, "\\u003c");
  const target = JSON.stringify(window.location.origin);
  return `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' https://tikzjax.com; style-src 'unsafe-inline' https://tikzjax.com; connect-src https://tikzjax.com https://s3.us-east-2.amazonaws.com/tikzjax.com/; font-src data: https://tikzjax.com;">
<link rel="stylesheet" href="https://tikzjax.com/v1/fonts.css">
<body>
<script type="text/tikz" id="source"></script>
<script>
  document.getElementById("source").textContent = ${source};
  const notify = svg => parent.postMessage({ type: "tikz-result", svg }, ${target});
  window.addEventListener("unhandledrejection", () => notify(null));
  window.addEventListener("error", () => notify(null));
  const observer = new MutationObserver(() => {
    const svg = document.querySelector("svg");
    if (svg && svg.childElementCount) {
      observer.disconnect();
      notify(svg.outerHTML);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
</script>
<script src="https://tikzjax.com/v1/tikzjax.js" onerror="notify(null)"></script>`;
}

function compile(code: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.referrerPolicy = "no-referrer";
    frame.style.cssText = "position:absolute;left:-9999px;top:0;width:800px;height:600px;border:none";
    frame.setAttribute("aria-hidden", "true");
    const timer = setTimeout(() => finish(new Error("TikZ 编译超时")), TIMEOUT_MS);
    function finish(result: Error | string): void {
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      frame.remove();
      if (result instanceof Error) reject(result);
      else resolve(result);
    }
    function receive(event: MessageEvent): void {
      if (event.source !== frame.contentWindow || event.origin !== "null" || event.data?.type !== "tikz-result") return;
      const svg = event.data.svg;
      finish(typeof svg === "string" ? svg : new Error("TikZ 编译失败，请检查网络或绘图语法"));
    }
    window.addEventListener("message", receive);
    try {
      frame.srcdoc = frameDocument(code);
      document.body.appendChild(frame);
    } catch {
      finish(new Error("无法启动 TikZ 编译器"));
    }
  });
}

export async function renderTikZ(source: string): Promise<Media> {
  const code = source.trim();
  if (!code || code.length > 32_768) throw new Error("TikZ 源码为空或过长");
  const key = "tikz:" + code;
  const cached = renderCache.get(key);
  if (cached) return cached;
  const wrapped = code.includes("\\begin{tikzpicture}") ? code : `\\begin{tikzpicture}\n${code}\n\\end{tikzpicture}`;
  const media = parseSvg(await compile(wrapped));
  renderCache.set(key, media);
  return media;
}
