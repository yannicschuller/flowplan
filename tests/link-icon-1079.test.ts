// "Als Symbol" (#1079): URL properties and formulas with the format "Link"
// can show each address as a small icon chosen by its file type
// (lib/cell-links.ts). The property stores `linkDisplay: "icon"`; values,
// CSV and Markdown exports and the API keep the address. Nothing is fetched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Page } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-link-icon-"));
process.env.APP_URL = "https://flowplan.example.test";
const { one, run, id } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { command, database } = await import("../lib/api");
const { exportMarkdown } = await import("../lib/markdown-export");
const { addProperty, updateProperty, propertySettings } = await import("../lib/mcp-properties");
const { LINK_FORMAT, linkExtension, linkIconHref, linkIconKind, linkIconOffered, showsLinkIcon } = await import("../lib/cell-links");
const { displayText } = await import("../lib/field-format");
const { clipboardCell } = await import("../lib/database-clipboard");
const { databaseCsv } = await import("../lib/database-csv");
const { defaultColumnWidth, ICON_COLUMN, OTHER_COLUMN } = await import("../lib/column-widths");
const { field: fieldSchema } = await import("../lib/database-schema");

test("the icon follows the file extension, ignoring query string, fragment and letter case", () => {
  const cases: [string, string][] = [
    ["https://shop.example/uploads/Rechnung-42.pdf", "pdf"],
    ["https://shop.example/uploads/Rechnung-42.PDF", "pdf"],
    ["https://shop.example/dl/Lieferschein.pdf?token=abc&x=1", "pdf"],
    ["https://shop.example/dl/Gutschrift.pdf#page=2", "pdf"],
    ["https://shop.example/dl/Gutschrift.Pdf?download=1#page=2", "pdf"],
    ["https://cdn.example/foto.JPEG", "image"],
    ["https://cdn.example/a/b/logo.svg", "image"],
    ["https://cdn.example/Bild%20mit%20Leerzeichen.png", "image"],
    ["https://files.example/Angebot.docx", "document"],
    ["https://files.example/notes.odt", "document"],
    ["https://files.example/Kalkulation.XLSX", "spreadsheet"],
    ["https://files.example/export.csv?v=3", "spreadsheet"],
    ["https://files.example/Pitch.pptx", "presentation"],
    ["https://files.example/backup.tar.gz", "archive"],
    ["https://files.example/fotos.zip", "archive"],
    ["https://media.example/podcast.mp3", "audio"],
    ["https://media.example/clip.MP4", "video"],
    // No or an unknown extension: a plain link.
    ["https://example.org", "link"],
    ["https://example.org/", "link"],
    ["https://example.org/rechnungen/42", "link"],
    ["https://example.org/report.html", "link"],
    ["https://example.org/folder.pdf/", "link"],
    ["https://example.org/.pdf", "link"],
    // The extension in the query string or fragment does not count.
    ["https://example.org/download?file=a.pdf", "link"],
    ["https://example.org/view#a.pdf", "link"],
    ["https://example.pdf/", "link"],
  ];
  for (const [href, kind] of cases) assert.equal(linkIconKind(href), kind, href);
  assert.equal(linkExtension("https://shop.example/dl/X.PDF?y=1#z"), "pdf");
  assert.equal(linkExtension("not a url"), "");
});

const url = (linkDisplay?: "icon"): Field => ({ id: "u", name: "Rechnung", type: "url", linkDisplay });
const formula = (format?: string, linkDisplay?: "icon"): Field => ({ id: "f", name: "Beleg", type: "formula", format, linkDisplay });

test("only URL properties and Link formulas with the option show icons, for safe http(s) addresses only", () => {
  assert.equal(linkIconOffered(url()), true);
  assert.equal(linkIconOffered(formula(LINK_FORMAT)), true);
  assert.equal(linkIconOffered(formula()), false);
  assert.equal(linkIconOffered(formula("eur")), false);
  assert.equal(linkIconOffered({ type: "text" }), false);
  assert.equal(linkIconOffered({ type: "email" }), false);
  assert.equal(showsLinkIcon(url("icon")), true);
  assert.equal(showsLinkIcon(url()), false);
  assert.equal(showsLinkIcon(formula(LINK_FORMAT, "icon")), true);
  // A formula without "Link" keeps its text even with a stale option.
  assert.equal(showsLinkIcon(formula(undefined, "icon")), false);
  assert.equal(showsLinkIcon({ type: "text", linkDisplay: "icon" }), false);

  const pdf = "https://shop.example/a.pdf";
  assert.equal(linkIconHref(url("icon"), pdf), pdf);
  assert.equal(linkIconHref(url("icon"), `  ${pdf}  `), pdf);
  assert.equal(linkIconHref(formula(LINK_FORMAT, "icon"), pdf), pdf);
  assert.equal(linkIconHref(url(), pdf), null);
  // Same safety rules as links: http(s) only, no credentials, no odd characters.
  for (const value of [
    "",
    "   ",
    "javascript:alert(1)",
    "data:text/html,<b>x</b>",
    "mailto:ana@example.org",
    "ana@example.org",
    "//example.org/a.pdf",
    "/relative/a.pdf",
    "shop.example/a.pdf",
    "https://user:secret@example.org/a.pdf",
    'https://example.org/"onmouseover=x.pdf',
    "https://example.org/a b.pdf",
    42,
    null,
    undefined,
    ["https://example.org/a.pdf"],
  ]) {
    assert.equal(linkIconHref(url("icon"), value), null, String(value));
    assert.equal(linkIconHref(formula(LINK_FORMAT, "icon"), value), null, String(value));
  }
});

test("the field schema validates the option, and icon columns start narrow", () => {
  assert.equal(fieldSchema.parse({ id: "u", name: "Rechnung", type: "url", linkDisplay: "icon" }).linkDisplay, "icon");
  assert.equal(fieldSchema.parse({ id: "u", name: "Rechnung", type: "url" }).linkDisplay, undefined);
  assert.throws(() => fieldSchema.parse({ id: "u", name: "Rechnung", type: "url", linkDisplay: "thumbnail" }));
  assert.throws(() => fieldSchema.parse({ id: "u", name: "Rechnung", type: "url", linkDisplay: true }));
  assert.equal(defaultColumnWidth(url("icon"), false), ICON_COLUMN);
  assert.equal(defaultColumnWidth(formula(LINK_FORMAT, "icon"), false), ICON_COLUMN);
  assert.ok(ICON_COLUMN < OTHER_COLUMN);
  assert.equal(defaultColumnWidth(url(), false), OTHER_COLUMN);
  assert.equal(defaultColumnWidth(formula(undefined, "icon"), false), OTHER_COLUMN);
  assert.match(propertySettings.linkDisplay.description || "", /icon/);
});

test("copying, CSV and display texts keep the address", () => {
  const pdf = "https://shop.example/Rechnung.pdf?x=1";
  const ctx = { yes: "Ja", no: "Nein", untitled: "Ohne Titel", unavailable: "Nicht verfügbar" };
  for (const field of [url("icon"), formula(LINK_FORMAT, "icon")]) {
    assert.equal(displayText(field, pdf), pdf);
    assert.equal(clipboardCell(field, pdf, ctx), pdf);
  }
  const title: Field = { id: "title", name: "Name", type: "text" };
  const fields = [title, url("icon"), formula(LINK_FORMAT, "icon")];
  const csv = databaseCsv(fields, fields, [{ cells: { title: "A", u: pdf, f: pdf } }], ctx);
  assert.ok(csv.includes(`${pdf},${pdf}`), csv);
});

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}

test("properties accept the option for URLs and Link formulas, refuse it elsewhere; Markdown keeps the address", async () => {
  const owner = await person("Ana");
  const wid = await createWorkspace(owner.id, "Shop");
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const dbId = await createPage(wid, space, owner.id, "Belege", "database");
  const page = async () => (await one<Page>("SELECT * FROM pages WHERE id=?", dbId))!;
  const stored = async (fid: string) => (await database(dbId)).fields.find((f) => f.id === fid)!;

  const invoice = await addProperty(owner, await page(), { name: "Rechnung", type: "url", linkDisplay: "icon" });
  assert.equal((await stored(invoice)).linkDisplay, "icon");
  const credit = await addProperty(owner, await page(), {
    name: "Gutschrift",
    type: "formula",
    formula: 'concat("https://shop.example/gs/", prop("Rechnung"), ".pdf")',
    format: LINK_FORMAT,
    linkDisplay: "icon",
  });
  assert.equal((await stored(credit)).linkDisplay, "icon");
  // Not for other types, nor for formulas without "Link".
  await assert.rejects(addProperty(owner, await page(), { name: "Notiz", type: "text", linkDisplay: "icon" }), { status: 400 });
  await assert.rejects(addProperty(owner, await page(), { name: "Summe", type: "formula", formula: "1 + 1", linkDisplay: "icon" }), {
    status: 400,
  });
  // "text" switches it off.
  await updateProperty(owner, await page(), invoice, { linkDisplay: "text" });
  assert.equal((await stored(invoice)).linkDisplay, undefined);
  await updateProperty(owner, await page(), invoice, { linkDisplay: "icon" });
  // Another format or type leaves the option behind.
  await updateProperty(owner, await page(), credit, { format: "" });
  assert.equal((await stored(credit)).linkDisplay, undefined);
  await updateProperty(owner, await page(), credit, { format: LINK_FORMAT, linkDisplay: "icon" });
  const other = await addProperty(owner, await page(), { name: "Lieferschein", type: "url", linkDisplay: "icon" });
  await updateProperty(owner, await page(), other, { type: "text" });
  assert.equal((await stored(other)).linkDisplay, undefined);

  const pdf = "https://shop.example/r/42.pdf";
  await command(owner, { action: "row.create", pageId: dbId, cells: { title: "Bestellung 42", [invoice]: pdf } });
  const md = (await exportMarkdown(owner, { pageId: dbId, format: "markdown", includeSubpages: false })).bytes.toString();
  assert.ok(md.includes(`(<${pdf}>)`), md);
  assert.ok(md.includes("https://shop.example/gs/"), md);
});
