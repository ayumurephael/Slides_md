import { EditorSelection, EditorState, type Transaction } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { getSearchQuery, replaceAll, replaceNext, SearchQuery, setSearchQuery } from "@codemirror/search";
import type { EditorView } from "@codemirror/view";
import { writingTools } from "../writing-tools";
import { searchSummary } from "./search-protection";

const png = "data:image/png;base64," + "AZ12".repeat(1100);
const inline = "![" + "A" + "](" + png + ' "width=80")';
const original = "A\n" + inline + "\nA";
function create(doc: string, query: SearchQuery) {
  let state = EditorState.create({ doc, extensions: [writingTools, history()] });
  state = state.update({ effects: setSearchQuery.of(query) }).state;
  return {
    get state() { return state; },
    dispatch(transaction: Transaction | Parameters<EditorState["update"]>[0]) {
      state = "state" in transaction ? transaction.state : state.update(transaction).state;
    },
  } as EditorView;
}

test.each([false, true])("bulk replacement leaves image bytes intact and alt text searchable, regex=%s", regexp => {
  const view = create(original, new SearchQuery({ search: regexp ? "(A)" : "A", regexp, caseSensitive: true,
    replace: regexp ? "$1Z" : "Z" }));
  expect(searchSummary(view.state)).toBe("全文 · 已排除 1 处图片数据 · 3 处匹配");
  const replacement = regexp ? "AZ" : "Z";
  expect(replaceAll(view)).toBe(true);
  expect(view.state.doc.toString()).toBe(replacement + "\n![" + replacement + "](" + png + ' "width=80")\n' + replacement);
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe(original);
});

test("single replacement skips payload and navigates from image alt to following text", () => {
  const view = create(original, new SearchQuery({ search: "A", caseSensitive: true, replace: "Z" }));
  view.dispatch({ selection: EditorSelection.single(4, 5) });
  expect(replaceNext(view)).toBe(true);
  expect(view.state.doc.toString()).toBe(original.replace("![A]", "![Z]"));
  expect(view.state.selection.main.from).toBe(original.length - 1);
});

test.each(["data:image", "AZ12", "png;base64", "(?=AZ12)", "(?=data:image)", "(?<=AZ12)", "A[\\s\\S]+A"])(
  "payload, zero-width and cross-attachment matches are not replaceable with %s", search => {
    const view = create(original, new SearchQuery({ search, regexp: true, replace: "Z" }));
    expect(replaceAll(view)).toBe(false);
    expect(view.state.doc.toString()).toBe(original);
  });

test("protects off-screen images before syntax parsing including SVG data URIs and selection commands", () => {
  const doc = original + "\n" + "长稿\n".repeat(2000) + "![B](DATA:image/svg+xml;base64,AZ12)";
  const view = create(doc, new SearchQuery({ search: "AZ12", caseSensitive: true }));
  expect(getSearchQuery(view.state).getCursor(view.state).next().done).toBe(true);
  expect(searchSummary(view.state)).toBe("全文 · 已排除 2 处图片数据 · 0 处匹配");
  view.dispatch({ selection: EditorSelection.single(doc.length - 5, doc.length - 1), userEvent: "select.search.matches" });
  expect(view.state.selection.main.from).toBe(0);
  view.dispatch({ changes: { from: doc.length - 5, to: doc.length - 1, insert: "X" }, userEvent: "input.replace" });
  expect(view.state.doc.toString()).toBe(doc);
});
