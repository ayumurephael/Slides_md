# Slides MD 的 LaTeX 支持与科研用例

写作时可以混用 Markdown、LaTeX 文本命令和数学公式。插件保留编辑器中的原稿，把识别出的内容分别转成 PowerPoint 文本、图形和图片。当前版本无法编译任意 `.tex` 工程，也不会执行文档提供的脚本、安装宏包或读取本机文件。

## 已支持的输入

| 内容 | 可用方式 | 已知边界 |
| --- | --- | --- |
| 文本与 Beamer | 单独成行的 `\section`、`\subsection`、`\frametitle`、`\framesubtitle`、`\begin{frame}{标题}`。正文支持 `\textbf`、`\emph`、`\textit`、`\texttt`、`\underline`、`\sout`。分行的 `itemize`、`enumerate`、`quote`、`verbatim` 可与 Markdown 混排。 | 只转换常见结构。主题、浮动布局、覆盖动画、自定义环境和文档类选项没有 TeX 语义。标题和命令参数请尽量写在同一行。代码围栏中的命令保持原文。 |
| 数学 | `$…$`、`\(…\)`、`$$…$$`、`\[…\]` 和独立数学环境。内置 MathJax 4 的 `base`、`ams`、`boldsymbol`、`physics`、`braket`、`cancel`、`color`、`units`、`mhchem`。 | 每条公式最多 8,192 个 UTF-16 代码单元。未启用任意宏、`\require`、HTML 和外部资源命令。未知符号或中文可能依赖接收端字体。 |
| 编号和引用 | 在独立公式中写 `\label{mass}` 自动编号，或加 `\tag{A.1}` 指定编号。整稿支持在正文和公式中跨页使用 `\eqref{mass}` 或 `\ref{mass}`。 | 使用简单文本编号。每个公式或独立对齐行设置一个标签。重名和缺失的标签不解析。详见[图表、公式与文献引用](references.md)。 |
| 表格和提示块 | 使用 `l`、`c`、`r` 列格式的简单 `tabular` 按第一行为表头转换。Beamer 的 `block`、`exampleblock`、`alertblock` 映射到提示块。 | 不处理跨行、跨列或嵌套环境，不还原表格的原始线型及列宽。 |
| 绘图 | `tikz` 围栏或独立的 `tikzpicture` 环境。TikZJax 在隔离的框架内编译，输出经过筛选的 SVG。 | 需访问 TikZJax 及其托管的 WebAssembly 资源。45 秒超时。仅能使用运行时包含的宏包和字体。外部图片、脚本、任意样式不会随 SVG 写入。 |
| 伪代码 | `algorithm`、`pseudocode` 围栏，或 `algorithm`、`algorithmic` 环境。每行一条常见语句，如 `\State`、`\If`、`\For`、`\Function`。 | 使用内置语句解析器和 KaTeX 排版，输出 PNG。未实现完整 `algorithm2e` 或自定义语句宏。 |

内容预览先用 [KaTeX 支持的命令](https://katex.org/docs/supported)，失败后尝试本地 MathJax。写入时，普通文本和公式分别排版。MathJax 使用字形路径生成 SVG，宿主无法插入 SVG 时可以转为透明 PNG。图像不能直接用 PowerPoint 公式编辑器改写，应修改对应源码后更新。导出 HTML 复用同一布局。

## 可以直接粘贴的两页样稿

```tex
\begin{frame}{反应速率}
\framesubtitle{混合排版}
\begin{itemize}
  \item \textbf{水的合成}  $\ce{2H2 + O2 -> 2H2O}$
  \item 参考式 \eqref{rate}，时间用 $\units[5]{s}$ 表示。
\end{itemize}

$$
\dv{c}{t} = -kc \tag{A.1}\label{rate}
$$
\end{frame}
\begin{frame}{线性代数}
$$
\begin{Bmatrix}
a & b \\ c & d \\ e & f \\ g & h
\end{Bmatrix}
$$
\begin{tikzpicture}
  \draw[->] (0,0) -- (2,0);
\end{tikzpicture}
\end{frame}
```

检查第一页的反应箭头、下标、导数和 `(A.1)` 引用。第二页检查四行矩阵两侧的大括号、TikZ 方向箭头。再断开 TikZJax 网络连接并修改线段，核对降级提示和源码。用 `npm test -- src/core/media/math-renderer.test.ts src/core/document/latex-input.test.ts src/core/media/media.test.ts` 运行本地回归。单元测试不覆盖真实 PowerPoint 插入。

## 为什么需要单独的 TeX 编译路线

1. **扩展数学命令**。MathJax 官方说明了[与 TeX 的差异](https://docs.mathjax.org/en/latest/input/tex/differences.html)，其[扩展列表](https://docs.mathjax.org/en/latest/input/tex/extensions/)和 [AMS 编号选项](https://docs.mathjax.org/en/latest/input/tex/eqnumbers.html)描述的是引擎能力。可按用例扩充固定集合。当前已接入[化学反应](https://docs.mathjax.org/en/latest/input/tex/extensions/mhchem.html)与[配套字体](https://docs.mathjax.org/en/latest/output/fonts.html)、[物理](https://docs.mathjax.org/en/latest/input/tex/extensions/physics.html)和[单位](https://docs.mathjax.org/en/latest/input/tex/extensions/units.html)。增加宏包时需同时验证输入命令、字形路径和安全边界。
2. **保留编辑能力**。对文字、列表、表格和图注继续按结构转换。遇到自定义宏、复杂表格、`pgfplots`、参考文献、论文模板时需要真实样稿和验收标准。[TikZJax 的编译方式](https://github.com/kisonecat/tikzjax)适合独立图形，不能替代整篇文档编译。
3. **需要原稿版式时**。建议单独评估 Windows 辅助程序或隔离编译服务，使用基于 XeTeX 和 TeX Live 的 [Tectonic](https://github.com/tectonic-typesetting/tectonic) 与[版本固定的宏包集合](https://github.com/tectonic-typesetting/tectonic/blob/master/bundles/README.md)。如需 LuaLaTeX、Biber 或更广泛的工具，需另行验证工具链。浏览器方案可对照 [SwiftLaTeX](https://github.com/SwiftLaTeX/SwiftLaTeX) 的 WebAssembly 实现。上述引擎均未集成。

选型前需要确认是否允许安装本地组件、原稿能否离开设备、必须兼容的引擎和字体，以及整页保真与元素可编辑性各自的验收要求。建议将测试工程与依赖一起锁定，每次编译放在独立工作目录，关闭命令执行和非必要网络访问，限制资源并清理临时文件。输出整页 PDF 或 SVG 时，需另行设计文字和对象的还原流程。

## 商用发布核对

- [MathJax](https://github.com/mathjax/MathJax-src/blob/master/package.json)、[mhchemParser](https://github.com/mhchem/mhchemParser/blob/master/package.json) 和本仓库锁定的 MathJax 字体包声明 Apache-2.0。打包时按[许可证第 4 条](https://www.apache.org/licenses/LICENSE-2.0)核对许可证副本、修改说明及适用的 NOTICE。单独盘点字体和宏包对应版本。
- [TikZJax 的包声明](https://github.com/kisonecat/tikzjax/blob/master/package.json)列出 GPL-3.0 或 LPPL-1.3c。若改为自托管，应核对实际分发的脚本、WASM、字体和格式文件来源，逐项确认许可，参考 [LPPL 原文](https://www.latex-project.org/lppl/lppl-1-3c/)。
- [Tectonic 的许可说明](https://github.com/tectonic-typesetting/tectonic/blob/master/LICENSE)特别提示其衍生组件采用不同许可。[SwiftLaTeX 仓库](https://github.com/SwiftLaTeX/SwiftLaTeX)标注 AGPL-3.0。接入或分发前应审查具体组件、修改方式和部署方式。
