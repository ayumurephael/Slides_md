# Slides MD

在 Windows 版 Microsoft 365 PowerPoint 中用 Markdown 和 LaTeX 编写学术演示。侧栏适合改一页，独立写作窗口可以双栏校对或收起预览专心写作。正文由原生文本框组成，数学公式优先使用 SVG。可以从同一份稿件导出可离线放映的 HTML。

首次使用请先看[在 PowerPoint 中启动](#在-powerpoint-中启动)。下载仓库或打开离线写作版不会自动在 PowerPoint 中注册插件。

![Slides MD 写作界面](docs/screenshots/editor.png)

## 2.2 写作与成稿

- 首次同步整稿从选中的幻灯片开始，按顺序复用已有页，只新增缺少的页。同步前核对页标题、写入位置和预计保留的手动对象。后续同步按关联关系更新。遇到不一致可选择更新关联页、复制到所选页或取消。
- 公式、图表、脚注和文献引用会在提交前核对。单页更新若影响其它页，将先提示联动更新。复制稿件页时会重新分配副本内的标签。表格数据多于表头时，先定位修正，再提交或导出。
- 即时模式可原位编辑单元格，Ctrl + 点击已解析的引用可定位定义。点击图片预览可以更改说明、替换、移除或等比调整显示宽度。跨页格式操作受保护，查找替换会跳过内嵌图片编码。
- 从「文件」选择「另存无源码 PPTX 副本」读取当前文稿，也可单独选择已保存的 PPTX。插件在本机重新打包并复查自己的文档设置，原件不变。仅支持常规、未签名、无宏、未加密的 PPTX，文件上限 128 MiB，解包后上限 256 MiB。副本仍会保留备注、隐藏页、图片替代文字、批注、作者信息及其他加载项。请在分享前自行检查这些内容。

- 用 Ctrl+Shift+O 打开大纲，搜索正文或页码，跳转、上移、下移和复制 Markdown 页面。调整顺序后可用 Ctrl+Z 恢复。
- 点击工具栏「＋」插入常用格式、链接、脚注和图片。粘贴截图或拖入本机图片会把数据嵌入 Markdown。选中表格后可增删行列、调整对齐、粘贴 Excel 区域或生成折线图和柱状图。详见[编辑与插图](docs/writing.md)。
- 用标签给公式、图和表编号，正文可跨页引用。文献与脚注按引用展开。示例见[引用指南](docs/references.md)。
- 在「幻灯片」预览下选择学术、工业或极简模板，点击斜箭头放大检查。模板的底色位于本页对象下层，覆盖母版视觉。写作字号默认 14 px，可在排版设置中独立调整。幻灯片正文字号默认 18 pt。

## 从一份样稿开始

1. 在插件中打开[科研示例](examples/calibration.md)，或从「文件」导入 UTF-8 编码的 `.md`、`.markdown`、`.txt`、`.tex`。也可以直接粘贴文字。单独一行 `---` 分页，`[br]` 强制换行。
2. 在即时渲染模式下，光标所在的片段或单元格会显示源码。点击已排版的公式或表格可回到源码，任务框可以直接勾选。切到源码视图可查看全部标记，两个视图共享撤销历史。
3. 点右上角的斜箭头打开独立写作窗口。可用「专注」隐藏右栏，或在支持全屏的宿主中进入全屏。通过「完成并返回」将稿件送回侧栏，按一次 Ctrl+Z 可以撤销这次稿件修改。关闭前请回传或导出修改。本机备份默认关闭。
4. 右栏默认显示当前页内容。点击「幻灯片」按实际绘制坐标检查表格、公式、换行与超页提示。窄窗从「预览」进入。主窗口可按宿主接口读取尺寸，独立窗口和浏览器的自动比例回退到 16:9，可在「排版」里手动选 4:3。预览不含母版背景和其他 PowerPoint 对象。
5. 选中一张幻灯片，使用「写入当前页」提交光标所在段，或选择「同步整稿」逐页检查映射后再确认。首次同步从当前 PPT 页开始复用，页数不足时再新增。模板将空白标题和内容占位符放在背景下方，保留手工对象。原页已有内容时，请检查与新内容的重叠。同步过程中请保持选区和文稿稳定。
6. 保存 PPTX 后可通过「文件 → 加载整稿源码」取回上次同步的内容。加载所选页源码会进入单页模式，防止用一页覆盖整稿。未提交的编辑请另存 Markdown。
7. 「文件 → 导出单文件 HTML 幻灯片」会内嵌排好的文字和媒体。方向键、空格、Home、End 控制翻页，F 切换全屏，O 打开目录，G 跳到指定页。目标设备的字体替换可能改变显示。

| 操作 | 快捷方式 |
| --- | --- |
| 加粗、斜体 | Ctrl+B、Ctrl+I |
| 查找与替换 | Ctrl+F |
| 撤销、重做 | Ctrl+Z、Ctrl+Y |
| LaTeX 命令提示 | 在编辑区输入 `\fr`，回车选中 `\frac`，Tab 切换参数 |
| 查阅常用语法 | 文件 → 写作指南与快捷键 |

### 输入与输出边界

支持 GFM 表格、任务、脚注、链接、提醒块、高亮、上下标、化学式、部分物理命令、跨页公式标签、Mermaid、TikZ、伪代码和常见 Beamer 结构。支持范围按[语法与渲染路径](DESIGN_SPEC.md)及[LaTeX 用例](docs/latex.md)验收。任意 TeX 工程、所有宏包、复杂文献格式和 Typora 全部交互仍有差距。原始脚本不会作为可执行 HTML 导入。

- 公式可以从源码重排。PowerPoint 内的公式为矢量图或兼容位图，不支持直接用原生公式编辑器修改。表格由文本框和线条组成，数据图表输出为 SVG 或兼容位图。请在 Markdown 中编辑表格结构与图表数据。
- 字体优先使用本机 Anthropic Serif 与 Noto Serif SC，保留用户已选字体。缺少时，输出默认回退到 Cambria 与宋体。专有本机字体没有随插件打包。代码、数学使用各自的排版字体。
- 同步以页 ID 和对象快照核对归属。缩短整稿时原页保留并解除关联。检测到文字、位置或尺寸冲突时先提示。重命名可使旧对象脱离管理。纯颜色、字体变化和多人并发编辑无法全面检测。第一次迁移旧版稿件请先另存副本。
- 编辑器撤销不等同于 PowerPoint 文档撤销。写入阶段出错会尝试撤回已确认的新对象，保留新建页供检查。若提示清理中断，请核对文稿后再次同步。
- 目标为 Windows Microsoft 365，需 [PowerPointApi 1.8](https://learn.microsoft.com/en-us/javascript/api/requirement-sets/powerpoint/powerpoint-api-requirement-sets) 和 [SharedRuntime 1.1](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/configure-your-add-in-to-use-a-shared-runtime)。独立窗口需要 DialogApi 1.2 与 DialogOrigin 1.1。矢量插入要求 [ImageCoercion 1.2](https://learn.microsoft.com/en-us/javascript/api/requirement-sets/common/image-coercion-requirement-sets)。

## 运行和验证

使用 Node.js 22.12+ 和 npm，建议 Node.js 24。在项目根目录运行以下命令。

```powershell
npm ci
npm run check
npm run build:writer
npm run test:browser
npm audit
```

- `npm run check` 执行类型检查、Jest 和生产模式构建。`npm run validate:manifest` 单独执行离线清单结构与命令绑定检查。浏览器测试在 Windows 上使用本机 Edge，包含注入模拟宿主的用例，不能替代 PowerPoint 实测。
- `npm run build:writer` 生成 `release/Slides-MD-Writer.html`，直接双击即可使用独立编辑、导入和导出。此版本没有 Office 连接。`npm run preview` 可在构建后用 http://127.0.0.1:4173/taskpane.html 预览插件页面。
- `npm run build` 生成 `dist`。本地调试清单使用 https://localhost:3000。正式部署需要配置自己的 HTTPS 源地址、托管全部构建文件，并向受控测试组分发生成的 `dist/manifest.xml`。目录内保留 MIT 授权和第三方声明。不要把本机开发清单发给客户。

### 在 PowerPoint 中启动

推荐使用 [HTTPS 托管版](https://ayumurephael.github.io/Slides_md/)。使用 Windows 版 Microsoft 365 PowerPoint，安装器依赖 .NET Framework 4.x。日常使用直接打开 PowerPoint，无需启动器、Node.js、本机服务或开发证书。

**安装器尚未签名**，Windows 可能提示「未知发布者」。如果系统拦截，或单位限制开发人员加载项，请由管理员分发 [HTTPS 清单](https://ayumurephael.github.io/Slides_md/manifest.xml)。无需更改脚本执行策略或关闭系统保护。

1. 下载 [Windows 图形安装器](https://ayumurephael.github.io/Slides_md/Slides-MD-Setup.exe)。可用 `Get-FileHash .\Slides-MD-Setup.exe -Algorithm SHA256` 对照[发布文件的 SHA-256 校验值](https://ayumurephael.github.io/Slides_md/Slides-MD-Setup.exe.sha256)。校验值用于核对文件，不能证明发布者身份。
2. 先导出未提交的 Markdown，保存文稿并完全退出 PowerPoint。若已注册本地开发版，请先从原项目移除开发版注册。两版共用一个加载项 ID，偏好和本机备份按网站地址分别保存。
3. 运行 `Slides-MD-Setup.exe`，为当前 Windows 用户安装。重新打开一份演示文稿，从「开始 → 加载项 → 开发人员加载项」选择 Slides MD。此后从功能区 **Slides MD → 打开编辑器** 进入。

网页会随通过测试的 `main` 分支更新。清单版本变更时，下载新版安装器并选择更新。也可在安装器中移除托管版注册，或回退到上一份本机清单。回退清单不会回退网站代码。

[完整 ZIP 包](https://ayumurephael.github.io/Slides_md/Slides-MD-Windows.zip)包含同一图形安装器、部署清单、许可及兼容原流程的管理脚本。脚本受本机执行策略限制。

### 本地开发与切回

仓库中的开发清单指向 `https://localhost:3000/taskpane.html`。GitHub 上的源码不会自动部署为 Office 加载项。首次使用时保存并关闭 PowerPoint，在仓库根目录打开 PowerShell。新克隆的仓库需要安装 Node.js 24，然后执行一次 `npm ci`。已装好依赖可跳过。

1. 在第一个 PowerShell 窗口运行 `node .\scripts\build.mjs --serve`（等同于 `npm run dev`）。首次启动时开发工具可能请求信任本机开发证书。确认来源后再操作。等到显示 `https://localhost:3000/taskpane.html`，使用期间保持窗口运行。
2. 在同一目录打开第二个 PowerShell 窗口，运行 `.\scripts\sideload.ps1 -Action Register`。脚本只注册当前 Windows 用户，拒绝覆盖已有注册，可用 `-WhatIf` 预览。
3. 启动 Windows 桌面版 Microsoft 365 PowerPoint，新建空白演示文稿。在「开始 → 加载项 → 开发人员加载项」中点「Slides MD」。加载后从功能区「Slides MD → 打开编辑器」进入。

**以后启动**只需重新运行第 1 步并打开 PowerPoint。注册被移除或更换项目目录后才需要重新注册。移动项目之前请先从原目录移除注册。

**如果按钮未出现**，检查注册命令是否成功，再彻底退出并重新打开 PowerPoint。若有按钮但窗格无法加载，先在浏览器检查本机页面能否正常打开且没有证书警告。仅运行 `npm run preview` 或打开单文件 HTML 无法连接 PowerPoint。

结束后关闭测试文稿，运行 `.\scripts\sideload.ps1 -Action Remove`，在开发服务器终端按 Ctrl+C。清理脚本只移除持有本次回执且路径和类型匹配的注册。开发证书独立管理。若证书为本次独占，请核对指纹后移除，避免影响其他 Office 项目。

### 生产构建

```powershell
$env:SLIDES_ORIGIN = 'https://slides.example.org'
npm run build
```

示例域名需要替换成实际部署域名，不带路径和结尾斜线。发布前需用目标母版、企业网络、典型文稿和支持的 Office 版本执行[验收清单](docs/verification.md)。当前交付范围不含账户、支付或上架。

在 Windows 上运行 `npm run build:hosted`，生成 GitHub Pages 站点、HTTPS 清单、图形安装器、SHA-256 校验值及完整 ZIP 包，输出到 `release/site`。GitHub Actions 在 `windows-latest` 构建并验证。PR 仅验证，通过测试的 `main` 分支由 Ubuntu 发布作业部署同一份构建产物。若网站出现回归，用经复核的修复或回退提交重新发布，并重启 PowerPoint。

## 数据与联网

「文件 → 本机备份」可自行开启。开启后，在编辑停顿约一秒或窗口隐藏时尝试写入当前浏览器或 WebView 的 IndexedDB，多个窗口共用存储时保留最近 20 个版本。备份包含明文原稿和嵌入式图片。可预览、恢复或清空。关闭开关会保留已有版本，清空会同时关闭。不同来源、用户配置和浏览器可能隔离数据。存储配额耗尽、清除站点数据或意外终止会影响恢复，重要稿件请另存 Markdown。

源码、映射和对象快照随 PowerPoint 文档设置保存。直接分享工作稿 PPTX 时也会分享这些数据，包括部分已脱离整稿的页面源码。界面会在本机保存字体和渲染质量偏好。导入前请评估外链内容的可信度。

Office 插件会加载微软 Office.js。公式和 Mermaid 在本地计算。外部图片需要 HTTPS 及允许跨源读取，TikZ 需要联网加载隔离的 TikZJax。离线写作版也只有在引用这些资源时才需要网络。没有插件自建的稿件上传服务。

## 设计与维护

- [架构、兼容矩阵与恢复流程](DESIGN_SPEC.md)
- [Typora 与编辑器能力对照](docs/editor-research.md)
- [开源演示工具对照](docs/presentation-research.md)
- [实测记录与发布前验收](docs/verification.md)
- [MIT 许可证](LICENSE)
