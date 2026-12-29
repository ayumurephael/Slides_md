# 从 Markdown 写作到 PowerPoint 放映

> 这份调研记录了当时的设计取舍。当前功能与限制见[写作指南](../writing.md)和[架构说明](../architecture.md)。

建议首发优先保障三个动作。写作时能看清当前页，提交前知道会改哪张幻灯片，交付后还能在 PowerPoint 中编辑正文。下文依据公开文档与 GitHub 源码做静态对照，未对第三方工具进行实机性能测试。

## 可以借鉴的设计

| 工具 | 写作与放映 | 导出路径与取舍 |
| --- | --- | --- |
| [Marp](https://marp.app/) | 用 `---` 分页。[VS Code 扩展](https://github.com/marp-team/marp-vscode)根据光标高亮预览页，还提供实验性的页面溢出提示。 | [CLI](https://github.com/marp-team/marp-cli/blob/main/README.md#L174-L206) 支持 HTML、PDF 和 PPTX。[默认 PPTX 导出](https://github.com/marp-team/marp-cli/blob/main/src/converter.ts#L563-L646)用整页 PNG 作背景并保留备注。实验性可编辑导出通过 LibreOffice 转换 PDF，版式可能变化。 |
| [Slidev](https://github.com/slidevjs/slidev) | [演讲者模式](https://sli.dev/guide/ui#presenter-mode)让演讲者窗口控制观众窗口。放映时可以用键盘切页、全屏或进入总览。 | [导出文档](https://sli.dev/guide/exporting)区分浏览器图片式 PPTX 和 CLI 可编辑 PPTX。[可编辑导出器](https://github.com/slidevjs/slidev/tree/main/packages/export/src/pptx)先测量页面，再将文字、图形和图片分别转换，对无法可靠重建的页面报告降级原因。 |
| [reveal.js](https://github.com/hakimel/reveal.js) | [Markdown 插件](https://github.com/hakimel/reveal.js/blob/master/plugin/markdown/plugin.js)允许配置分页和备注分隔符。[演讲者视图](https://revealjs.com/speaker-view/)单独显示备注、下一页和计时器。 | [PDF 导出](https://revealjs.com/pdf-export/)使用专用打印样式。超高页面可以跨多张纸，打印页数可能与放映页数不同。 |
| [PptxGenJS](https://github.com/gitbrent/PptxGenJS) | [幻灯片对象模型](https://github.com/gitbrent/PptxGenJS/blob/master/src/slide.ts)适合用程序创建文字、表格、图表和图片，把放映交给演示软件。 | [文件输出接口](https://gitbrent.github.io/PptxGenJS/docs/usage-saving/)支持下载新 PPTX 或返回二进制数据。若要更新用户正在打开的文稿，仍需另行处理当前选区、对象身份和冲突。 |

## 对 Slides MD 的工程建议

1. **首发优先保护原稿和现有幻灯片。** 借鉴 [Typora 的即时预览和大纲导航](https://typora.io/)，让独立窗口保留源码和光标，完成时明确区分“仅返回”和“返回并写入”。由任务窗格重新确认目标页，再操作文稿。Office 对话框请求 100% 宽高后，实际最大约为屏幕的 99.5%，用户仍可调整大小。[Microsoft 对话框说明](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/dialog-api-in-office-add-ins)
2. **首发验证内容和版式。** 导航、预览、PPT 和 HTML 共用分页规则。用中英文、长公式、跨行表格和含 `---` 的代码块做同稿对照。正文应可编辑，公式优先使用 SVG，退回 PNG 时保留源码。Office 的 [ImageCoercion](https://learn.microsoft.com/en-us/javascript/api/requirement-sets/common/image-coercion-requirement-sets) 分别在 1.1 和 1.2 支持图片和 SVG。[页面大小读取](https://learn.microsoft.com/en-us/javascript/api/powerpoint/powerpoint.pagesetup)需要 PowerPointApi 1.10，因此 1.8 客户端还要验证手动选择的比例。
3. **随后验证投影和离线交付。** 在断网的第二台电脑打开导出的 HTML，检查图片、字体、公式、方向键和全屏，并确认观众视图不含编辑控件。演讲备注若加入，需为公开文件另设排除选项。用 CSS 隐藏的备注仍可在 HTML 源码中读取。
4. **后续按需求扩展。** 若用户需要脱离 Office 直接生成新 PPTX，可用同一套布局数据试做 PptxGenJS 导出。双屏演讲、备注和额外文件导出都应单独验证，不作为本次调研已交付的功能。

## 许可证范围

本次查阅的 [Marp CLI](https://github.com/marp-team/marp-cli/blob/main/LICENSE)、[Marp for VS Code](https://github.com/marp-team/marp-vscode/blob/main/LICENSE)、[Slidev](https://github.com/slidevjs/slidev/blob/main/LICENSE)、[reveal.js](https://github.com/hakimel/reveal.js/blob/master/LICENSE) 和 [PptxGenJS](https://github.com/gitbrent/PptxGenJS/blob/master/LICENSE) 仓库均标注 MIT。本文仅比较设计和实现思路。若后续引入源码或依赖，发布清单应按所用版本附上相应声明，另核对字体、主题和第三方素材的许可。
