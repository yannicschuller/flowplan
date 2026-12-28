// Finding vocabulary terms in texts (#1799, lib/vocabulary-match.ts), and
// showing them without touching the document: the editor's decorations
// (components/vocabulary-plugin.ts), read-only HTML
// (components/vocabulary-dom.ts) and whiteboard text
// (lib/vocabulary-spans.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { getSchema } from "@tiptap/core";
import { generateJSON } from "@tiptap/html";
import { EditorState } from "@tiptap/pm/state";
import { Slice } from "@tiptap/pm/model";
import { createRequire } from "node:module";
import { documentExtensions } from "../lib/document-schema";
import { compileVocabulary, foldTerm, markable } from "../lib/vocabulary-match";
import { markSpans } from "../lib/vocabulary-spans";
import { vocabularyPlugin, vocabularyPluginKey } from "../components/vocabulary-plugin";
import { decorateVocabulary } from "../components/vocabulary-dom";
import type { VocabularyList } from "../lib/vocabulary";

const { JSDOM } = createRequire(import.meta.url)("jsdom") as { JSDOM: new (html: string) => { window: Window } };
const list = (terms: Record<string, string[]>, more: Partial<VocabularyList> = {}): VocabularyList => ({
  id: "v1",
  title: "Glossar",
  style: "dotted",
  field: "title",
  terms: Object.entries(terms).map(([id, names]) => ({ id, names })),
  ...more,
});
const matcher = (terms: Record<string, string[]>) => compileVocabulary({ vocabularies: [list(terms)] });
const found = (m: ReturnType<typeof matcher>, text: string, skip?: string) => m.find(text, { skip }).map((x) => `${x.term.id}:${text.slice(x.from, x.to)}`);

test("whole words, any case, accents folded, every place", () => {
  const m = matcher({ sla: ["SLA", "Service Level Agreement"], eche: ["Échéance"], uml: ["Köln"] });
  assert.deepEqual(found(m, "Das SLA, das sla und ein SLAs. (SLA)"), ["sla:SLA", "sla:sla", "sla:SLA"]);
  assert.deepEqual(found(m, "A service  level\u00a0agreement here"), ["sla:service  level\u00a0agreement"]);
  assert.deepEqual(found(m, "L'echeance et ÉCHÉANCE"), ["eche:echeance", "eche:ÉCHÉANCE"]);
  // Decomposed accents: the mark covers the whole letter.
  assert.deepEqual(found(m, "in Ko\u0308ln am Rhein"), ["uml:Ko\u0308ln"]);
  assert.deepEqual(found(matcher({ e: ["Café"] }), "im Cafe\u0301!"), ["e:Cafe\u0301"]);
  assert.deepEqual(found(m, "Kölner, vorKöln, Köln_1"), []);
});

test("the longest term wins and matches never overlap", () => {
  const m = matcher({ d: ["Definition"], dod: ["Definition of Done"], done: ["Done"] });
  assert.deepEqual(found(m, "Definition of Done, Definition of Dogs, Done"), ["dod:Definition of Done", "d:Definition", "done:Done"]);
});

test("scripts without spaces match inside a run; signs and symbols", () => {
  const m = matcher({ cn: ["数据库"], jp: ["カタカナ"], th: ["ภาษา"], ko: ["서버"], cpp: ["C++"], hi: ["कमल"] });
  assert.deepEqual(found(m, "这个数据库很大"), ["cn:数据库"]);
  assert.deepEqual(found(m, "このカタカナを"), ["jp:カタカナ"]);
  assert.deepEqual(found(m, "เรียนภาษาไทย"), ["th:ภาษา"]);
  assert.deepEqual(found(m, "새 서버를 켠다"), ["ko:서버"]);
  assert.deepEqual(found(m, "In C++ und C"), ["cpp:C++"]);
  // Vowel signs of Devanagari distinguish words.
  assert.deepEqual(found(m, "कमल कमला"), ["hi:कमल"]);
});

test("a term's own record is left out; another with the same name is not", () => {
  const two = compileVocabulary({ vocabularies: [list({ a: ["Token"] }), { ...list({ b: ["token"] }), id: "v2" }] });
  assert.deepEqual(found(two, "Token"), ["a:Token"]);
  assert.deepEqual(found(two, "Token", "a"), ["b:Token"]);
  assert.deepEqual(found(matcher({ a: ["Token"] }), "Token", "a"), []);
  assert.equal(two.exact(" TOKEN ")?.term.id, "a");
  assert.equal(two.exact("Tok"), null);
  assert.equal(two.exact(""), null);
});

test("a name that is a record's title wins over the same name as an alias (#1877)", () => {
  // Each with the other's title as an alias.
  const m = matcher({ a: ["Demonostium", "Ingosi"], b: ["Ingosi", "Demonostium"] });
  assert.deepEqual(found(m, "Demonostium und ingosi"), ["a:Demonostium", "b:ingosi"]);
  assert.equal(m.exact("INGOSI")?.term.id, "b");
  // On the record itself: the other one that has the name.
  assert.deepEqual(found(m, "Ingosi", "b"), ["a:Ingosi"]);
  // Across vocabularies, also when the alias comes first.
  const two = compileVocabulary({ vocabularies: [list({ a: ["Service Level", "SLA"], c: ["Stufe", "SLA"] }), { ...list({ b: ["Vertrag", "SLA"], d: ["sla"], e: ["SLA"] }), id: "v2" }] });
  assert.deepEqual(found(two, "SLA"), ["d:SLA"]);
  assert.equal(two.exact("sla")?.list.id, "v2");
  // Two titles: the first; without them the first alias.
  assert.deepEqual(found(two, "SLA", "d"), ["e:SLA"]);
  assert.deepEqual(found(matcher({ a: ["Service Level", "SLA"], c: ["Stufe", "SLA"] }), "SLA"), ["a:SLA"]);
  // A title that cannot be marked is not among the names: its first name is an alias.
  const short = compileVocabulary({ vocabularies: [{ ...list({}), terms: [{ id: "x", names: ["Token"], untitled: true }, { id: "y", names: ["Token"] }] }] });
  assert.deepEqual(found(short, "Token"), ["y:Token"]);
});

test("in chosen spaces only (#1879): each text by its own space", () => {
  const list = (id: string, terms: { id: string; names: string[] }[], spaces?: string[]) => ({ id, title: id, style: "dotted" as const, field: "title", terms, ...(spaces ? { spaces } : {}) });
  const m = compileVocabulary({
    vocabularies: [
      list("sales", [{ id: "s1", names: ["Lead"] }, { id: "s2", names: ["Lead time"] }], ["a", "b"]),
      list("print", [{ id: "p1", names: ["Lead"] }], ["b", "c"]),
      list("all", [{ id: "g1", names: ["Team"] }]),
      list("none", [{ id: "n1", names: ["Team"] }, { id: "n2", names: ["Ghost"] }], []),
    ],
  });
  const ids = (space: string | undefined, text = "Lead time, Lead, Team, Ghost") => m.within(space).find(text).map((x) => x.term.id);
  assert.deepEqual(ids("a"), ["s2", "s1", "g1"]);
  assert.deepEqual(ids("b"), ["s2", "s1", "g1"]);
  // The longer term does not apply here: the shorter one of another is found.
  assert.deepEqual(ids("c"), ["p1", "p1", "g1"]);
  // Elsewhere, and where the space is not known: the workspace's only.
  assert.deepEqual(ids("d"), ["g1"]);
  assert.deepEqual(ids(undefined), ["g1"]);
  assert.equal(m.within("c").exact("lead")?.list.id, "print");
  assert.equal(m.within("d").exact("lead"), null);
  assert.equal(m.within("d").exact("lead", "print")?.term.id, "p1");
  // The same object for the same space: nothing is drawn again.
  assert.equal(m.within("a"), m.within("a"));
  assert.equal(m.within("a").within("c"), m.within("c"));
  const plain = compileVocabulary({ vocabularies: [list("all", [{ id: "g1", names: ["Team"] }])] });
  assert.equal(plain.within("a"), plain);
  assert.equal(compileVocabulary({ vocabularies: [list("x", [{ id: "x1", names: ["Team"] }], ["a"])] }).within("b").size, 0);
});

test("what is marked at all", () => {
  assert.equal(markable("A"), false);
  assert.equal(markable("数据"), true);
  assert.equal(markable("--"), false);
  assert.equal(markable("x".repeat(101)), false);
  assert.equal(foldTerm("  Señor’s   Haus "), "senor's haus");
});

test("2,000 terms over 200,000 characters stay fast", () => {
  const syllables = ["ka", "lo", "mi", "ter", "bon", "sul", "ra", "ven", "dor", "pel"];
  const word = (n: number) => [...String(n)].map((d) => syllables[Number(d)]).join("");
  const terms = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`t${i}`, [word(i + 1000), `${word(i + 1000)} ${word(i + 3000)}`]]));
  let text = "";
  for (let i = 0; text.length < 200_000; i++) text += `${word((i * 7919) % 9000)} ${i % 9 ? "" : "und die "}`;
  const started = performance.now();
  const m = matcher(terms);
  const compiled = performance.now();
  const marks = m.find(text);
  const done = performance.now();
  assert.ok(marks.length > 1000, String(marks.length));
  // Generous: some 20 ms on a desktop, slower machines and CI included.
  assert.ok(compiled - started < 1500, `compiled in ${compiled - started} ms`);
  assert.ok(done - compiled < 1500, `read in ${done - compiled} ms`);
});

// ---- The editor ----
const schema = getSchema(documentExtensions);
const docOf = (html: string) => schema.nodeFromJSON(generateJSON(html, documentExtensions));
function editor(html: string, m: ReturnType<typeof matcher>, skip?: string) {
  const read: string[] = [];
  const counted = { ...m, find: (text: string, o?: { skip?: string }) => (read.push(text), m.find(text, o)) };
  let state = EditorState.create({ doc: docOf(html), plugins: [vocabularyPlugin(skip, () => counted)] });
  const send = (meta: string) => (state = state.apply(state.tr.setMeta(vocabularyPluginKey, meta)));
  const marks = () =>
    vocabularyPluginKey
      .getState(state)!
      .marks.find()
      .sort((a, b) => a.from - b.from)
      .map((d) => state.doc.textBetween(d.from, d.to));
  return { read, marks, send, get: () => state, set: (next: EditorState) => (state = next) };
}

test("the editor marks text only, and the document stays the same", () => {
  const m = matcher({ api: ["API"], sla: ["Service Level"] });
  const html = '<p>Die API und <code>API</code>, <a href="https://a.example">API</a>.</p><p>Ser<strong>vice Level</strong></p><pre><code>API</code></pre><ul><li><p>API</p></li></ul>';
  const e = editor(html, m);
  const before = JSON.stringify(e.get().doc.toJSON());
  e.send("reset");
  assert.deepEqual(e.marks(), []);
  e.send("read");
  assert.deepEqual(e.marks(), ["API", "Service Level", "API"]);
  assert.equal(JSON.stringify(e.get().doc.toJSON()), before);
  const deco = vocabularyPluginKey.getState(e.get())!.marks.find()[0] as unknown as { type: { attrs: Record<string, string> } };
  assert.deepEqual(deco.type.attrs, { class: "vocabulary-mark vocabulary-dotted", "data-vocabulary": "v1:api" });
});

test("typing reads only the changed block again", () => {
  const e = editor("<p>Erste API</p><p>Zweite</p><p>Dritte API</p>", matcher({ api: ["API"] }));
  e.send("reset");
  e.send("read");
  e.read.length = 0;
  // " API" at the end of the second paragraph.
  const at = e.get().doc.child(0).nodeSize + e.get().doc.child(1).nodeSize - 1;
  e.set(e.get().apply(e.get().tr.insertText(" API", at)));
  assert.equal(e.marks().length, 2);
  e.send("read");
  assert.deepEqual(e.read, ["Zweite API"]);
  assert.equal(e.marks().length, 3);
  // Splitting a paragraph inside a term removes its mark.
  e.set(e.get().apply(e.get().tr.split(at + 2)));
  e.send("read");
  assert.equal(e.marks().length, 2);
  // Text before a mark moves it along at once.
  e.set(e.get().apply(e.get().tr.insertText("Neu ", 1)));
  assert.deepEqual(e.marks(), ["API", "API"]);
});

test("replacing the whole document keeps the marks of unchanged blocks", () => {
  const e = editor("<p>Erste API</p><p>Zweite</p><p>Dritte API</p>", matcher({ api: ["API"] }));
  e.send("reset");
  e.send("read");
  e.read.length = 0;
  // As y-prosemirror applies a change from someone else.
  const { doc } = e.get();
  const content = doc.content.replaceChild(1, docOf("<p>Neue API</p>").child(0));
  e.set(e.get().apply(e.get().tr.replace(0, doc.content.size, new Slice(content, 0, 0))));
  assert.deepEqual(e.marks(), ["API", "API"]);
  assert.deepEqual(e.read, []);
  e.send("read");
  assert.deepEqual(e.read, ["Neue API"]);
  assert.equal(e.marks().length, 3);
});

// ---- Read-only HTML ----
test("read-only HTML: across inline marks, not in links and code; the cleanup restores it", () => {
  const { window } = new JSDOM("<div id=root></div>");
  const root = window.document.getElementById("root")!;
  root.innerHTML =
    '<p>Ein Ser<strong>vice Level</strong> und SLA, SLA.</p><p><a href="#">SLA</a> <code>SLA</code> x<a href="#">y</a>SLA</p><pre><code>SLA</code></pre><p><span data-mention="1">SLA</span></p><table><tbody><tr><td>SLA</td></tr></tbody></table>';
  const before = root.innerHTML;
  const undo = decorateVocabulary(root, matcher({ sl: ["Service Level"], sla: ["SLA"] }));
  const marks = [...root.querySelectorAll<HTMLElement>("[data-vocabulary]")];
  assert.deepEqual(
    marks.map((x) => x.textContent),
    ["Ser", "vice Level", "SLA", "SLA", "SLA"],
  );
  assert.equal(root.querySelector("a [data-vocabulary], code [data-vocabulary], [data-mention] [data-vocabulary]"), null);
  // The first place of each term takes the keyboard's focus.
  assert.deepEqual(
    marks.map((x) => x.tabIndex),
    [0, -1, 0, -1, -1],
  );
  undo();
  assert.equal(root.innerHTML, before);
});

test("whiteboard text: spans split at terms, never in links", () => {
  const m = matcher({ sl: ["Service Level"] });
  const spans = [{ text: "Ein Ser", bold: true }, { text: "vice Level hier" }, { text: "Service Level", href: "https://a.example" }];
  const out = markSpans(spans, m);
  assert.deepEqual(
    out.map((x) => [x.span.text, x.match?.term.id]),
    [
      ["Ein ", undefined],
      ["Ser", "sl"],
      ["vice Level", "sl"],
      [" hier", undefined],
      ["Service Level", undefined],
    ],
  );
  assert.equal(out[1].span.bold, true);
  assert.equal(out.map((x) => x.span.text).join(""), spans.map((s) => s.text).join(""));
  assert.equal(markSpans(spans, null)[0].span, spans[0]);
});
