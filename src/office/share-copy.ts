import { strFromU8, strToU8, unzipSync, zipSync, type Unzipped } from "fflate";

const identity = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const maxPackage = 128 * 1024 * 1024;
const packageType = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const mime = packageType + ".main+xml";
const extensionNamespace = "http://schemas.microsoft.com/office/webextensions/webextension/2010/11";

function readXML(bytes: Uint8Array) {
  const source = strFromU8(bytes);
  if (/<!DOCTYPE/i.test(source)) throw new Error("不支持包含文档类型声明的 Office 部件。");
  const doc = new DOMParser().parseFromString(source, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("无法读取 PPTX 中的 XML 数据。");
  return doc;
}

function unpack(data: Uint8Array) {
  if (data.length > maxPackage) throw new Error("演示文稿超过 128 MiB，请先另存精简的 PPTX 工作副本。");
  let total = 0;
  const names = new Set<string>();
  const parts = unzipSync(data, { filter: entry => {
    const name = entry.name.toLowerCase();
    if (names.size >= 12000 || (total += entry.originalSize) > 256 * 1024 * 1024) {
      throw new Error("PPTX 解包内容过大，请先压缩文稿中的媒体。");
    }
    if (names.has(name) || /(^\/|\\|(^|\/)(?:\.{1,2}|__proto__|constructor|prototype)(\/|$))/.test(name)) {
      throw new Error("PPTX 内部路径重复或不可识别。");
    }
    if (/^_xmlsignatures\/|vbaproject\.bin$/.test(name)) throw new Error("请使用未签名、不含宏的 PPTX 副本。");
    names.add(name);
    return true;
  } });
  if (!parts["ppt/presentation.xml"] || !parts["[Content_Types].xml"] ||
      !Array.from(readXML(parts["[Content_Types].xml"]).getElementsByTagNameNS("*", "Override"))
        .some(e => e.getAttribute("PartName") === "/ppt/presentation.xml" && e.getAttribute("ContentType") === mime) ||
      readXML(parts["ppt/presentation.xml"]).documentElement.localName !== "presentation") {
    throw new Error("仅支持常规 PowerPoint .pptx 文件。");
  }
  return parts;
}

// Preserve slide XML, related media, Office relationship IDs and other add-ins.
// Remove the complete properties collection contents, including orphaned keys
// from previously detached or deleted slides and unrecognized legacy versions.
function scrub(parts: Unzipped, verifyOnly: boolean) {
  const types = readXML(parts["[Content_Types].xml"]);
  const extensions = new Set(Object.keys(parts).filter(path => /webextensions?\/[^/]+\.xml$/i.test(path)));
  for (const node of Array.from(types.getElementsByTagNameNS("*", "Override"))) {
    if (node.getAttribute("ContentType") === "application/vnd.ms-office.webextension+xml") {
      extensions.add(decodeURIComponent(node.getAttribute("PartName") || "").replace(/^\//, ""));
    }
  }
  let count = 0;
  for (const path of extensions) {
    if (!Object.prototype.hasOwnProperty.call(parts, path)) throw new Error("PPTX 缺少声明的加载项数据。");
    const xml = readXML(parts[path]);
    const root = xml.documentElement;
    const refs = Array.from(root.children).filter(e => e.localName === "reference" && e.namespaceURI === extensionNamespace);
    const ours = refs.length === 1 && refs[0].getAttribute("id")?.replace(/[{}]/g, "").toLowerCase() === identity;
    const keys = Array.from(xml.getElementsByTagNameNS("*", "property"));
    const hasKeys = keys.some(key => /^slidemd_/i.test(key.getAttribute("name") || ""));
    if (!ours) {
      if (hasKeys) throw new Error("发现归属不明的同名设置，已停止导出。");
      continue;
    }
    if (root.namespaceURI !== extensionNamespace || root.localName !== "webextension") {
      throw new Error("无法识别本插件的存储格式。");
    }
    if (verifyOnly && keys.length) throw new Error("副本仍含插件数据，已停止下载。");
    if (!verifyOnly) {
      count += keys.length;
      for (const list of Array.from(xml.getElementsByTagNameNS(extensionNamespace, "properties"))) {
        while (list.firstChild) list.removeChild(list.firstChild);
      }
      parts[path] = strToU8(new XMLSerializer().serializeToString(xml));
    }
  }
  return count;
}

export function cleanCopy(data: Uint8Array) {
  const parts = unpack(data);
  const count = scrub(parts, false);
  const bytes = zipSync(parts, { level: 1 });
  // Reopen what will actually be downloaded, rather than trusting the in-memory DOM.
  scrub(unpack(bytes), true);
  return { bytes, count };
}

function officeResult<T>(start: (cb: (result: Office.AsyncResult<T>) => void) => void) {
  return new Promise<T>((resolve, reject) => start(result => {
    if (result.status === Office.AsyncResultStatus.Succeeded) resolve(result.value);
    else reject(new Error(result.error?.message || "PowerPoint 无法提供文稿快照。"));
  }));
}

export async function readPresentation() {
  const doc = Office.context.document;
  if (!doc.getFileAsync) throw new Error("此宿主不能读取快照，请保存后从文件菜单选择本地 PPTX。");
  const file = await officeResult<Office.File>(done =>
    doc.getFileAsync(Office.FileType.Compressed, { sliceSize: 1024 * 1024 }, done));
  try {
    if (file.size > maxPackage) throw new Error("演示文稿超过 128 MiB，请先压缩媒体。");
    const bytes = new Uint8Array(file.size);
    let offset = 0;
    for (let i = 0; i < file.sliceCount; i++) {
      const slice = await officeResult<Office.Slice>(done => file.getSliceAsync(i, done));
      if (slice.index !== i || slice.size !== slice.data.length) throw new Error("PowerPoint 快照分片不完整。");
      bytes.set(slice.data, offset);
      offset += slice.size;
    }
    if (offset !== bytes.length) throw new Error("PowerPoint 快照读取不完整。");
    return bytes;
  } finally {
    await officeResult<void>(done => file.closeAsync(done));
  }
}

export async function shareCopy(confirm: (title: string, details: string, accept: string) => Promise<boolean>, file?: File) {
  if (file && file.size > maxPackage) throw new Error("仅支持不超过 128 MiB 的 PPTX。");
  const source = file ? new Uint8Array(await file.arrayBuffer()) : await readPresentation();
  const { bytes, count } = cleanCopy(source);
  const ok = await confirm("检查无源码副本",
    (file?.name || "当前 PowerPoint 文稿") + "\n已从副本移除 " + count + " 条 Slides MD 设置并重新核验。原文件保持不变。\n" +
    "副本不支持加载原稿，仍包含 PPT 页面、备注、隐藏页、批注、图片替代文字（可能含公式或图表数据）、文档属性及其他加载项数据。请另行检查这些内容。未写入的编辑不在副本内。", "下载副本");
  if (!ok) return false;
  const a = document.createElement("a");
  a.download = (file?.name.replace(/\.pptx$/i, "") || "Slides-MD") + "-无源码.pptx";
  a.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: packageType }));
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  return true;
}
