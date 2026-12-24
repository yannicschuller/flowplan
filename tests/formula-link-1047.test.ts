// The "Link" format of formula properties (#1047): a text result that is an
// http(s) address shows as a link like a URL property – in the app
// (modules/database-model/cell-links.ts formulaHref), in Markdown exports – and the format is
// offered and accepted for formulas only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-formula-link-"));
process.env.APP_URL = "https://flowplan.example.test";
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { command, database } = await import("../modules/api/api");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { addProperty, updateProperty, propertySettings } = await import("../modules/mcp/mcp-properties");
const { formulaHref, formulaLinkHref, linkLabel, LINK_FORMAT } = await import("../modules/database-model/cell-links");
const { displayText, fieldUnit, formulaFormats, formulaNumberFormat, numberFormats, unitFormat } = await import("../modules/database-model/field-format");

const formula = (format?: string) => ({ type: "formula" as const, format });

test("only formulas with the format Link and an http(s) text result become links", () => {
  const url = "https://shop.example/wp-content/uploads/Ana.pdf";
  assert.equal(formulaHref(formula(LINK_FORMAT), url), url);
  assert.equal(formulaHref(formula(LINK_FORMAT), "  http://example.org/a b  "), null);
  assert.equal(formulaHref(formula(LINK_FORMAT), " http://example.org/x "), "http://example.org/x");
  // Without the format, with another format or another type: text.
  assert.equal(formulaHref(formula(), url), null);
  assert.equal(formulaHref(formula("eur"), url), null);
  assert.equal(formulaHref({ type: "text", format: LINK_FORMAT }, url), null);
  assert.equal(formulaHref({ type: "number", format: LINK_FORMAT }, url), null);
  // Anything that is no safe web address stays text.
  for (const value of [
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,<b>x</b>",
    "mailto:ana@example.org",
    "ana@example.org",
    "//example.org/x",
    "/relative/path",
    "shop.example/file.pdf",
    "https://",
    "https://user:secret@example.org/",
    'https://example.org/"onmouseover=x',
    "https://example.org/<script>",
    `https://example.org/${"a".repeat(2001)}`,
    42,
    true,
    null,
    undefined,
    ["https://example.org/"],
  ])
    assert.equal(formulaHref(formula(LINK_FORMAT), value), null, String(value));
  // The editor's hint looks at the result alone.
  assert.equal(formulaLinkHref(url), url);
  assert.equal(formulaLinkHref("Ana"), null);
  // The label is shortened like a URL property's.
  assert.equal(linkLabel(formulaHref(formula(LINK_FORMAT), url)!), "shop.example/wp-content/uploads/Ana.pdf");
});

test("Link is a formula format only, without a unit and without number formatting", () => {
  assert.equal(formulaFormats[LINK_FORMAT], "Link");
  assert.equal(Object.hasOwn(numberFormats, LINK_FORMAT), false);
  for (const key of Object.keys(numberFormats)) assert.equal(formulaFormats[key], numberFormats[key]);
  assert.equal(unitFormat(LINK_FORMAT), false);
  assert.equal(fieldUnit({ format: LINK_FORMAT, unit: "kg" }), "");
  assert.equal(formulaNumberFormat({ format: LINK_FORMAT }), false);
  assert.equal(formulaNumberFormat({ format: "eur" }), true);
  assert.equal(formulaNumberFormat({ unit: "kg" }), true);
  // A number result of a Link formula is written like one without a format
  // (#1643: ungrouped, the language's decimal sign); text stays text.
  const field = { type: "formula" as const, format: LINK_FORMAT, unit: "kg" };
  assert.equal(displayText(field, 1234.5), "1234,5");
  assert.equal(displayText(field, "https://example.org/a"), "https://example.org/a");
  assert.match(propertySettings.format.description || "", /formula only: link/);
});

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}

test("properties accept Link for formulas, refuse it elsewhere, and Markdown exports link the address", async () => {
  const owner = await person("Ana");
  const wid = await createWorkspace(owner.id, "Shop");
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const dbId = await createPage(wid, space, owner.id, "Rechnungen", "database");
  const page = async () => (await one<Page>("SELECT * FROM pages WHERE id=?", dbId))!;
  await addProperty(owner, await page(), { name: "Vorname", type: "text" });
  const linkId = await addProperty(owner, await page(), {
    name: "Rechnung",
    type: "formula",
    formula: 'concat("https://shop.example/wp-content/uploads/", prop("Vorname"), ".pdf")',
    format: LINK_FORMAT,
  });
  await addProperty(owner, await page(), {
    name: "Gruß",
    type: "formula",
    formula: 'concat("Hallo ", prop("Vorname"))',
    format: LINK_FORMAT,
  });
  const fields = (await database(dbId)).fields;
  assert.equal(fields.find((f) => f.id === linkId)!.format, LINK_FORMAT);
  // Not for number properties.
  await assert.rejects(addProperty(owner, await page(), { name: "Betrag", type: "number", format: LINK_FORMAT }), { status: 400 });
  const amount = await addProperty(owner, await page(), { name: "Summe", type: "number" });
  await assert.rejects(updateProperty(owner, await page(), amount, { format: LINK_FORMAT }), { status: 400 });
  // A formula that becomes a number property leaves the format behind.
  const other = await addProperty(owner, await page(), { name: "Andere", type: "formula", formula: "1 + 1", format: LINK_FORMAT });
  await updateProperty(owner, await page(), other, { type: "number" });
  assert.equal((await database(dbId)).fields.find((f) => f.id === other)!.format, undefined);

  const vorname = fields.find((f) => f.name === "Vorname")!.id;
  await command(owner, { action: "row.create", pageId: dbId, cells: { title: "Ana", [vorname]: "Ana" } });
  await command(owner, { action: "row.create", pageId: dbId, cells: { title: "Kaputt", [vorname]: "a b" } });
  const md = (await exportMarkdown(owner, { pageId: dbId, format: "markdown", includeSubpages: false })).bytes.toString();
  assert.ok(md.includes("(<https://shop.example/wp-content/uploads/Ana.pdf>)"), md);
  // A result with a space is no address: plain text, no link.
  assert.ok(md.includes("| https\\://shop.example/wp-content/uploads/a b.pdf |"), md);
  assert.ok(!md.includes("uploads/a b.pdf>)"));
  // A text result is text, also with the format.
  assert.ok(md.includes("Hallo Ana"));
  assert.ok(!/\]\(Hallo/.test(md));
});
