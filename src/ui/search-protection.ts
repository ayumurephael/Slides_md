import { getSearchQuery, searchPanelOpen, SearchQuery, setSearchQuery } from "@codemirror/search";
import { EditorState, StateField, type Text } from "@codemirror/state";
import { type EditorView, type Panel, showPanel } from "@codemirror/view";

type Span = { from: number; to: number };

// The syntax tree may cover only the viewport. Index the immutable original
// document lazily so that offscreen, inline and not-yet-folded data URIs are
// protected too. Search includes alternative text, but never attachment bytes.
const attachments = new WeakMap<Text, Span[]>();
function protectedSpans(doc: Text) {
  let spans = attachments.get(doc);
  if (spans) return spans;
  spans = [];
  const data = /data:image\/[\w.+-]+(?:;[\w.-]+=[^;,\s]+)*;base64,[\w+/=%-]+/gi;
  const source = doc.toString();
  for (let match; (match = data.exec(source));) spans.push({ from: match.index, to: data.lastIndex });
  attachments.set(doc, spans);
  return spans;
}

function outsideImages(doc: Text, from: number, to: number) {
  const spans = protectedSpans(doc);
  let lo = 0, hi = spans.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (spans[i].to < from || (spans[i].to === from && from !== to)) lo = i + 1;
    else hi = i;
  }
  // Reject zero-width regex insertions at either edge as well.
  return lo === spans.length || (from === to ? to < spans[lo].from : to <= spans[lo].from);
}

function visible(_match: string, state: EditorState, from: number, to: number) {
  return outsideImages(state.doc, from, to);
}

const protect = EditorState.transactionFilter.of(tr => {
  // CodeMirror's default panel creates a fresh query on Ctrl+F, selection,
  // text changes and checkbox changes. Apply one policy at the query boundary.
  if (tr.effects.some(e => e.is(setSearchQuery))) {
    const effects = tr.effects.map(effect => {
      if (!effect.is(setSearchQuery)) return effect;
      const query = effect.value, test = query.test;
      if (test === visible) return effect;
      return setSearchQuery.of(new SearchQuery({
        ...query,
        test: !test ? visible : (...args) => visible(...args) && test(...args),
      }));
    });
    return { ...tr, effects };
  }
  // The selection shortcuts (Ctrl+D, Ctrl+Shift+L) bypass SearchQuery.
  // Also guard replacement transactions created by an unfiltered command.
  if (tr.isUserEvent("select.search") && tr.selection?.ranges.some(r =>
    !outsideImages(tr.startState.doc, r.from, r.to))) return [];
  if (tr.isUserEvent("input.replace")) {
    let ok = true;
    tr.changes.iterChangedRanges((from, to) => { if (!outsideImages(tr.startState.doc, from, to)) ok = false; });
    if (!ok) return [];
  }
  return tr;
});

// Count matches on a compact, read-only snapshot. A sentinel keeps both sides
// of each omitted URI separate without scanning megabytes after every keypress.
export function searchSummary(state: EditorState): string {
  const query = getSearchQuery(state);
  const spans = protectedSpans(state.doc);
  const scope = spans.length ? "全文 · 已排除 " + spans.length + " 处图片数据" : "全文";
  if (!query.valid) return query.search ? "请检查正则表达式" : scope;
  const omit = state.changes(spans.map(span => ({ ...span, insert: "\uFFFC" })));
  const inverse = omit.invertedDesc;
  const projected = spans.length ? EditorState.create({ doc: omit.apply(state.doc) }) : state;
  const cursor = query.getCursor(projected);
  let count = 0;
  for (let step = cursor.next(); !step.done; step = cursor.next()) {
    const { from, to } = step.value;
    if (spans.length && !outsideImages(state.doc, inverse.mapPos(from), inverse.mapPos(to))) continue;
    if (++count > 999) return scope + " · 999+ 处匹配";
  }
  return scope + " · " + count + " 处匹配";
}

function summaryPanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-search-summary";
  dom.setAttribute("role", "status");
  dom.textContent = searchSummary(view.state);
  return { dom, top: true, update({ state, startState, docChanged }) {
    if (docChanged || getSearchQuery(state) !== getSearchQuery(startState)) dom.textContent = searchSummary(state);
  } };
}

export const searchProtection = [protect, StateField.define<boolean>({
  create: () => false,
  update: (_, tr) => searchPanelOpen(tr.state),
  provide: field => showPanel.from(field, open => open ? summaryPanel : null),
})];
