// The texts of page links for readers without access (lib/link-labels.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { HIDDEN_LINK_LABELS, isLabelPlaceholder, labelWithTitle, pageLinksIn, relabelLinks, showsTitle } from "../lib/link-labels";
import { existsSync, readFileSync } from "node:fs";
import { relabelMentions } from "../lib/whiteboard-richtext";

const PAGE = "0b7c6a4e-1d2f-4a3b-9c8d-7e6f5a4b3c2d";

test("the neutral labels are the catalogues' own words", () => {
  for (const [locale, label] of Object.entries(HIDDEN_LINK_LABELS)) {
    const file = new URL(`../locales/${locale}.json`, import.meta.url);
    const own = locale === "de" ? "Seite ohne Zugriff" : existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, string>)["Page without access"] : undefined;
    assert.equal(label, own ?? "Page without access", locale);
  }
});
test("title, own wording or placeholder", () => {
  assert.ok(showsTitle(" Plan ", "Plan") && showsTitle("Plan › first words", "Plan"));
  assert.ok(!showsTitle("the plan", "Plan") && !showsTitle("Plan B", "Plan") && !showsTitle("", ""));
  for (const text of ["…", "… › words", "Seite ohne Zugriff", "Page without access"]) assert.ok(isLabelPlaceholder(text), text);
  assert.ok(!isLabelPlaceholder("Plan …"));
  assert.equal(labelWithTitle("… › words", "Plan"), "Plan › words");
  assert.equal(labelWithTitle("…", ""), "…");
});
test("links in stored HTML", () => {
  const html = `<p><a href="/#page=${PAGE}&amp;block=b-1" data-page-link="">A &amp; B › c</a> <a href="https://example.org/#x">A</a> <a href="/#page=${PAGE}"><strong>Plan</strong></a></p>`;
  assert.deepEqual(pageLinksIn(html).map((l) => l.text), ["A & B › c", "Plan"]);
  assert.equal(relabelLinks(html, () => null), html);
  assert.equal(relabelLinks(html, (l) => (l.text === "Plan" ? "<x>" : null)), html.replace("<strong>Plan</strong>", "&lt;x&gt;"));
});
test("mentions in whiteboard texts", () => {
  const text = `See [Plan](/#page=${PAGE}) and [site](https://example.org)`;
  assert.equal(relabelMentions(text, () => null), text);
  assert.equal(relabelMentions(text, () => "New"), text.replace("[Plan]", "[New]"));
});

test("markup inside a link never comes back as markup", () => {
  const html = '<p><a href="#page=0f8fad5b-d9cb-469f-a165-70867728950e">a<b>b</b>&lt;script&gt;<script</a></p>';
  assert.equal(pageLinksIn(html)[0].text, "ab<script>");
  assert.equal(
    relabelLinks(html, (link) => link.text + "!"),
    '<p><a href="#page=0f8fad5b-d9cb-469f-a165-70867728950e">ab&lt;script&gt;!</a></p>',
  );
});
