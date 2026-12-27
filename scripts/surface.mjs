// Draw parallel slices of two Gaussians, from back to front. Opaque strips
// hide the mesh behind the crests without requiring a canvas or WebGL.
export function surface() {
  const n = 40;
  function project(i, j, ground = false) {
    const x = i / n * 2 - 1, y = j / n * 2 - 1;
    const z = ground ? 0 : 130 * Math.exp(-5 * (x - .24) ** 2 - 8 * (y + .18) ** 2)
      + 79 * Math.exp(-9 * (x + .44) ** 2 - 6 * (y - .26) ** 2);
    return [(230 + 136 * x - 73 * y).toFixed(1), (161 + 30 * x + 49 * y - z).toFixed(1)].join(",");
  }
  const path = (d, attrs = "") => `<path d="${d}" ${attrs}/>`;
  const peak = project(24.8, 16.4);
  let shape = `<svg viewBox="0 0 460 270" fill="none" stroke="currentColor" stroke-width=".76" xmlns="http://www.w3.org/2000/svg">
    <path d="M21 180V37M21 37l-3 7m3-7 3 7M21 37H249" opacity=".35" stroke-dasharray="3 4"/>
    <circle cx="300" cy="111" r="95" stroke="none" fill="#f4e7da"/>`;
  const row = j => Array.from({length:n + 1}, (_, i) => project(i, j));
  let prev = row(0);
  for (let j = 1; j <= n; j++) {
    const curr = row(j);
    shape += path("M" + prev.join(" ") + "L" + [...curr].reverse().join(" ") + "Z", 'fill="var(--paper)" stroke="none"');
    shape += path("M" + prev.join(" ") + prev.map((p,i) => `M${p}L${curr[i]}`).join(""));
    prev = curr;
  }
  shape += path("M" + prev.join(" "));
  shape += path(`M${peak}l44 -22h28`, 'stroke="var(--accent)"');
  shape += `<circle cx="${peak.split(",")[0]}" cy="${peak.split(",")[1]}" r="3.5" fill="var(--accent)" stroke="none"/>
    <g font-size="15" fill="var(--accent)" font-style="italic" stroke="none">
      <text x="357" y="16">z = f (x, y)</text><text x="12" y="31">z</text>
      <text x="303" y="257">x</text><text x="15" y="195">y</text>
    </g></svg>`;
  return shape;
}
