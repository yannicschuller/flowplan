// Tags in the text (#984, modules/document-model/tag-mention.ts): when "#" opens the tag list,
// what it offers, and how a tag chip is stored, read back and exported.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import type { Mark, Node } from "@tiptap/pm/model";
import { documentSchema } from "../modules/document-model/document-schema";
import { cleanHtml, htmlJson, jsonHtml } from "../modules/document-model/document-server";
import { htmlToMarkdown } from "../modules/import-export/markdown";
import { markdownToHtml } from "../modules/import-export/markdown-import";
import { htmlText } from "../modules/search/search-index";
import { TAG_MENTION, tagChoices, tagMentionText, tagQuery, tagsForPage, tagTriggerAt } from "../modules/document-model/tag-mention";
import type { PageTag } from "../modules/document-model/page-properties";

const schema = documentSchema();
const text = (value: string, marks: Mark[] = []) => schema.text(value, marks);
const state = (block: Node) => {
  const doc = schema.nodes.doc.create(null, [block]);
  const start = EditorState.create({ schema, doc });
  return start.apply(start.tr.setSelection(TextSelection.create(doc, 1 + block.content.size)));
};
const p = (...content: Node[]) => schema.nodes.paragraph.create(null, content);

const ID = "0b7a8c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const tag = (name: string, i: number, color: PageTag["color"] = "blue"): PageTag => ({ id: `00000000-0000-4000-8000-00000000000${i}`, name, color, position: i });
const TAGS = [tag("Projekt", 1), tag("Projektplanung", 2), tag("Kunde A", 3), tag("Urgent", 4)];

const documentContent = z.array(z.object({ content: z.array(z.object({ type: z.string(), attrs: z.record(z.string(), z.unknown()).optional() })) }));
function checkContent(json: ReturnType<typeof htmlJson>): asserts json is { content: z.infer<typeof documentContent> } {
  documentContent.parse(json.content);
}
function parsedDocument(html: string) {
  const json = htmlJson(html);
  checkContent(json);
  return json;
}

test("“#” opens the list after a space, a bracket or another chip, with what was typed", () => {
  assert.deepEqual(tagQuery("Siehe #pro"), { at: 6, query: "pro" });
  assert.deepEqual(tagQuery("Siehe #"), { at: 6, query: "" });
  assert.deepEqual(tagQuery("(#pro"), { at: 1, query: "pro" });
  assert.deepEqual(tagQuery("#pro"), { at: 0, query: "pro" });
  assert.deepEqual(tagQuery("a￼#x"), { at: 2, query: "x" }, "after an inline node");
  assert.deepEqual(tagQuery('Siehe #"Kunde A'), { at: 6, query: "Kunde A" }, "a quoted name may have spaces");
  assert.deepEqual(tagQuery("Siehe #“Kunde A"), { at: 6, query: "Kunde A" }, "with the editor's typographic quotes");
  assert.deepEqual(tagQuery("Siehe #„Kunde A“"), { at: 6, query: "Kunde A" });
  assert.deepEqual(tagQuery("#über"), { at: 0, query: "über" });
  assert.deepEqual(tagQuery("#2026-Q4"), { at: 0, query: "2026-Q4" });
});

test("headings, words with “#”, URLs and punctuation open nothing", () => {
  assert.equal(tagQuery("#"), null, "“# ” at the line start makes a heading");
  assert.equal(tagQuery("# "), null);
  assert.equal(tagQuery("##"), null);
  assert.equal(tagQuery("## Titel"), null);
  assert.equal(tagQuery("C#"), null);
  assert.equal(tagQuery("https://example.com/#anker"), null);
  assert.equal(tagQuery("a #pro jekt"), null, "a space ends the name");
  assert.equal(tagQuery("a #pro."), null, "a dot ends it");
  assert.equal(tagQuery("a -#pro"), null);
  assert.equal(tagQuery("a #" + "x".repeat(61)), null, "longer than a tag name may be");
});

test("in code, links and selections the list stays closed; the trigger covers “#” to the caret", () => {
  assert.deepEqual(tagTriggerAt(state(p(text("Siehe #pro")))), { from: 7, to: 11, query: "pro" });
  const code = schema.marks.code.create();
  const link = schema.marks.link.create({ href: "https://example.com" });
  assert.equal(tagTriggerAt(state(schema.nodes.codeBlock.create(null, [text("x #pro")]))), null);
  assert.equal(tagTriggerAt(state(p(text("a "), text("#pro", [code])))), null);
  assert.equal(tagTriggerAt(state(p(text("a "), text("#pro", [link])))), null);
  assert.ok(tagTriggerAt(state(schema.nodes.heading.create({ level: 2 }, [text("Titel #pro")]))), "in a heading's text it works");
  const s = state(p(text("a #pro")));
  assert.equal(tagTriggerAt(s.apply(s.tr.setSelection(TextSelection.create(s.doc, 3, 7)))), null);
});

test("the list: matching tags the best first, and a new name to create when allowed", () => {
  const pro = tagChoices(TAGS, "pro", { createTags: true });
  assert.deepEqual(pro.matches.map((t) => t.name), ["Projekt", "Projektplanung"]);
  assert.equal(pro.create, "pro", "no tag is named “pro”");
  assert.equal(tagChoices(TAGS, "projekt", { createTags: true }).create, null, "the same name (any case) is no new tag");
  assert.equal(tagChoices(TAGS, "neu", { createTags: false }).create, null, "without the right to create tags");
  assert.deepEqual(tagChoices(TAGS, "neu", { createTags: true }), { matches: [], create: "neu" });
  assert.equal(tagChoices(TAGS, "42", { createTags: true }).create, null, "a number is no new tag (#42 is a reference)");
  assert.equal(tagChoices(TAGS, "", { createTags: true }).matches.length, 4, "“#” alone lists the tags");
  assert.equal(tagChoices(TAGS, "", { createTags: true }).create, null);
  assert.equal(tagChoices(TAGS, "kunde a", { createTags: true }).matches[0].name, "Kunde A");
});

test("each editor offers the tags of its own page's space (split view), the workspace's too, in order", () => {
  const all: PageTag[] = [
    { ...tag("Sales", 5), spaceId: "space-b" },
    { ...tag("Global", 2), spaceId: null },
    { ...tag("Dev", 1), spaceId: "space-a" },
    tag("Old", 3),
  ];
  assert.deepEqual(tagsForPage(all, "space-a").map((t) => t.name), ["Dev", "Global", "Old"]);
  assert.deepEqual(tagsForPage(all, "space-b").map((t) => t.name), ["Global", "Old", "Sales"]);
  assert.deepEqual(tagsForPage(all, null).map((t) => t.name), ["Global", "Old"], "a page without a space sees the workspace's only");
  assert.deepEqual(all.map((t) => t.name), ["Sales", "Global", "Dev", "Old"], "the given list stays as it is");
});

test("a chip is stored as a span with the tag's id and name and read back", () => {
  const html = `<p>Siehe <span data-tag="${ID}" class="tag-mention">#Kunde A</span> heute</p>`;
  const json = parsedDocument(cleanHtml(html));
  const chip = json.content[0].content[1];
  assert.equal(chip.type, TAG_MENTION);
  assert.deepEqual({ ...chip.attrs }, { id: ID, name: "Kunde A" });
  const again = jsonHtml(json);
  assert.match(again, new RegExp(`<span data-tag="${ID}" class="tag-mention">#Kunde A</span>`));
  // Copy and paste of the editor's own element (with Android's guards).
  const pasted = parsedDocument(`<p><span data-tag="${ID}" class="tag-mention page-tag">​#Urgent​</span></p>`);
  assert.deepEqual({ ...pasted.content[0].content[0].attrs }, { id: ID, name: "Urgent" });
  // A foreign or broken id keeps the name; an empty name is no chip.
  const odd = parsedDocument(cleanHtml(`<p><span data-tag="x" class="tag-mention">#Alt</span><span data-tag="${ID}"></span></p>`));
  assert.deepEqual(odd.content[0].content.map((n) => ({ ...n.attrs })), [{ id: "", name: "Alt" }]);
  // Its text in the plain text of the document (search, AI, task lines).
  const doc = schema.nodeFromJSON(json);
  assert.equal(doc.textContent, "Siehe #\"Kunde A\" heute");
  assert.match(htmlText(again), /#Kunde A/);
});

test("Markdown: “#Name” in plain Markdown, a directive with the id in Flowplan's own", () => {
  const html = `<p>Siehe <span data-tag="${ID}" class="tag-mention">#Urgent</span> und <span data-tag="${ID}" class="tag-mention">#Kunde A</span></p>`;
  const context = { url: (u: string) => u, linked: () => null };
  assert.equal(htmlToMarkdown(html, context).trim(), 'Siehe #Urgent und #"Kunde A"');
  const own = htmlToMarkdown(html, context, { directives: true }).trim();
  assert.equal(own, `Siehe :mention[Urgent]{tag=${ID}} und :mention[Kunde A]{tag=${ID}}`);
  assert.equal(tagMentionText("Kunde A"), '#"Kunde A"');
  assert.equal(tagMentionText("my_tag"), "#my_tag");
  // Read back: a chip for a tag the page may use, plain "#Name" otherwise.
  const back = markdownToHtml(own, undefined, { directive: (kind, id) => (kind === "tag" && id === ID ? { name: "Dringend" } : null) });
  assert.match(back, new RegExp(`<span data-tag="${ID}" class="tag-mention">#Dringend</span>`));
  const unknown = markdownToHtml(`:mention[Urgent]{tag=${ID}}`, undefined, { directive: () => null });
  assert.doesNotMatch(unknown, /data-tag/);
  assert.match(unknown, /#Urgent/);
  // Plain Markdown "#word" stays text (not a heading, not a chip).
  assert.match(markdownToHtml("Siehe #Urgent"), /<p>Siehe #Urgent<\/p>/);
});

// The chip's colour (app/page-properties.css): the gray of stored chips
// (.tag-mention alone) must not reach the editor's chips (.tag-mention
// .page-tag .page-tag-<colour>). In v0.14.0 a plain .tag-mention rule set
// --tag-bg/--tag-fg after .page-tag-<colour>, with the same weight, and every
// chip in the text was gray (tests/browser/tag-mention.spec.ts checks the
// drawn colour).
test("only stored chips without .page-tag set the gray of a tag chip", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../app/page-properties.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
  const setting = rules.filter((rule) => /--tag-(bg|fg)\s*:/.test(rule.body) && /\.tag-mention\b(?!-)/.test(rule.selector));
  assert.ok(setting.length > 0, "stored chips keep their gray");
  for (const rule of setting)
    for (const part of rule.selector.split(",")) if (/\.tag-mention\b(?!-)/.test(part)) assert.match(part, /:not\(\.page-tag\)/, `${part.trim()} would turn the editor's chips gray`);
});
