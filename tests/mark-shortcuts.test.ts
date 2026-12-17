// Markdown shortcuts for inline formatting with Android's keyboards, and
// formatting a selection without the spaces at its ends (#918,
// modules/document-model/mark-shortcuts.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { splitClosingDelimiter, trimmedRange } from "../modules/document-model/mark-shortcuts";

const win = new Window({ url: "https://flowplan.test/" });
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser"] as const) {
  if (!(key in globalThis)) Object.assign(globalThis, { [key]: key === "window" ? win : win[key] });
}
after(async () => {
  await win.happyDOM.close();
});

test("the closing delimiter is split from the space or punctuation that came with it", () => {
  assert.deepEqual(splitClosingDelimiter("`,"), { head: "`", tail: "," });
  assert.deepEqual(splitClosingDelimiter("* "), { head: "*", tail: " " });
  assert.deepEqual(splitClosingDelimiter("damn** "), { head: "damn**", tail: " " });
  assert.deepEqual(splitClosingDelimiter("_. "), { head: "_", tail: ". " });
  assert.deepEqual(splitClosingDelimiter("~~!"), { head: "~~", tail: "!" });
  assert.deepEqual(splitClosingDelimiter("==)"), { head: "==", tail: ")" });
  for (const text of ["*", "`", " ", ",", "word ", "a, ", "* x", "", "-"]) assert.equal(splitClosingDelimiter(text), null, text);
});

test("a selection is trimmed of the spaces at its ends, not of those inside", () => {
  assert.deepEqual(trimmedRange("code "), { start: 0, end: 4 });
  assert.deepEqual(trimmedRange("  two words "), { start: 2, end: 11 });
  assert.equal(trimmedRange("two words"), null);
  assert.equal(trimmedRange("   "), null);
  assert.equal(trimmedRange(""), null);
});

// The end of a composition with its committed text (happy-dom's
// CompositionEvent takes no data).
async function compositionEnd(editor: import("@tiptap/core").Editor, data: string) {
  const event = new window.Event("compositionend");
  Object.defineProperty(event, "data", { value: data });
  const updated = Promise.withResolvers<void>();
  const finish = () => updated.resolve();
  // ProseMirror applies the composition 20 ms after compositionend
  // (scheduleComposeEnd): the deadline leaves room for a loaded machine.
  const deadline = AbortSignal.timeout(2000);
  const timeout = () => updated.reject(deadline.reason);
  deadline.addEventListener("abort", timeout);
  editor.on("update", finish);
  try {
    editor.view.dom.dispatchEvent(event);
    await updated.promise;
  } finally {
    editor.off("update", finish);
    deadline.removeEventListener("abort", timeout);
  }
}

async function setup(html = "<p></p>") {
  const { Editor } = await import("@tiptap/core");
  const { documentExtensions } = await import("../modules/document-model/document-schema");
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({ element, extensions: documentExtensions, content: html });
  const view = editor.view;
  if (!("input" in view && view.input instanceof Object && "composing" in view.input)) throw new Error("Missing composition state");
  const { input } = view;
  // As ProseMirror reads text typed into the page: handleTextInput, then
  // the plain insertion when no handler took it.
  const type = (text: string) => {
    const { from, to } = view.state.selection;
    const deflt = () => view.state.tr.insertText(text, from, to);
    if (!view.someProp("handleTextInput", (f) => f(view, from, to, text, deflt))) view.dispatch(deflt());
  };
  const html_ = () => editor.getHTML();
  return { editor, view, input, type, html: html_ };
}

test("“**damn** ” and “`code`,” typed with the space or comma in one go format the text", async () => {
  for (const [keys, expected] of [
    [["*", "*", "damn", "*", "* "], "<p><strong>damn</strong> </p>"],
    [["said `in tone", "`,", " said"], "<p>said <code>in tone</code>, said</p>"],
    [["*style game", "* "], "<p><em>style game</em> </p>"],
    [["_style game", "_ "], "<p><em>style game</em> </p>"],
    [["~~old", "~~ "], "<p><s>old</s> </p>"],
    [["==hot", "== "], '<p><mark data-color="" style="background-color: ; color: inherit">hot</mark> </p>'],
  ] as const) {
    const { editor, type, html } = await setup();
    for (const key of keys) type(key);
    const got = html();
    editor.destroy();
    if (keys[0] === "==hot") assert.match(got, /<mark[^>]*>hot<\/mark> <\/p>$/);
    else assert.equal(got, expected, keys.join("|"));
  }
});

test("without a rule to close, the space or comma is typed as it is", async () => {
  const { editor, type, html } = await setup();
  for (const key of ["a b", "* ", "`, "]) type(key);
  assert.equal(html(), "<p>a b* `, </p>");
  editor.destroy();
});

test("the delimiter at the end of a composition, with a comma after it, formats the text", async () => {
  const { editor, input, type, html } = await setup();
  type("said `in tone");
  input.composing = true;
  type("`, ");
  input.composing = false;
  await compositionEnd(editor, "tone`, ");
  assert.equal(html(), "<p>said <code>in tone</code>, </p>");
  editor.destroy();
});

test("after a rule the text typed on is not formatted, even when the keyboard lost the stored marks", async () => {
  const { TextSelection } = await import("@tiptap/pm/state");
  for (const mark of ["code", "bold"] as const) {
    const { editor, view, type, html } = await setup();
    type(mark === "code" ? "said `in tone" : "**damn*");
    type(mark === "code" ? "`" : "*");
    const end = view.state.selection.head;
    // The browser reports the caret anew – inside the word, as when the
    // keyboard takes it into its composition – and back at its end: the
    // stored marks are gone.
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end - 2)));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    assert.equal(view.state.storedMarks, null);
    // The keyboard's text lands inside the formatted element and is read
    // with its mark.
    const markType = view.state.schema.marks[mark];
    view.dispatch(view.state.tr.insert(end, view.state.schema.text(", said", [markType.create()])));
    type(" more");
    assert.equal(html(), mark === "code" ? "<p>said <code>in tone</code>, said more</p>" : "<p><strong>damn</strong>, said more</p>");
    editor.destroy();
  }
});

test("inside a composition the text keeps its mark until the composition ends", async () => {
  const { editor, view, input, type, html } = await setup();
  type("`tone");
  type("`");
  const end = view.state.selection.head;
  input.composing = true;
  view.dispatch(view.state.tr.insert(end, view.state.schema.text("s", [view.state.schema.marks.code.create()])));
  assert.equal(html(), "<p><code>tones</code></p>");
  input.composing = false;
  await compositionEnd(editor, "tones");
  assert.equal(html(), "<p><code>tone</code>s</p>");
  editor.destroy();
});

test("switched on again on purpose, the mark goes on; elsewhere in the text nothing changes", async () => {
  const { editor, type, html } = await setup();
  type("**damn*");
  type("*");
  editor.commands.toggleBold();
  type(" again");
  assert.equal(html(), "<p><strong>damn again</strong></p>");
  editor.destroy();

  // The caret leaves the line: the end of existing bold text extends it, as
  // ever.
  const second = await setup("<p>x</p>");
  second.editor.commands.setTextSelection(2);
  second.type(" **damn*");
  second.type("*");
  second.editor.commands.splitBlock();
  second.type("y");
  second.editor.commands.setTextSelection(7);
  second.type("s");
  assert.equal(second.html(), "<p>x <strong>damns</strong></p><p>y</p>");
  second.editor.destroy();
});

test("formatting a selection leaves the spaces at its ends outside and switches off again", async () => {
  for (const mark of ["code", "bold", "italic", "strike"] as const) {
    const { editor, view, html } = await setup("<p>say this now</p>");
    // "this " with its space, as a long press selects it.
    editor.commands.setTextSelection({ from: 5, to: 10 });
    editor.commands.toggleMark(mark);
    const tag = { code: "code", bold: "strong", italic: "em", strike: "s" }[mark];
    assert.equal(html(), `<p>say <${tag}>this</${tag}> now</p>`, mark);
    assert.deepEqual([view.state.selection.from, view.state.selection.to], [5, 9]);
    assert.equal(editor.isActive(mark), true);
    editor.commands.toggleMark(mark);
    assert.equal(html(), "<p>say this now</p>");
    editor.destroy();
  }
  // Only spaces: formatted as selected.
  const { editor, html } = await setup();
  editor.commands.setContent({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "a  b" }] }] });
  editor.commands.setTextSelection({ from: 2, to: 4 });
  editor.commands.toggleMark("code");
  assert.equal(html(), "<p>a<code>  </code>b</p>");
  editor.destroy();
});
