import type { RenderOptions } from "../../types/ir";

// All colors are sRGB literals for both PowerPoint and the HTML renderer.
const themes = {
  journal: {
    paper: "#FCFAF4", ink: "#253D35", accent: "#A84525", rule: "#CEC7B6",
    inset: "#F2EEE3", code: "#EEF1EA", stripe: "#F5F2E9",
  },
  industry: {
    paper: "#F7FAFD", ink: "#102E4C", accent: "#1363B5", rule: "#C2CFDB",
    inset: "#E5EFF8", code: "#E7EEF3", stripe: "#EEF3F8",
  },
  minimal: {
    paper: "#FFFFFF", ink: "#232628", accent: "#555858", rule: "#CFCFCF",
    inset: "#FAFAFA", code: "#F4F4F4", stripe: "#FAFAFA",
  },
};
export function slideTheme(options: RenderOptions) {
  return themes[options.theme ?? "journal"];
}
