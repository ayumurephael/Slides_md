# Slides MD 编辑器调研与验收

> 这份调研记录了当时的设计取舍。当前功能与限制见[写作指南](../writing.md)和[架构说明](../architecture.md)。

科研和工业用户通常要在正文、公式、表格、代码之间反复切换。这里按一份实验报告从录入到交付的顺序，对照 Typora 的交互和公开的 CodeMirror 6 实现。优先级是对后续开发的建议。P0 涉及稿件完整性或输出正确性，P1 影响常见写作操作，P2 适合按目标用户反馈排期。

## 工作流对照

| 场景与直接资料 | 本次实现 | 仍需解决的差距 | 建议优先级 |
| --- | --- | --- | --- |
| [Typora 即时预览与复制粘贴](https://support.typora.io/Quick-Start/) | 光标移出当前行后收起标题、强调、删除线和行内代码标记。进入或选中时重新显示源码。源码模式直接操作同一文档。 | 在 Windows 输入法组合、跨公式拖选、跨窗口剪贴板场景下做宿主回归。暂未提供从任意网页富文本转换为 Markdown。 | P0 输入完整性，P1 富文本转换 |
| [Typora 公式和学术写作](https://support.typora.io/Math/) | 使用同一段行内公式扫描逻辑区分货币和公式。即时模式和内容预览优先使用 KaTeX，部分不支持的表达式由本地 MathJax 尝试排版。 | 编辑区的装饰基于行或段落，复杂跨段公式、标签引用以整页预览为准。已提供常用命令补全与 Tab 参数跳转，仍缺精确的语法错误定位。 | P0 公式一致性，P1 补全 |
| [Typora Markdown 语法](https://support.typora.io/Markdown-Reference/) | 分页导航和内容预览按同一稿件切分。代码围栏中的公式与分隔线保留原文。任务可在即时模式中勾选。 | 编辑区的即时模式只折叠部分标记。原始 HTML 和脚本不作为任意可执行内容导入。 | P1 补足常用标记 |
| [Typora 表格工具](https://support.typora.io/Table-Editing/) | 支持 Tab 导航、行列增删、列对齐、Excel TSV 粘贴和表格转图表。 | 尚未支持拖动调整列宽和合并单元格。 | P1 |
| [Typora 图片处理](https://support.typora.io/Images/) | 可粘贴截图、拖入或选择图片文件，图像数据留在 Markdown 中。 | 尚未支持相对路径素材包和批量压缩。 | P1 |
| [Typora 快捷操作](https://support.typora.io/Shortcut-Keys/) | 加粗、斜体、撤销和重做沿用常用快捷键。提供格式菜单、链接快捷键、大纲跳转、独立写作窗口和光标还原。 | 尚未提供自定义快捷键。需在 Microsoft 365 实测功能区与 WebView2 按键抢占。 | P1 键盘回归，P2 自定义 |
| [Typora 导出](https://support.typora.io/Export/) | 可导出 Markdown、单文件 HTML 幻灯片，也可将一页写入 PowerPoint 或预览整稿变更后同步。 | 不覆盖通用文档导出和用户自定义 Pandoc 模板。已用离线 HTML 验证公式、图片和键盘翻页，仍需跨设备复核字体替换。 | P0 可交付性，P2 扩展格式 |

## 开源方案与实现选择

| 参考项目 | 值得借鉴的做法 | 本仓库的取舍 |
| --- | --- | --- |
| [codemirror-live-markdown](https://github.com/blueberrycongee/codemirror-live-markdown) | 将常用行内样式、数学公式、表格和代码围栏拆为独立扩展，并对光标与选区显式处理。 | 保留现有 CodeMirror 编辑器，复用本项目公式边界判定和转义逻辑。后续表格交互可以独立添加。 |
| [Atomic Editor](https://github.com/kenforthewin/atomic-editor) | 以原始 Markdown 为唯一数据源，展示层承担读写切换，也演示了行内单元格编辑。 | 无需引入 React 或第二个可编辑 DOM。按钮、剪贴板、文件和 PowerPoint 读取同一份源文。 |
| [CodeMirror 官方装饰示例](https://github.com/codemirror/website/blob/main/site/examples/decoration/index.md) 和 [跨行替换的设计约束](https://discuss.codemirror.net/t/visible-ranges-and-replacement-decorations/8020) | 通过 Decoration 与 WidgetType 控制视觉表现。跨换行的替换要在布局计算前可用。 | 在 StateField 中提供装饰，按需创建公式 DOM。单行内移动光标复用已有装饰。长文编辑的整棵语法树扫描仍值得压测。 |

以上项目用于比较实现方式，本次没有把这些编辑器包或其源码并入插件。

## 发版前的手工验收

1. 用微软拼音输入带候选词的中文，光标前后各放一条公式。依次执行选词、移动、撤销、重做、切换模式和全选复制。将复制内容与源码逐字符比较，允许文件换行符统一为 LF。
2. 在代码围栏中放入独立的三条短横线、美元符号、标题和公式。确认页数保持不变，代码原文可复制。再切换含多行公式的页面，确认光标进入公式后能编辑源文。
3. 在独立窗口修改未保存稿，分别验证放弃、正常回传、回传后取消同步、意外断开。回传应只改编辑器一次，撤销一次可恢复。取消同步不会删除手工制作的幻灯片。
4. 加载单页后尝试同步整稿，确认操作不可用。加载整稿后复查分页数和预检结果，确认没有无提示删除、重复写入和焦点切换导致的误写。
5. 同一份样稿分别用任务窗格窄屏、独立宽屏、实际 PowerPoint 和断网后的 HTML 查看。记录溢出提示、缺图、公式回退、文本可编辑性以及导出后的页面数量。
