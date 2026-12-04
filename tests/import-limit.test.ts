// The import limit in the browser (#855): a file above it is refused
// before it is uploaded, and a refusal without the server's text (a
// reverse proxy's bare 413) still says what happened and what to do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { importErrorText, importLimitLine, importLimitOf, importRefusal, importTooLargeText, ImportRefused } from "../lib/import-limit";

const de = (text: string) => text;
const en = (_: string, english: string) => english;
const MB = 1024 * 1024;

test("the limit comes from the bootstrap's myLimits", () => {
  assert.equal(importLimitOf(null), null);
  assert.equal(importLimitOf({ storageMb: 0, workspaces: 0, uploadMb: 10, usedBytes: 0, ownedWorkspaces: 1 }), null, "an older server without importMb: no check");
  assert.deepEqual(importLimitOf({ storageMb: 0, workspaces: 0, uploadMb: 10, usedBytes: 0, ownedWorkspaces: 1, importMb: 100, moreUrl: "https://example.test/plans" }), {
    mb: 100,
    fixed: false,
    admin: false,
    more: true,
  });
  assert.equal(importLimitLine(de, { mb: 100, fixed: false, admin: false, more: false }), "Für dich gilt beim Import: höchstens 100 MB je Datei.");
  assert.equal(importLimitLine(en, null), "");
});

test("a file above the limit is refused before uploading, with what helps", () => {
  const member = { mb: 100, fixed: false, admin: false, more: false };
  assert.equal(importTooLargeText(de, { size: 100 * MB }, member), null, "exactly the limit fits");
  assert.equal(importTooLargeText(de, { size: 387 * MB }, null), null, "no limit known: the server decides");
  const vault = importTooLargeText(de, { size: 387 * MB }, member)!;
  assert.match(vault, /^Die Datei ist 387 MB groß – importieren kannst du höchstens 100 MB\./);
  assert.match(vault, /Obsidian-Tresor etwa ordnerweise/);
  assert.match(vault, /Anhänge/);
  assert.match(vault, /bitte die Administration um eine höhere Grenze/);
  assert.match(importTooLargeText(en, { size: 387 * MB }, member)!, /^The file is 387 MB – you can import at most 100 MB\. Split the export/);
  // Who can raise it: a plan (the instance's link for more), the
  // administrator's setting, or the variable.
  assert.match(importTooLargeText(de, { size: 387 * MB }, { ...member, more: true })!, /Mehr Speicher oder KI\?/);
  assert.match(importTooLargeText(de, { size: 387 * MB }, { ...member, admin: true })!, /Einstellungen → Instanz → Grenzen & Aufbewahrung/);
  assert.match(importTooLargeText(en, { size: 387 * MB }, { ...member, admin: true, fixed: true })!, /raise FLOWPLAN_IMPORT_MAX_MB/);
  assert.match(importTooLargeText(de, { size: 387 * MB }, { ...member, more: true, fixed: true })!, /bitte die Administration/, "the variable is the operator's");
});

test("a refusal says the server's text, or one of its own for a bare 413", () => {
  const limit = { mb: 100, fixed: false, admin: false, more: false };
  const server = importRefusal(413, { error: "Die Datei darf höchstens 100 MB groß sein." });
  assert.ok(!(server instanceof ImportRefused));
  assert.equal(importErrorText(de, server, limit), "Die Datei darf höchstens 100 MB groß sein.");
  assert.equal(importRefusal(413, { error: "x" }, () => "translated").message, "translated");
  // A reverse proxy's 413: no body, an HTML page, or JSON without "error".
  for (const body of [null, "<html>413 Request Entity Too Large</html>", {}]) {
    const bare = importRefusal(413, body);
    assert.ok(bare instanceof ImportRefused);
    assert.match(importErrorText(de, bare, limit), /^Die Datei ist zu groß für den Import \(höchstens 100 MB\)\. Teile den Export/);
  }
  assert.match(importErrorText(en, importRefusal(413, null), null), /^The file is too large for the import\. Split the export.*ask the administration/);
  assert.equal(importErrorText(en, importRefusal(502, null), limit), "Import failed (error 502).");
  assert.equal(importErrorText(en, new Error("network"), limit), "No connection to the server.");
  assert.equal(importErrorText(de, new Error(""), limit), "Import fehlgeschlagen.");
});
