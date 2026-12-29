import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, highlightActiveLine, keymap, lineNumbers, placeholder } from "@codemirror/view";
import {
  defaultKeymap, history, historyKeymap, isolateHistory, redo, redoDepth, undo, undoDepth,
} from "@codemirror/commands";
import { defaultHighlightStyle, foldGutter, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { tags } from "@lezer/highlight";
import { liveMarkdown, syntax } from "./live-markdown";
import { indexedDocument } from "../draft";
import { writingTools } from "../writing-tools";
import { tableTools } from "../tables/table-tools";
import { embeddedImages } from "../images/embedded-images";
import { localImages } from "../images/image-input";
import { createInsertMenu } from "./insert-menu";
import { formatNotices, wrapSelection } from "./format-actions";

type SelectionListener = (offset: number) => void;
type ContentListener = (doc: ReturnType<typeof indexedDocument>, offset: number) => void;

const sourceMode = [lineNumbers(), foldGutter(), highlightActiveLine()];
const liveMode = [liveMarkdown, EditorView.editorAttributes.of({ class: "cm-live" })];
// Prefix, selected placeholder, suffix. All three are inserted as one edit.
const snippets = new Map<string, [string, string, string]>([
  ["heading", ["# ", "研究标题", "\n\n"]],
  ["formula", ["$$\n", "E = mc^2", "\n$$\n"]],
  ["table", ["| 参数 | 数值 | 单位 |\n| --- | --- | --- |\n| ", "温度", " | 25 | °C |\n"]],
]);
const style = HighlightStyle.define([
  ...defaultHighlightStyle.specs.filter(spec => spec.tag !== tags.heading),
  { tag: tags.heading, color: "#232923", fontWeight: "700" },
  { tag: tags.monospace, color: "#a24124" },
  { tag: tags.link, color: "#994426" },
]);

/** One CodeMirror instance owns both the document and its undo history. */
export function createEditor(parent: HTMLElement) {
  const access = new Compartment();
  const mode = new Compartment();
  const images = localImages();
  let live = true;
  const undoButton = document.querySelector<HTMLButtonElement>("#undo")!;
  const redoButton = document.querySelector<HTMLButtonElement>("#redo")!;
  let onEdit: ContentListener;
  let onMove: SelectionListener;
  const permissions = (locked: boolean) => [
    EditorView.editable.of(!locked),
    EditorState.readOnly.of(locked),
  ];
  const stateFor = (doc: string) => EditorState.create({
    doc,
    extensions: [
      access.of(permissions(false)),
      history(), EditorView.lineWrapping,
      writingTools, formatNotices, tableTools, images.paste, embeddedImages,
      markdown({ codeLanguages: languages, extensions: syntax, pasteURLAsLink: false }),
      mode.of(live ? liveMode : sourceMode),
      keymap.of([
        { key: "Mod-b", run: () => { wrap("**"); return true; } },
        { key: "Mod-i", run: () => { wrap("*"); return true; } },
        { key: "Mod-k", run: () => { insertMenu.link(); return true; } },
        ...historyKeymap, ...defaultKeymap,
      ]),
      syntaxHighlighting(style),
      EditorView.contentAttributes.of({
        "aria-label": "Markdown 编辑器",
        spellcheck: "false",
      }),
      placeholder("输入或粘贴 Markdown、LaTeX…"),
      EditorView.updateListener.of(({ state, docChanged, selectionSet }) => {
        if (docChanged) {
          undoButton.disabled = !undoDepth(state);
          redoButton.disabled = !redoDepth(state);
          onEdit?.(indexedDocument(state.doc), state.selection.main.head);
        } else if (selectionSet) {
          onMove?.(state.selection.main.head);
        }
      }),
    ],
  });
  const view = new EditorView({ parent, state: stateFor("") });
  const insertMenu = createInsertMenu(view, images.attach(view));

  undoButton.onclick = () => { undo(view); view.focus(); };
  redoButton.onclick = () => { redo(view); view.focus(); };

  function jump(offset: number) {
    view.dispatch({ selection: { anchor: offset }, effects: EditorView.scrollIntoView(offset, { y: "start" }) });
    view.focus();
  }

  function edit(from: number, to: number, insert: string, anchor: number, head = anchor) {
    if (view.state.readOnly) return;
    view.dispatch({
      changes: { from, to, insert }, selection: { anchor, head }, scrollIntoView: true,
      annotations: isolateHistory.of("full"),
    });
    view.focus();
  }

  function wrap(marker: string) {
    if (view.compositionStarted || view.state.readOnly) return;
    view.dispatch(wrapSelection(view.state, marker));
    view.focus();
  }

  return {
    listen(edit: ContentListener, move: SelectionListener) {
      onEdit = edit;
      onMove = move;
    },
    setValue(source: string) {
      // Undo history belongs to a single draft. Ctrl+Z must never switch from
      // a single-slide document back into the preceding deck or vice versa.
      view.setState(stateFor(source));
      undoButton.disabled = redoButton.disabled = true;
      onEdit(indexedDocument(view.state.doc), 0);
    },
    jump, wrap,
    insertSnippet(name: string) {
      const parts = snippets.get(name);
      if (!parts || view.state.doc.length || view.compositionStarted) return;
      const [before, selected, after] = parts;
      edit(0, 0, before + selected + after, before.length, before.length + selected.length);
    },
    setLive(enabled: boolean) {
      live = enabled;
      view.dispatch({ effects: mode.reconfigure(live ? liveMode : sourceMode) });
    },
    applyRevision(source: string, offset: number) {
      // Outline changes and writer submissions both undo as a single edit.
      view.dispatch({
        changes: source === view.state.doc.toString() ? undefined :
          { from: 0, to: view.state.doc.length, insert: source },
        selection: { anchor: offset }, scrollIntoView: true,
        annotations: isolateHistory.of("full"),
      });
    },
    split() {
      const { head } = view.state.selection.main;
      // A page break inserts at the caret. Never erase a selection.
      const delimiter = "\n\n---\n\n";
      edit(head, head, delimiter, head + delimiter.length);
    },
    lock(locked: boolean) {
      view.dispatch({ effects: access.reconfigure(permissions(locked)) });
    },
    focus: () => { view.requestMeasure(); view.focus(); },
  };
}
