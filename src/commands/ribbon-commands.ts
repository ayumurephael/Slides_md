import { preferred } from "../fonts/font-catalog";

const zh = {
  NotoSerifSC: preferred.zh,
  MSYaHei: "微软雅黑", SimSun: "宋体", SimHei: "黑体", KaiTi: "楷体",
  FangSong: "仿宋", STZhongSong: "华文中宋", STKaiTi: "华文楷体", STSong: "华文宋体",
};
const en = {
  AnthropicSerif: preferred.en,
  Calibri: "Calibri", Arial: "Arial", TimesNewRoman: "Times New Roman", Verdana: "Verdana",
  Georgia: "Georgia", Tahoma: "Tahoma", SegoeUI: "Segoe UI", Cambria: "Cambria",
};

export type RibbonFont = "selectedZhFont" | "selectedEnFont";

/** Route all actions to the pane controller, including its write lock and diagnostics. */
export function registerRibbonCommands(
  render: () => Promise<void>,
  changeFont: (key: RibbonFont, name: string) => void,
): void {
  const register = (name: string, run: () => void | Promise<void>) => {
    Office.actions.associate(name, async (event: Office.AddinCommands.Event) => {
      try {
        await run();
      } finally {
        event.completed();
      }
    });
  };
  register("RenderToSlide", render);
  for (const [id, name] of Object.entries(zh)) register("SetZhFont_" + id, () => changeFont("selectedZhFont", name));
  for (const [id, name] of Object.entries(en)) register("SetEnFont_" + id, () => changeFont("selectedEnFont", name));
}
