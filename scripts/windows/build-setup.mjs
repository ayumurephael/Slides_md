import { access, readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

// ICO directory followed by the same three PNG resources used on the ribbon.
async function makeIcon(root) {
  const sizes = [16, 32, 80];
  const files = await Promise.all(sizes.map(size => readFile(join(root, "assets", "icon-" + size + ".png"))));
  const header = Buffer.alloc(6 + 16 * files.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(files.length, 4);
  let offset = header.length;
  files.forEach((file, i) => {
    const pos = 6 + i * 16;
    header[pos] = header[pos + 1] = sizes[i];
    header.writeUInt16LE(1, pos + 4);
    header.writeUInt16LE(32, pos + 6);
    header.writeUInt32LE(file.length, pos + 8);
    header.writeUInt32LE(offset, pos + 12);
    offset += file.length;
  });
  return Buffer.concat([header, ...files]);
}

export async function buildSetup(root, dist, version) {
  if (process.platform !== "win32") throw Error("完整发布包需要 Windows 和 .NET Framework 4.x 编译器。");
  const framework = join(process.env.SystemRoot, "Microsoft.NET");
  const compiler = join(framework, "Framework64", "v4.0.30319", "csc.exe");
  const csc = await access(compiler).then(() => compiler, () => join(framework, "Framework", "v4.0.30319", "csc.exe"));
  const work = join(root, "release", "setup-build");
  const src = join(root, "scripts", "windows");
  await mkdir(work, { recursive: true });
  const icon = join(work, "SlidesMD.ico");
  const metadata = join(work, "Version.cs");
  const exe = join(work, "Slides-MD-Setup.exe");
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("无效的安装器版本号。");
  await writeFile(icon, await makeIcon(root));
  await writeFile(metadata, '[assembly: System.Reflection.AssemblyVersion("' + version + '.0")]');
  try {
    await run(csc, [
      "/nologo", "/target:winexe", "/platform:anycpu", "/optimize+", "/codepage:65001", "/utf8output",
      "/reference:System.Windows.Forms.dll", "/reference:System.Drawing.dll", "/reference:System.Xml.dll",
      "/out:" + exe, "/win32icon:" + icon, "/win32manifest:" + join(src, "Setup.manifest"),
      "/resource:" + join(dist, "manifest.xml") + ",SlidesMD.Manifest", metadata,
      ...["Installer.cs", "SetupForm.cs", "Program.cs"].map(name => join(src, name)),
    ], { windowsHide: true });
    await run(exe, ["--verify"], { windowsHide: true, timeout: 15000 });
  } catch (error) {
    throw Error([error.message, error.stdout, error.stderr].filter(Boolean).join("\n"));
  }
  return readFile(exe);
}
