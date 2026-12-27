import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { buildSetup } from "./windows/build-setup.mjs";

export async function packageSite(root, dist, site) {
  const manifest = await readFile(join(dist, "manifest.xml"), "utf8");
  const version = JSON.parse(await readFile(join(root, "package.json"), "utf8")).version;
  if (manifest.includes("localhost") || !manifest.includes("<Version>" + version + ".0</Version>") ||
      !manifest.includes("<AppDomain>" + new URL(site).origin + "</AppDomain>") ||
      manifest.split(site + "/taskpane.html").length !== 3) throw Error("发布地址或版本不一致。");
  for (const url of manifest.matchAll(/DefaultValue="(https:[^"]+)"/g)) {
    if (url[1] === site) continue;
    if (!url[1].startsWith(site + "/")) throw Error("不允许外部清单资源。");
    await readFile(join(dist, url[1].slice(site.length + 1)));
  }
  const exe = await buildSetup(root, dist, version);
  const file = "Slides-MD-Setup.exe";
  const checksum = createHash("sha256").update(exe).digest("hex") + "  " + file + "\n";
  await writeFile(join(dist, file), exe);
  await writeFile(join(dist, file + ".sha256"), checksum);
  const pack = {
    [file]: exe,
    [file + ".sha256"]: strToU8(checksum),
    "manifest.xml": strToU8(manifest),
    "Manage-SlidesMD.ps1": strToU8((await readFile(join(root, "scripts/manage-hosted.ps1"), "utf8"))
      .replace("HOSTED_MANIFEST_SHA256", createHash("sha256").update(manifest).digest("hex").toUpperCase())),
    "LICENSE.txt": await readFile(join(root, "LICENSE")),
    "Readme.txt": strToU8("\uFEFFSlides MD " + version + " · Windows Microsoft 365 PowerPoint\r\n" +
      "图形安装器 Slides-MD-Setup.exe 尚未签名，系统可能提示未知发布者。若受限制，请联系管理员分发清单。\r\n" +
      "如有开发版注册，先用原目录脚本移除。保存并退出 PowerPoint，运行图形安装器。首次从「开始 → 加载项 → 开发人员加载项」选择 Slides MD。\r\n" +
      "正文、公式和图片在本机处理。使用时需能访问 " + site + " 和微软 Office.js。\r\n" +
      "安装器可更新、回退上一份清单或移除本用户的注册，不会清除备份或修改 PPT。回退清单不会回退网站。脚本工具仅供策略允许的环境使用。\r\n" +
      "若单位限制开发加载项或脚本，请由管理员分发 manifest.xml。不要关闭系统保护。"),
  };
  for (const action of ["Install", "Update", "Rollback", "Remove", "Status"]) {
    pack[action + ".cmd"] = strToU8('@echo off\r\nsetlocal\r\n' +
      '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -File "%~dp0Manage-SlidesMD.ps1" ' +
      action + '\r\nset "RESULT=%ERRORLEVEL%"\r\npause\r\nexit /b %RESULT%\r\n');
  }
  const installer = join(root, "release", "Slides-MD-Windows");
  await mkdir(installer, { recursive: true });
  for (const [name, bytes] of Object.entries(pack)) await writeFile(join(installer, name), bytes);
  await writeFile(join(dist, "Slides-MD-Windows.zip"), zipSync(pack));
  const home = await readFile(join(root, "scripts/site.html"), "utf8");
  await writeFile(join(dist, "index.html"), home.replaceAll("{{version}}", version));
  await writeFile(join(dist, "version.json"), JSON.stringify({ version, commit: process.env.GITHUB_SHA || "local" }));
}
