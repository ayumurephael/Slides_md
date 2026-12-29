# 安装、更新与回退

[返回首页](../README.md) · [发布页](https://ayumurephael.github.io/Slides_md/) · [浏览器试写](https://ayumurephael.github.io/Slides_md/taskpane.html)

## 选择使用方式

| 使用方式 | 如何打开 | 能否写入 PowerPoint |
| --- | --- | --- |
| Windows 托管版 | 按[首次启动步骤](../README.md#在-powerpoint-中启动)安装，在 PowerPoint 功能区打开 | 可以 |
| 浏览器试写 | 直接打开上方试写链接，可导入 Markdown、预览和导出 HTML | 不能 |
| 离线写作版 | 双击[本地构建](development.md)生成的 `release/Slides-MD-Writer.html` | 不能 |
| 开发版 | 在本机运行 HTTPS 服务，注册仓库根目录的清单 | 可以，和托管版共用一个加载项 ID |

托管版与开发版只能注册一个。切换前先导出未提交的 Markdown，保存文稿并完全退出 PowerPoint。两个网站地址的偏好与备份相互独立。

## 核对下载文件

[安装器](https://ayumurephael.github.io/Slides_md/Slides-MD-Setup.exe)和[完整 ZIP 包](https://ayumurephael.github.io/Slides_md/Slides-MD-Windows.zip)包含相同的安装程序。ZIP 包另含清单、许可和管理脚本。使用图形安装器无需运行脚本。

在下载目录中打开 PowerShell，计算文件摘要，与[发布的 SHA-256](https://ayumurephael.github.io/Slides_md/Slides-MD-Setup.exe.sha256) 比较。

```powershell
Get-FileHash .\Slides-MD-Setup.exe -Algorithm SHA256
```

摘要用于检查文件是否一致，无法证明发布者身份。安装器尚未签名。如果系统拦截，请联系管理员，保留现有系统保护和脚本执行策略。

## 更新、回退与卸载

网页随通过验证的主分支更新。清单版本变化时，下载新版安装器。完成操作后重新打开 PowerPoint。

- **更新**会替换当前用户的托管清单。
- **回退**需要已有的上一份本机清单，只切换清单版本。网页代码仍来自当前发布站点。
- **卸载**移除托管版注册。若使用本地开发版，请按[本地旁加载](development.md#本地旁加载)说明从注册它的项目目录移除。

## 常见问题

| 现象 | 先检查什么 |
| --- | --- |
| 找不到功能区按钮 | 确认运行安装器的账户与打开 PowerPoint 的账户一致。完全退出并重启后，在「开始 → 加载项 → 开发人员加载项」首次选择 Slides MD。 |
| 窗格无法打开 | 确认能访问[托管页面](https://ayumurephael.github.io/Slides_md/taskpane.html)和微软 Office.js。若地址指向 localhost，请核对是否仍注册了开发版。 |
| 可以编辑但没有写入按钮 | 浏览器试写和离线写作版没有宿主连接。先导出 Markdown，再在 PowerPoint 加载项内导入。 |
| 提示已有注册 | 核对托管版、开发版或管理员部署的来源，使用原安装方式移除冲突注册。 |
| 更换仓库目录后无法使用开发版 | 本地注册引用原目录的 `manifest.xml`。移动前从原目录移除注册，再在新目录注册。托管安装器的注册独立于仓库位置。 |

宿主目标为 Windows 桌面版 Microsoft 365 PowerPoint，清单要求 PowerPointApi 1.8 和 SharedRuntime 1.1。矢量图、独立窗口和其他能力的检查见[架构说明](architecture.md)。
