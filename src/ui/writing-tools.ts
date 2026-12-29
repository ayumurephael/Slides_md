import { autocompletion, ifNotIn, snippetCompletion, type Completion, type CompletionContext } from "@codemirror/autocomplete";
import { search, searchKeymap } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { searchProtection } from "./editor/search-protection";

// Placeholders are native CodeMirror snippet fields. Tab advances inside a
// snippet but retains its normal focus behavior everywhere else.
const templates = [
  ["frac", "{#{1:a}}{#{2:b}}", "分式"],
  ["sqrt", "{#{1:x}}", "平方根"],
  ["sum", "_{#{1:i=1}}^{#{2:n}} #{3:x_i}", "求和"],
  ["int", "_{#{1:a}}^{#{2:b}} #{3:f(x)}\\,dx", "积分"],
  ["lim", "_{#{1:x} \\to #{2:0}} #{3:f(x)}", "极限"],
  ["hat", "{#{1:x}}", "估计值"],
  ["vec", "{#{1:v}}", "向量"],
  ["overline", "{#{1:x}}", "上划线"],
  ["mathbf", "{#{1:A}}", "粗体"],
  ["mathbb", "{#{1:R}}", "双线体"],
  ["mathrm", "{#{1:RMSE}}", "直立体"],
  ["text", "{#{1:text}}", "公式内文字"],
  ["ce", "{#{1:H2O}}", "化学式"],
  ["dv", "{#{1:y}}{#{2:x}}", "导数"],
  ["pdv", "{#{1:f}}{#{2:x}}", "偏导数"],
  ["units", "[#{1:5}]{#{2:s}}", "单位"],
  ["eqref", "{#{1:eq}}", "引用公式"],
  ["tag", "{#{1:1}}\\label{#{2:eq}}", "编号与标签"],
  ["section", "{#{1:标题}}", "节标题"],
  ["begin{frame}", "{#{1:标题}}\n#{2:正文}\n\\end{frame}", "Beamer 页面"],
  ["begin{bmatrix}", "\n#{1:a} & #{2:b} \\\\\\\\\n#{3:c} & #{4:d}\n\\end{bmatrix}", "矩阵"],
  ["begin{align}", "\n#{1:x} &= #{2:y}\n\\end{align}", "对齐公式"],
  ["begin{itemize}", "\n\\item #{1:要点}\n\\end{itemize}", "项目列表"],
];
const options: Completion[] = templates.map(([name, fields, detail]) =>
  snippetCompletion("\\" + name + fields + "#{0}", { label: "\\" + name, detail, type: "function" }));
for (const name of ("alpha beta gamma delta epsilon varepsilon theta lambda mu nu xi pi rho sigma tau phi varphi " +
  "chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega partial nabla infty times pm cdot approx " +
  "neq leq geq equiv in notin subseteq rightarrow Rightarrow Leftrightarrow sin cos tan exp log ln min max").split(" ")) {
  options.push({ label: "\\" + name, type: "constant" });
}

function latex(context: CompletionContext) {
  const token = context.matchBefore(/\\[a-zA-Z]*(?:\{[a-zA-Z]*)?/);
  if (!token || (!context.explicit && token.text.length < 2)) return null;
  if (token.from && context.state.sliceDoc(token.from - 1, token.from) === "\\") return null;
  return { from: token.from, options, validFor: /^\\[a-zA-Z]*(?:\{[a-zA-Z]*)?$/ };
}

export const writingTools = [
  autocompletion({
    override: [ifNotIn(["FencedCode", "CodeBlock", "InlineCode", "URL"], latex)],
    icons: false, maxRenderedOptions: 12, activateOnTypingDelay: 110,
  }),
  search({ top: true }), searchProtection, keymap.of(searchKeymap),
  EditorState.phrases.of({
    Find: "查找", Replace: "替换为", next: "下一个", previous: "上一个", all: "全选",
    "match case": "区分大小写", regexp: "正则", "by word": "全词", replace: "替换",
    "replace all": "全部替换", close: "关闭", "Go to line": "跳转至行", go: "前往",
  }),
];
