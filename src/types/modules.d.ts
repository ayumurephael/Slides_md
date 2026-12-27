declare module "markdown-it-ins" {
  import MarkdownIt from "markdown-it";
  const plugin: MarkdownIt.PluginSimple;
  export default plugin;
}

declare module "*.css";
declare module "*.md" {
  const source: string;
  export default source;
}

declare module "markdown-it-emoji" {
  import MarkdownIt from "markdown-it";
  export const full: MarkdownIt.PluginWithOptions;
}
declare module "markdown-it-mark" {
  import MarkdownIt from "markdown-it";
  const plugin: MarkdownIt.PluginSimple;
  export default plugin;
}
declare module "markdown-it-sub" {
  import MarkdownIt from "markdown-it";
  const plugin: MarkdownIt.PluginSimple;
  export default plugin;
}
declare module "markdown-it-sup" {
  import MarkdownIt from "markdown-it";
  const plugin: MarkdownIt.PluginSimple;
  export default plugin;
}
declare module "markdown-it-footnote" {
  import MarkdownIt from "markdown-it";
  const plugin: MarkdownIt.PluginSimple;
  export default plugin;
}
