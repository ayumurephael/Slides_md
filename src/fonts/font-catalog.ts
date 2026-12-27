// Known names, grouped by intended use. The webview and PowerPoint may resolve
// fonts differently, so even fonts unavailable to the webview remain selectable.
export const preferred = { zh: "Noto Serif SC", en: "Anthropic Serif" };
export const fonts = {
  selectedZhFont: [
    preferred.zh,
    "微软雅黑", "Microsoft YaHei", "Microsoft YaHei UI",
    "宋体", "SimSun", "新宋体", "NSimSun",
    "黑体", "SimHei",
    "楷体", "KaiTi",
    "仿宋", "FangSong",
    "等线", "DengXian",
    "华文细黑", "STXihei", "华文黑体", "STHeiti",
    "华文楷体", "STKaiti", "华文宋体", "STSong",
    "华文仿宋", "STFangsong", "华文中宋", "STZhongsong",
    "华文彩云", "华文琥珀", "华文隶书", "华文行楷", "华文新魏",
    "方正舒体", "方正姚体", "方正粗黑宋简体",
    "苹方-简", "PingFang SC", "PingFang TC", "PingFang HK",
    "Hiragino Sans GB", "冬青黑体简体中文",
    "Noto Sans CJK SC", "Noto Serif CJK SC",
    "Source Han Sans SC", "Source Han Serif SC",
    "思源黑体", "思源宋体",
    "文泉驿微米黑", "WenQuanYi Micro Hei",
    "幼圆", "YouYuan", "隶书", "LiSu",
    "MS Gothic", "MS Mincho", "Yu Gothic", "Yu Mincho", "Meiryo",
    "Malgun Gothic", "Batang", "Gulim",
  ],
  selectedEnFont: [
    preferred.en,
    "Arial", "Arial Black", "Arial Narrow", "Arial Rounded MT Bold",
    "Calibri", "Calibri Light",
    "Cambria", "Cambria Math",
    "Times New Roman", "Georgia",
    "Verdana", "Tahoma", "Trebuchet MS",
    "Segoe UI", "Segoe UI Light", "Segoe UI Semibold",
    "Helvetica", "Helvetica Neue",
    "Garamond", "Palatino Linotype", "Book Antiqua",
    "Century Gothic", "Century Schoolbook",
    "Franklin Gothic Medium", "Gill Sans MT",
    "Lucida Sans", "Lucida Sans Unicode", "Lucida Bright",
    "Impact", "Comic Sans MS",
    "Candara", "Constantia", "Corbel",
    "Bahnschrift", "Aptos",
    "San Francisco", "SF Pro", "SF Pro Display", "SF Pro Text",
    "Roboto", "Roboto Slab", "Roboto Condensed",
    "Open Sans", "Lato", "Montserrat", "Raleway", "Poppins",
    "Noto Sans", "Noto Serif",
    "Ubuntu", "Cantarell", "DejaVu Sans", "DejaVu Serif",
    "Liberation Sans", "Liberation Serif",
  ],
  selectedCodeFont: [
    "Consolas", "Courier New", "Courier",
    "Cascadia Code", "Cascadia Mono",
    "Fira Code", "Fira Mono",
    "JetBrains Mono", "Source Code Pro",
    "Monaco", "Menlo", "SF Mono",
    "Lucida Console", "Ubuntu Mono",
    "Droid Sans Mono", "DejaVu Sans Mono",
    "Liberation Mono", "Inconsolata",
    "Roboto Mono", "Noto Sans Mono",
    "Hack", "Iosevka",
  ],
};
export type FontKey = keyof typeof fonts;

/** Prioritize local matches without asking for OS font enumeration privileges. */
export function detectFonts(names: string[]): Set<string> {
  if (typeof document === "undefined") return new Set();
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return new Set();
  function width(family: string) {
    ctx!.font = "48px " + family;
    return ctx!.measureText("iWWmlQ1中文测试").width;
  }
  const fallbacks = ["serif", "monospace", "sans-serif"].map(name => ({ name, baseline: width(name) }));
  return new Set(names.filter(name => fallbacks.some(({ name: family, baseline }) =>
    Math.abs(width('"' + name + '", ' + family) - baseline) > 0.5,
  )));
}
