import { formatAlgorithm } from "./algorithm-renderer";
import { renderImage } from "./image-utils";
import { renderMermaid } from "./mermaid-renderer";
import { MediaCache, rasterScale, toPng, type Media } from "./media";
import { getRenderScale, setRenderQuality } from "./render-config";

const png: Media = { kind: "png", data: "123", widthPt: 75, heightPt: 100 };

describe("Mermaid static input policy", () => {
  test.each([
    "%%{init: {}}%%\nflowchart LR\nA --> B",
    "flowchart LR\nA --> B; click B callback",
    "flowchart LR\nA --> B\nstyle A fill:red",
    "flowchart LR\nA[<img src=x>]",
    "sequenceDiagram\nAlice->>Bob: https://example.org",
    "graph TD\n" + "x".repeat(16_384),
  ])("rejects unsupported inputs before loading the renderer %#", async code => {
    await expect(renderMermaid(code)).rejects.toThrow(/Mermaid/);
  });
});

describe("media budgets", () => {
  test("bounds the LRU by retained text size and number of entries", () => {
    const cache = new MediaCache(16, 2);
    cache.set("a", png);
    cache.set("b", png);
    expect(cache.get("a")).toBe(png);
    cache.set("c", png);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(png);
    cache.set("a", { ...png, data: "a".repeat(12) });
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("c")).toBe(png);
  });

  test("preserves small images, caps both sides and area and rejects invalid inputs", async () => {
    expect(rasterScale(120, 60, 10)).toEqual(10);
    expect(rasterScale(10_000, 20, 10) * 10_000).toBeLessThanOrEqual(8192);
    expect((rasterScale(4096, 2048, 10) ** 2) * 4096 * 2048).toBeLessThanOrEqual(8 * 1024 * 1024);
    expect(() => rasterScale(10, -1)).toThrow();
    expect(() => rasterScale(Infinity, 1)).toThrow();
    await expect(toPng(png)).resolves.toBe(png);
  });

  test("ignores inherited keys and persists the user's scale for the session", () => {
    setRenderQuality("low");
    setRenderQuality("constructor");
    expect(getRenderScale()).toBe(2);
    setRenderQuality("ultra");
    expect(getRenderScale()).toBe(10);
  });
});

describe("image limits", () => {
  afterEach(() => { jest.restoreAllMocks(); });

  test.each(["file:///C:/test.png", "http://example.com/x", "data:text/html;base64,AAAA", "https://u:p@example.com/test"])(
    "rejects unsupported sources before fetching %s", async src => {
      const get = jest.spyOn(globalThis, "fetch");
      await expect(renderImage(src)).rejects.toThrow();
      expect(get).not.toHaveBeenCalled();
    }
  );

  test("validates type and size without forwarding credentials or referrers", async () => {
    const get = jest.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("invalid", { headers: { "Content-Type": "text/html" } }))
      .mockResolvedValueOnce(new Response("large", {
        headers: { "Content-Type": "image/png", "Content-Length": "9000000" },
      }));
    await expect(renderImage("https://example.com/x")).rejects.toThrow("PNG");
    expect(get).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({
      credentials: "omit", referrerPolicy: "no-referrer",
    }));
    await expect(renderImage("https://example.com/x")).rejects.toThrow("8 MiB");
  });
});

describe("algorithm formatting", () => {
  test("formats blocks and keeps comparisons, captions, comments and names inert", () => {
    const html = formatAlgorithm(String.raw`\begin{algorithm}
\caption{<b>unsafe</b>}
\begin{algorithmic}[1]
\Function{<img>}{n}
\If{a < b}
\State b \gets $a^2$ \Comment{<script>}
\Else
\Return \textbf{<hr>}
\EndIf
\EndFunction
\end{algorithmic}
\end{algorithm}`);
    expect(html).not.toMatch(/<(?:script|img|hr)\b|<b>unsafe/);
    expect(html).toContain("a &lt; b");
    expect(html).toContain("←");
    expect(html).toContain("&lt;img&gt;");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain('class="katex"');
    expect(html).toContain("padding-left:2.4em");
    expect(html).toContain("end function");
  });

  test("KaTeX trust commands cannot introduce remote resources", () => {
    const html = formatAlgorithm(String.raw`\State $\includegraphics{https://example.com/x.png}$`);
    expect(html).not.toMatch(/<img|<a\b/);
  });
});
