import { readFileSync } from "node:fs";
import { DOMParser, onWarningStopParsing, type Element } from "@xmldom/xmldom";
import { registerRibbonCommands } from "../commands/ribbon-commands";

// Offline structural checks only. No manifest or document is sent to an online validator.
const xml = readFileSync("manifest.xml", "utf8");
const doc = new DOMParser({ onError: onWarningStopParsing }).parseFromString(xml, "application/xml");
const all = (name: string) => Array.from(doc.getElementsByTagName(name));
const one = (name: string) => {
  const matches = all(name);
  expect(matches).toHaveLength(1);
  return matches[0];
};
const children = (node: Element) => Array.from(node.children, child => child.tagName);
const origin = "https://localhost:3000";

test("the task pane has a single PowerPoint VersionOverridesV1_0 and long-lived shared runtime", () => {
  expect(one("OfficeApp").getAttribute("xsi:type")).toBe("TaskPaneApp");
  expect(one("Id").textContent).toBe("a1b2c3d4-e5f6-7890-abcd-ef1234567890");
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  expect(one("Version").textContent).toBe(version + ".0");
  expect(one("Permissions").textContent).toBe("ReadWriteDocument");
  const requirements = Object.fromEntries(all("Set").map(s => [s.getAttribute("Name"), s.getAttribute("MinVersion")]));
  expect(requirements).toMatchObject({ PowerPointApi: "1.8", SharedRuntime: "1.1" });
  const overrides = one("VersionOverrides");
  expect(overrides.namespaceURI).toBe("http://schemas.microsoft.com/office/taskpaneappversionoverrides");
  expect(overrides.getAttribute("xsi:type")).toBe("VersionOverridesV1_0");
  expect(children(overrides)).toEqual(["Hosts", "Resources"]);
  const [base, host] = all("Host");
  expect(base.getAttribute("Name")).toBe("Presentation");
  expect(host.getAttribute("xsi:type")).toBe("Presentation");
  expect(children(host)).toEqual(["Runtimes", "DesktopFormFactor"]);
  expect(one("Runtime").getAttribute("lifetime")).toBe("long");
  const [source, pane] = all("SourceLocation");
  expect(source.getAttribute("DefaultValue")).toBe(origin + "/taskpane.html");
  for (const element of [one("Runtime"), one("FunctionFile"), pane]) {
    expect(element.getAttribute("resid")).toBe("Taskpane.Url");
  }
  const url = all("bt:Url").find(node => node.getAttribute("id") === "Taskpane.Url");
  expect(url?.getAttribute("DefaultValue")).toBe(source.getAttribute("DefaultValue"));
  expect(children(one("CustomTab"))).toEqual(["Group", "Group", "Group", "Label"]);
});

test("every ribbon resource resolves to the correct resource group", () => {
  const ids = all("*").filter(n => n.hasAttribute("id"));
  const elements = new Map(ids.map(node => [node.getAttribute("id"), node]));
  expect(elements.size).toBe(ids.length);
  for (const node of all("*").filter(n => n.hasAttribute("resid"))) {
    const key = node.getAttribute("resid")!;
    expect(key.length).toBeLessThanOrEqual(32);
    const resource = elements.get(key);
    expect(resource?.getAttribute("DefaultValue")).toBeTruthy();
    const group = node.tagName === "bt:Image" ? "bt:Images"
      : node.tagName === "Description" ? "bt:LongStrings"
      : ["Label", "Title"].includes(node.tagName) ? "bt:ShortStrings" : "bt:Urls";
    expect(resource?.parentNode?.nodeName).toBe(group);
  }
});

test("ribbon buttons and menus have distinct artwork at every size, including nested font shortcuts", () => {
  const sizes = [16, 32, 80];
  const artwork = { Icon: "icon", Edit: "edit", Present: "present", ZhFont: "font-zh", EnFont: "font-en" };
  const commands: Record<string, keyof typeof artwork> = {
    RenderGroup: "Icon", ShowEditorButton: "Edit", RenderButton: "Present",
    ZhFontGroup: "ZhFont", ZhFontMenu: "ZhFont", EnFontGroup: "EnFont", EnFontMenu: "EnFont",
  };
  for (const node of [...all("Group"), ...all("Control"), ...all("Item")]) {
    const id = node.getAttribute("id")!;
    const prefix = node.tagName === "Item" ? id.split("_")[0] : commands[id];
    const icon = Array.from(node.children).find(child => child.tagName === "Icon")!;
    expect(Array.from(icon.children, img => [img.getAttribute("size"), img.getAttribute("resid")]))
      .toEqual(sizes.map(size => [String(size), `${prefix}.${size}x${size}`]));
  }
  expect(one("IconUrl").getAttribute("DefaultValue")).toBe(origin + "/assets/icon-32.png");
  expect(one("HighResolutionIconUrl").getAttribute("DefaultValue")).toBe(origin + "/assets/icon-80.png");
  const images = new Map(Array.from(one("bt:Images").children, node =>
    [node.getAttribute("id"), node.getAttribute("DefaultValue")]));
  for (const size of sizes) {
    const distinct = new Set<string>();
    for (const [id, name] of Object.entries(artwork)) {
      const file = `assets/${name}-${size}.png`;
      expect(images.get(`${id}.${size}x${size}`)).toBe(origin + "/" + file);
      const png = readFileSync(file);
      expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
      expect(png[25]).toBe(6); // Truecolor with alpha.
      distinct.add(png.toString("base64"));
    }
    expect(distinct.size).toBe(Object.keys(artwork).length);
  }
});

test("the 19 function actions match the shared runtime handlers and signal completion", async () => {
  const actions = new Map<string, (event: { completed: () => void }) => Promise<void>>();
  Object.assign(globalThis, { Office: { actions: { associate: actions.set.bind(actions) } } });
  const render = jest.fn(async () => {});
  const change = jest.fn();
  registerRibbonCommands(render, change);
  const names = all("FunctionName").map(fn => fn.textContent!);
  expect(names).toHaveLength(19);
  expect([...names].sort()).toEqual([...actions.keys()].sort());
  for (const name of names) {
    const completed = jest.fn();
    await actions.get(name)!({ completed });
    expect(completed).toHaveBeenCalledTimes(1);
  }
  expect(render).toHaveBeenCalledTimes(1);
  // Commands were invoked in manifest order. A swapped handler must fail even
  // when both fonts are still present somewhere in the ribbon.
  const labels = new Map(all("bt:String").map(node => [node.getAttribute("id"), node.getAttribute("DefaultValue")]));
  const expected = all("Item").map(item => {
    const label = item.getElementsByTagName("Label")[0].getAttribute("resid");
    const key = item.getAttribute("id")!.startsWith("ZhFont_") ? "selectedZhFont" : "selectedEnFont";
    return [key, labels.get(label)];
  });
  expect(change.mock.calls).toEqual(expected);
});

test.each([
  ["ZhFontMenu", "Noto Serif SC", "SetZhFont_NotoSerifSC"],
  ["EnFontMenu", "Anthropic Serif", "SetEnFont_AnthropicSerif"],
])("%s lists the preferred font first and keeps all eight previous shortcuts", (menuId, font, command) => {
  const menu = all("Control").find(node => node.getAttribute("id") === menuId)!;
  const items = menu.getElementsByTagName("Item");
  expect(items).toHaveLength(9);
  const labelId = items[0].getElementsByTagName("Label")[0].getAttribute("resid");
  const label = all("bt:String").find(node => node.getAttribute("id") === labelId);
  expect(label?.getAttribute("DefaultValue")).toBe(font);
  expect(items[0].getElementsByTagName("FunctionName")[0].textContent).toBe(command);
});
