// German left in English texts (#755, #774): the AI's reading lines, the
// whiteboard's sample diagrams and the BibTeX placeholder follow the
// interface language.
import test from "node:test";
import assert from "node:assert/strict";
import { translate } from "@/lib/i18n";
import { readItemText } from "@/lib/ai/plan-shared";
import { DIAGRAM_EXAMPLES, diagramExample } from "@/lib/whiteboard-diagram-examples";
import { parseDiagramText } from "@/lib/whiteboard-diagram-import";
import { bibtexPlaceholder } from "@/lib/citations";

const GERMAN = /[„äöüßÄÖÜ]|\b(Antrag|Kunde|Bestellung|Tier|Hund|Müller|Ja|Nein)\b/;

test("the AI's reading lines quote titles the English way in English (#755)", () => {
  const en = translate("en"), de = translate("de");
  for (const kind of ["page", "database", "search", "list"] as const) {
    const item = { kind, title: "Project X" };
    for (const start of [false, true]) {
      assert.match(readItemText(item, en, start), /“Project X”/);
      assert.match(readItemText(item, de, start), /„Project X“/);
    }
  }
  assert.equal(readItemText({ kind: "page", title: "Project X" }, en), "“Project X”");
  assert.equal(readItemText({ kind: "search", title: "x" }, en), "search “x”");
  assert.equal(readItemText({ kind: "search", title: "x" }, en, true), "Search “x”");
});

test("the sample diagrams are German only in German and parse the same in both (#774)", () => {
  for (const [kind, example] of Object.entries(DIAGRAM_EXAMPLES)) {
    assert.doesNotMatch(example.english, GERMAN, kind);
    assert.deepEqual(diagramExample(kind, "de"), [example.source, example.german]);
    for (const language of ["en", "fr", "pl", "pt", "ru", "zh"]) assert.deepEqual(diagramExample(kind, language), [example.source, example.english]);
    const german = parseDiagramText(example.german, example.source).diagram;
    const english = parseDiagramText(example.english, example.source).diagram;
    assert.equal(english.kind, german.kind, kind);
    const count = (d: typeof german) => (d.kind === "sequence" ? d.participants.length : d.nodes.length);
    assert.equal(count(english), count(german), kind);
  }
  assert.equal(diagramExample("nope", "en"), null);
});

test("the BibTeX placeholder has a German name only in German (#774)", () => {
  assert.match(bibtexPlaceholder("de"), /Müller, Anna/);
  for (const language of ["en", "fr", "pl", "pt", "ru", "zh"]) {
    assert.match(bibtexPlaceholder(language), /^@article\{smith2021,/);
    assert.doesNotMatch(bibtexPlaceholder(language), GERMAN);
  }
});
