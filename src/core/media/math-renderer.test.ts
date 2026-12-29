import { renderMath } from "./math-renderer";

describe("MathJax SVG output", () => {
  test.each([
    "\\ce{2H2 + O2 -> 2H2O}",
    "\\ce{N2 + 3H2 <=> 2NH3}",
    "\\pu{12.5 kJ mol^-1}",
    "\\units[9.81]{m/s^2}",
    "\\dv{x}{t} = \\pdv{f}{t}",
    "\\begin{equation}E=mc^2\\tag{A.1}\\label{mass}\\end{equation}",
    String.raw`x^2 + \sqrt{y^2}`,
    String.raw`\text{Résumé} \in \mathbb{R}`,
    String.raw`\sum_{i=1}^{n} \frac{a_i}{b_i}`,
    String.raw`\begin{Bmatrix}a&b\\c&d\\e&f\\g&h\\i&j\\k&l\\m&n\\o&p\end{Bmatrix}`,
    String.raw`\begin{cases}x^2 & x > 0 \\ -x & x \le 0\end{cases}`,
    String.raw`\left\{ \begin{matrix} a \\ b \\ c \\ d \\ e \end{matrix} \right\}`,
    String.raw`\begin{pmatrix}a&b\\c&d\end{pmatrix}`,
    String.raw`\begin{Vmatrix}a&b\\c&d\end{Vmatrix}`,
    String.raw`\cancel{x} + \boldsymbol{y} + \braket{a|b}`,
  ])("produces standalone paths for %s", async latex => {
    const image = await renderMath(latex, true, 18, "#a13c4f");
    expect(image.kind).toBe("svg");
    expect(image.data).toMatch(/^<svg [^>]*viewBox=/);
    expect(image.data).toContain("<path ");
    expect(image.data).toContain('fill="#a13c4f"');
    expect(image.data).not.toMatch(/<use|<text|<image|<foreignObject|<script|href=|currentColor|data-mml/i);
    expect(image.widthPt).toBeGreaterThan(0);
    expect(image.heightPt).toBeGreaterThan(0);
    expect(image.depthPt).toBeLessThan(image.heightPt);
  });

  test("retains matrix extent, a baseline and linear point scaling", async () => {
    const latex = String.raw`\begin{Bmatrix}a&b\\c&d\\e&f\\g&h\end{Bmatrix}`;
    const regular = await renderMath(latex, true, 12);
    const large = await renderMath(latex, true, 24);
    expect(regular.heightPt).toBeGreaterThan(4 * 12);
    expect(regular.depthPt).toBeGreaterThan(12);
    expect(large.widthPt).toBeCloseTo(regular.widthPt * 2);
    expect(large.heightPt).toBeCloseTo(regular.heightPt * 2);
    const inline = await renderMath("\\frac{a}{b}", false, 18);
    const block = await renderMath("\\frac{a}{b}", true, 18);
    expect(inline.heightPt).toBeLessThan(block.heightPt);
  });

  test.each([
    "\\href{https://example.org}{a}", "\\require{html}", "\\htmlId{name}{x}",
    "\\includegraphics{test}", "\\color{url(other)}x", "\\frac{", "", "x".repeat(8193),
  ])("rejects malformed, external or oversized input %#", async latex => {
    await expect(renderMath(latex, true, 18)).rejects.toThrow();
  });
});
