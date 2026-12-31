// A tab's icon and text colour (#1954, lib/tab-look.ts): what is stored,
// the round trips (HTML, Yjs, Markdown, the Markdown view), the exports,
// one undo step per change, a browser tab with the schema from before, and
// the colours' contrast.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tab-look-"));
process.env.APP_URL = "https://flowplan.example.test";
const { EditorState } = await import("@tiptap/pm/state");
const { Schema } = await import("@tiptap/pm/model");
const { initProseMirrorDoc, updateYFragment } = await import("@tiptap/y-tiptap");
const { documentSchema } = await import("../lib/document-schema");
const { cleanHtml, htmlJson, jsonHtml, htmlState, stateHtml } = await import("../lib/document-server");
const { htmlToMarkdown, markdownSource } = await import("../lib/markdown");
const { markdownToHtml } = await import("../lib/markdown-import");
const { documentText } = await import("../lib/search-index");
const { documentXhtml } = await import("../lib/export-xhtml");
const { documentTypst } = await import("../lib/export-typst");
const { typstPreamble } = await import("../lib/export-native-pdf");
const { compileTypst, stopTypstChild } = await import("../lib/typst-pdf");
const { DEFAULT_PRINT_OPTIONS } = await import("../lib/print-options");
const { documentJira } = await import("../lib/export-jira");
const { documentConfluence } = await import("../lib/export-confluence");
const { buildDocx } = await import("../lib/export-docx");
const { readExportZip } = await import("./helpers/read-export-zip");
const { splitTabs } = await import("../lib/tabs-markdown");
const { readTabComment, tabComment, tabIcon } = await import("../lib/tab-look");
const { blocksToTabs, moveTab, renameTab, setTabLook, tabsToBlocks } = await import("../lib/tabs-commands");
const { BLOCK_COLOR_NAMES } = await import("../lib/block-colors");

const schema = documentSchema();
const ROCKET = "icon:Rocket:#337ea9";
const tabHtml = (title: string, attrs: string, body: string) => `<section data-tab="true"><h4 class="editor-tab-title"${attrs}>${title}</h4><div data-tab-body="true">${body}</div></section>`;
const SAMPLE =
  '<div data-tabs="true" data-block-id="tabs1234">' +
  tabHtml("Eins", ' data-tab-icon="🚀" data-block-color="blue"', "<p>Erster</p>") +
  tabHtml("Zwei", ` data-tab-icon="${ROCKET}"`, "<p>Zweiter</p>") +
  tabHtml("🎯 Drei", ' data-block-color="yellow"', "<ul><li><p>Dritter</p></li></ul>") +
  tabHtml("Vier", "", "<p>Vierter</p>") +
  "</div>";
const LOOKS = [
  { title: "Eins", icon: "🚀", color: "blue" },
  { title: "Zwei", icon: ROCKET, color: null },
  { title: "🎯 Drei", icon: null, color: "yellow" },
  { title: "Vier", icon: null, color: null },
];
const ctx = { url: (u: string) => u, linked: () => null };
const docOf = (html: string) => schema.nodeFromJSON(htmlJson(cleanHtml(html)));
const looksIn = (doc: ReturnType<typeof docOf>) => {
  const out: unknown[] = [];
  doc.descendants((node) => {
    if (node.type.name === "tab") out.push({ ...node.attrs });
  });
  return out;
};
const looks = (html: string) => looksIn(docOf(html));

test("icon and colour are stored on the title and survive cleaning, HTML and Yjs", () => {
  assert.deepEqual(looks(SAMPLE), LOOKS);
  const html = jsonHtml(htmlJson(cleanHtml(SAMPLE)));
  assert.match(html, /<h4 class="editor-tab-title" data-block-color="blue" data-tab-icon="🚀">Eins<\/h4>/);
  assert.match(html, /<h4 class="editor-tab-title">Vier<\/h4>/);
  assert.equal(jsonHtml(htmlJson(html)), html);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  assert.equal(stateHtml(doc), html);
  // Search finds the title, not the icon's name.
  assert.doesNotMatch(documentText(SAMPLE), /Rocket|icon:/);
});

test("only an emoji, a library symbol and the nine text colours are kept", () => {
  for (const bad of ["icon:Rocket:#000000", "icon:Nope:#337ea9", "/api/files/abc", "&lt;img src=x&gt;", "Text", "🚀🚀", "icon:Rocket"])
    assert.doesNotMatch(cleanHtml(tabHtml("T", ` data-tab-icon="${bad}"`, "<p>x</p>")), /data-tab-icon/, bad);
  for (const bad of ["red-background", "#ff0000", "red;x", "constructor"]) assert.deepEqual(looks(tabHtml("T", ` data-block-color="${bad}"`, "<p>x</p>")), [{ title: "T", icon: null, color: null }], bad);
  assert.doesNotMatch(cleanHtml('<p data-tab-icon="🚀">x</p>'), /data-tab-icon/);
  assert.equal(tabIcon(ROCKET), ROCKET);
});

test("Markdown: the emoji leads the title, a comment keeps the rest, read back the same", () => {
  const md = htmlToMarkdown(SAMPLE, ctx);
  assert.equal(
    md.trim(),
    [
      "```tabs",
      "tab: 🚀 Eins",
      "<!-- flowplan:tab icon=emoji color=blue -->",
      "Erster",
      "",
      "tab: Zwei",
      "<!-- flowplan:tab icon=Rocket:#337ea9 -->",
      "Zweiter",
      "",
      "tab: 🎯 Drei",
      "<!-- flowplan:tab color=yellow -->",
      "- Dritter",
      "",
      "tab: Vier",
      "Vierter",
      "```",
    ].join("\n"),
  );
  const back = markdownToHtml(md);
  assert.deepEqual(looks(back), LOOKS);
  assert.equal(docOf(back).textContent, docOf(SAMPLE).textContent);
  assert.equal(htmlToMarkdown(back, ctx), md);
  // The Markdown view of the editor.
  const source = markdownSource(SAMPLE);
  assert.deepEqual(looks(markdownToHtml(source.markdown, (href) => href, { source: true, blocks: (i) => source.blocks[i]?.html ?? null })), LOOKS);
  // Without a title, with an emoji in front of an emoji, an empty tab.
  const odd = `<div data-tabs="true">${tabHtml("", ' data-tab-icon="🚀"', "<p></p>")}${tabHtml("🎯 X", ' data-tab-icon="🚀"', "<p></p>")}</div>`;
  assert.deepEqual(looks(markdownToHtml(htmlToMarkdown(odd, ctx))), looks(odd));
});

test("Markdown: what others write in the comment is checked, the title's emoji alone is text", () => {
  assert.deepEqual(splitTabs("tab: 🚀 A\nx"), [{ title: "🚀 A", body: "x" }]);
  assert.deepEqual(splitTabs("tab: A\n<!-- flowplan:tab icon=Nope:#337ea9 color=pinkish -->\nx"), [{ title: "A", body: "x" }]);
  // The emoji was taken out of the title: no icon, nothing lost.
  assert.deepEqual(splitTabs("tab: Alpha beta\n<!-- flowplan:tab icon=emoji color=red -->"), [{ title: "Alpha beta", color: "red", body: "" }]);
  assert.equal(readTabComment("<!-- something else -->", "A"), null);
  assert.equal(tabComment({}), "");
  // A comment someone wrote as text stays text.
  const text = tabHtml("A", "", "<p>&lt;!-- flowplan:tab color=red --&gt;</p>");
  const back = markdownToHtml(htmlToMarkdown(`<div data-tabs="true">${text}</div>`, ctx));
  assert.deepEqual(looks(back), [{ title: "A", icon: null, color: null }]);
  assert.match(docOf(back).textContent, /flowplan:tab color=red/);
});

test("exports: colour and emoji of the title; library symbols stay out", async () => {
  const media = { url: (u: string) => u, image: () => null };
  const xhtml = documentXhtml(SAMPLE, media);
  assert.match(xhtml, /<h4 class="tab-title" style="color:#1c7ed6">🚀 Eins<\/h4>/);
  assert.match(xhtml, /<h4 class="tab-title">Zwei<\/h4>/);
  assert.match(documentConfluence(SAMPLE, media), /<h4><span style="color:#1c7ed6">🚀 Eins<\/span><\/h4><p>Erster<\/p><h4>Zwei<\/h4>/);
  assert.match(documentJira(SAMPLE, media), /h4\. \{color:#1c7ed6\}🚀 Eins\{color\}\n\nErster\n\nh4\. Zwei\n/);
  const typst = documentTypst(SAMPLE, { ...media, svg: () => "" });
  assert.match(typst, /#fp-tab\("Eins", color: rgb\("#1c7ed6"\)\)\[/);
  assert.match(typst, /#fp-tab\("Zwei"\)\[/);
  const pdf = await compileTypst({ main: `${typstPreamble(DEFAULT_PRINT_OPTIONS, "T", "A")}\n${typst}`, files: [] });
  stopTypstChild();
  assert.equal(pdf.pages, 1);
  const bytes = await buildDocx({ title: "T", sections: [{ title: "T", html: SAMPLE }], file: () => null, url: (raw) => raw });
  const word = (await readExportZip(bytes)).get("word/document.xml")!.toString("utf8");
  assert.match(word, /<w:color w:val="1C7ED6"\/>[^]*?🚀 Eins/);
  for (const out of [xhtml, typst, word]) assert.doesNotMatch(out, /icon:Rocket/);
});

test("commands: set and remove, kept by renaming and moving, headings and back", () => {
  let state = EditorState.create({ schema, doc: docOf(SAMPLE) });
  const run = (change: (trn: typeof state.tr) => boolean) => {
    const trn = state.tr;
    const done = change(trn);
    state = state.apply(trn);
    return done;
  };
  assert.ok(run((trn) => setTabLook(trn, 0, 3, { icon: "⭐", color: "red" })));
  assert.ok(!run((trn) => setTabLook(trn, 0, 3, { color: "red" })));
  assert.ok(!run((trn) => setTabLook(trn, 0, 9, { color: "red" })));
  assert.ok(run((trn) => renameTab(trn, 0, 3, "Neu")));
  assert.ok(run((trn) => moveTab(trn, 0, 3, 0)));
  assert.deepEqual(looksIn(state.doc)[0], { title: "Neu", icon: "⭐", color: "red" });
  // Something else than an icon or colour removes it instead of being stored.
  assert.ok(run((trn) => setTabLook(trn, 0, 0, { icon: null })));
  assert.ok(run((trn) => setTabLook(trn, 0, 0, { color: "red-background" as never })));
  assert.deepEqual(looksIn(state.doc)[0], { title: "Neu", icon: null, color: null });

  assert.ok(run((trn) => tabsToBlocks(trn, 0)));
  const headings: unknown[] = [];
  state.doc.forEach((node) => node.type.name === "heading" && headings.push([node.textContent, node.attrs.blockColor]));
  assert.deepEqual(headings, [["Neu", null], ["🚀 Eins", "blue"], ["Zwei", null], ["🎯 Drei", "yellow"]]);
  assert.ok(run((trn) => blocksToTabs(trn, 0, state.doc.content.size, String)));
  assert.deepEqual(looksIn(state.doc)[1], { title: "🚀 Eins", icon: null, color: "blue" });
});

// A browser tab still running the version before knows no icon and colour.
test("an editor with the schema from before loses only the look of the tab it writes in, never text", () => {
  const before = new Schema({
    nodes: schema.spec.nodes.update("tab", { ...schema.spec.nodes.get("tab")!, attrs: { title: { default: "" } } }),
    marks: schema.spec.marks,
  });
  const shared = new Y.Doc();
  Y.applyUpdate(shared, htmlState(SAMPLE));
  const fragment = shared.getXmlFragment("default");
  const untouched = Buffer.from(Y.encodeStateAsUpdate(shared));
  const old = initProseMirrorDoc(fragment, before);
  // Opening writes nothing.
  assert.deepEqual(Buffer.from(Y.encodeStateAsUpdate(shared)), untouched);
  assert.equal(old.doc.textContent, docOf(SAMPLE).textContent);
  // Writing in the first tab.
  let at = 0;
  old.doc.descendants((node, pos) => {
    if (node.isText && node.text === "Erster") at = pos + node.nodeSize;
  });
  const state = EditorState.create({ schema: before, doc: old.doc });
  updateYFragment(shared, fragment, state.apply(state.tr.insertText(" Text", at)).doc, old.meta as never);
  const after = looks(stateHtml(shared));
  assert.deepEqual(after[0], { title: "Eins", icon: null, color: null });
  assert.deepEqual(after.slice(1), LOOKS.slice(1));
  assert.equal(docOf(stateHtml(shared)).textContent, docOf(SAMPLE).textContent.replace("Erster", "Erster Text"));
});

test("opening a document from before changes nothing", () => {
  const plain = SAMPLE.replace(/ data-(?:tab-icon|block-color)="[^"]*"/g, "");
  const shared = new Y.Doc();
  Y.applyUpdate(shared, htmlState(plain));
  const fragment = shared.getXmlFragment("default");
  assert.doesNotMatch(fragment.toString(), /icon=|color=/);
  const state = Buffer.from(Y.encodeStateAsUpdate(shared));
  const open = initProseMirrorDoc(fragment, schema);
  updateYFragment(shared, fragment, open.doc, open.meta as never);
  assert.deepEqual(Buffer.from(Y.encodeStateAsUpdate(shared)), state);
});

test("every text colour reads at 4.5:1 on a tab, light and dark, also under the pointer", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const tabs = readFileSync("app/tabs-block.css", "utf8");
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const values = (name: string) => [...css.matchAll(new RegExp(`\\n  --${name}: (#[0-9a-f]{6});`, "g"))].map((m) => rgb(m[1]));
  const mix = (a: number[], b: number[], share: number) => a.map((v, i) => v * share + b[i] * (1 - share));
  const light = (c: number[]) => {
    const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: number[], b: number[]) => {
    const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const shares = [...tabs.matchAll(/--tab-color-share: (\d+)%/g)].map((m) => Number(m[1]) / 100);
  const yellow = Number(/--tab-color: color-mix\(in srgb, var\(--block-yellow\) (\d+)%/.exec(tabs)![1]) / 100;
  assert.equal(shares.length, 2);
  for (const theme of [0, 1])
    for (const name of BLOCK_COLOR_NAMES) {
      assert.ok(tabs.includes(`[data-block-color="${name}"]`), name);
      const text = values("text")[theme];
      const own = name === "yellow" && !theme ? mix(values("block-yellow")[0], text, yellow) : values(`block-${name}`)[theme];
      const shown = mix(own, text, shares[theme]);
      for (const ground of ["bg", "hover"]) {
        const ratio = contrast(shown, values(ground)[theme]);
        assert.ok(ratio >= 4.5, `${name} on ${ground}, ${theme ? "dark" : "light"}: ${ratio.toFixed(2)}`);
      }
    }
});
