# 开发与发布

只想使用插件请看[安装指南](installation.md)。以下命令在仓库根目录执行。需要 Node.js 22.12 或更高版本及 npm，持续集成使用 Node.js 24。Windows 上的浏览器测试使用已安装的 Microsoft Edge。

## 从干净的检出开始

```powershell
npm ci
npm run check
npm run build:writer
npm run test:browser
```

- `npm run check` 依次执行 TypeScript 检查、Jest 用例、文档内部链接检查和生产模式构建。只核对清单和功能区绑定可用 `npm run validate:manifest`。
- `npm run build` 输出 `dist/`。随后执行 `npm run preview`，打开 http://127.0.0.1:4173/taskpane.html 检查界面。该预览没有 Office 连接。
- `npm run build:writer` 输出 `release/Slides-MD-Writer.html`。整套浏览器测试需要同时准备任务窗格和离线写作版，缺少产物时会报错。
- `npm run test:browser` 使用 Playwright。任务窗格测试通过[共用测试服务](../tests/fixtures/taskpane.js)读取 `dist/`，可用环境变量 `SLIDES_TEST_DIST` 指向另一份完整构建。播放器用例使用独立的内存构建，离线写作版直接加载本机文件。模拟宿主用例与[真实 PowerPoint 验收](verification.md)需要分别执行。

## 目录与改动入口

| 目录 | 职责 |
| --- | --- |
| [src/taskpane](../src/taskpane) · [src/commands](../src/commands) | 窗格入口、功能区命令和宿主连接 |
| [src/ui](../src/ui) | 编辑、预览、导航和本机备份。编辑器、图片、表格分别位于 `editor/`、`images/`、`tables/` |
| [src/core/document](../src/core/document) | Markdown 与 LaTeX 输入、分页、引用、校验及预览内容 |
| [src/core/layout](../src/core/layout) · [src/core/media](../src/core/media) | 文字与表格排版、页面主题、公式、图片和图表渲染 |
| [src/core/sync](../src/core/sync) | 比较更改、规划写入、管理页面映射和源稿快照 |
| [src/core/export](../src/core/export) | 单文件 HTML 及放映器 |
| [src/office](../src/office) | PowerPoint 接口、版式、独立窗口及无源码副本 |
| [src/types](../src/types) · [src/fonts](../src/fonts) | 中间表示、模块声明及字体管理 |
| [tests](../tests) | 浏览器回归测试。Jest 用例放在相应源码旁 |
| [scripts](../scripts) · [scripts/windows](../scripts/windows) | 构建、预览、打包、验收与 Windows 安装器 |

改动分页、标签解析或排版时，按[架构说明](architecture.md)核对内容预览、幻灯片预览、PowerPoint 和离线 HTML。修改排版规则还要检查差异引擎的 `LAYOUT_REVISION`，避免旧对象被误判为无需更新。

## 本地旁加载

托管版和开发版共用同一个加载项 ID。先导出未保存的稿件，保存并完全退出 PowerPoint。若当前已安装托管版，请先通过原安装器移除。按单位的证书及脚本策略操作。

1. 在第一个 PowerShell 窗口执行 `npm run dev`。首次运行可能请求信任本机开发证书。确认来源后，在浏览器检查 https://localhost:3000/taskpane.html ，使用期间保持服务运行。
2. 在第二个窗口执行 `.\scripts\sideload.ps1 -Action Register`。可加 `-WhatIf` 预览。脚本使用仓库根目录的 [manifest.xml](../manifest.xml)，仅注册当前用户，拒绝覆盖已有值。
3. 重新启动 PowerPoint，打开文稿，在「开始 → 加载项 → 开发人员加载项」选择 Slides MD。后续使用时启动开发服务即可。
4. **移动项目或切回托管版前**，退出 PowerPoint，在原目录执行 `.\scripts\sideload.ps1 -Action Remove`，然后用 Ctrl+C 停止服务。回执与原清单绝对路径绑定。脚本不会删除开发证书。切回托管版需要重新运行[安装器](installation.md)。

## 发布与回退

- **自有 HTTPS 域名**。将 `$env:SLIDES_ORIGIN` 设为实际的 HTTPS 源地址，不含路径或结尾斜线，再运行 `npm run build`。部署整份 `dist/`，向受控用户分发生成的 `dist/manifest.xml`。根目录的清单仅供本机开发。
- **项目 GitHub Pages**。在 Windows 上运行 `npm run build:hosted`。该构建使用仓库固定的 Pages 地址和 .NET Framework 4.x 编译器，产物放在 `release/site/`。里面包含网站、清单、安装器、SHA-256 校验值及 ZIP 包。版本变更时同步更新 `package.json`、锁文件和清单的四段版本。
- **自动发布**。[工作流](../.github/workflows/check.yml)在 Windows 上构建、运行测试并执行 `npm audit --audit-level=high`。安装器生命周期测试限 GitHub 托管的临时 Windows 环境。PR 仅验证，原仓库的 `main` 通过后由 Ubuntu 作业核对摘要，发布同一份站点产物。
- **回退范围**。安装器回退的是本机清单。若网页代码出现回归，提交修复或回退对应的代码改动，等发布完成后重启 PowerPoint。

## 本地文件

`node_modules/`、`dist/`、`release/`、`coverage/` 和 `test-results/` 不纳入版本控制。Playwright 每次运行会清理自己的结果目录。真实文稿、测试样本和本机脚本请另存，避免放进会被测试或构建覆盖的目录。不要提交本机权限配置、开发证书、密钥或含用户数据的文稿。
