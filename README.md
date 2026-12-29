# Slides MD

在 Windows 版 Microsoft 365 PowerPoint 里用 Markdown 和 LaTeX 写演示稿。用侧栏修改当前页，打开独立窗口编排长稿，最后写回已有幻灯片或导出可离线放映的单文件 HTML。

[下载 Windows 安装器](https://ayumurephael.github.io/Slides_md/Slides-MD-Setup.exe) · [在浏览器试写](https://ayumurephael.github.io/Slides_md/taskpane.html) · [写作指南](docs/writing.md) · [开发与发布](docs/development.md)

## 在 PowerPoint 中启动

1. 从[发布页](https://ayumurephael.github.io/Slides_md/)下载 `Slides-MD-Setup.exe`。安装器使用 .NET Framework 4.x，**目前未签名**，Windows 可能提示「未知发布者」。如单位限制安装或开发人员加载项，请交由管理员评估并分发 [HTTPS 清单](https://ayumurephael.github.io/Slides_md/manifest.xml)。
2. 导出尚未提交的 Markdown，保存文稿并完全退出 PowerPoint。运行安装器，为当前 Windows 用户安装。已使用本地开发版的用户请先[移除开发注册](docs/development.md#本地旁加载)。
3. 重新打开演示文稿，选择 **开始 → 加载项 → 开发人员加载项 → Slides MD**。之后从功能区 **Slides MD → 打开编辑器** 进入。

托管版日常使用无需启动器或本机开发服务器。**找不到按钮时**，先用安装器检查当前用户的注册，再完全退出并重启 PowerPoint。浏览器试写、下载源码和双击离线写作版都不会注册加载项。

![Slides MD 写作界面](docs/screenshots/editor.png)

## 试写一份演示稿

打开「文件 → 打开科研示例」加载[三页校准样稿](examples/calibration.md)，或把下面的两页内容粘贴到编辑器。独占一行的 `---` 分页，`[br]` 在页内换行。

```markdown
# 温度校准

测量值 $x$ 和参考值 $y$ 满足 $y = ax + b$。

---

# 参数说明

- **增益** $a$ 描述比例偏差
- **零点** $b$ 描述基线偏移
```

选择「幻灯片」预览换行和版面。预览只包含插件生成的内容，写入原有文稿前还要检查手工对象是否与新内容重叠。

| 目的 | 操作与结果 |
| --- | --- |
| 改一页 | 选中一张 PPT 幻灯片，把光标放到对应稿件页，点「写入当前页」。若编号变化影响其他页，先核对联动更新。 |
| 同步整稿 | 首次从所选幻灯片起依次复用原页，不够才新增。之后按关联关系更新，确认逐页计划再写入。缩短稿件时旧页保留并解除关联。 |
| 继续编辑 | 写入后保存 PPTX。下次打开「文件 → 加载整稿源码」。未同步的修改请另存 Markdown。 |
| 浏览器放映 | 在「文件」中导出单文件 HTML 幻灯片。用方向键翻页，`F` 全屏，`O` 打开目录，`G` 跳页。 |

正文在 PowerPoint 中是可编辑的文本框。公式优先输出 SVG，兼容模式可用位图。表格由文本框和线条组成，数据图表以图片呈现。请在源稿中修改公式、表格结构和图表数据后重新同步。支持的 LaTeX 与 Beamer 结构见[语法范围和示例](docs/latex.md)。

## 数据与联网

- **分享前检查源码。** 工作稿 PPTX 的文档设置包含原稿、页面映射和对象快照，可能包括已解除关联的页面。外发时可[另存无源码副本](docs/writing.md#分享-pptx)，并另行检查备注、批注、隐藏页、作者和替代文字。
- **本机备份默认关闭。** 启用后最多保留 20 个明文版本，包含内嵌图片。关闭开关会保留历史，清空会同时关闭备份。浏览器、Office 和不同网站地址之间的存储可能隔离。重要稿件请单独导出 Markdown。
- **网络依赖。** 托管版加载网站和微软 Office.js。公式和 Mermaid 在本机渲染，远程图片需要支持跨域读取的 HTTPS 地址，TikZ 需联网加载 TikZJax。项目没有自建的稿件上传服务。

## 文档与维护

| 内容 | 入口 |
| --- | --- |
| 写作 | [快捷键、图片与表格](docs/writing.md) · [公式与 LaTeX](docs/latex.md) · [图表编号、脚注和文献引用](docs/references.md) |
| 部署 | [安装、更新与回退](docs/installation.md) · [下载完整 ZIP 包](https://ayumurephael.github.io/Slides_md/Slides-MD-Windows.zip) |
| 开发 | [本地运行和测试](docs/development.md) · [架构与同步机制](docs/architecture.md) · [验收记录](docs/verification.md) |
| 设计调研 | [编辑器对照](docs/research/editor.md) · [演示工具对照](docs/research/presentation.md) |

项目采用 [MIT 许可证](LICENSE)。构建产物附带第三方声明。
