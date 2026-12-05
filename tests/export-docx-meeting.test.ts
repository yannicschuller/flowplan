// Word export of the meeting block (#900): its title, the labels of its
// parts and every passage of the transcript reach the .docx.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-export-docx-meeting-"));
const { buildDocx } = await import("../lib/export-docx");
const { readExportZip } = await import("./helpers/read-export-zip");
const { assertWellFormedXml } = await import("./helpers/xml-check");

test("Word keeps a meeting's title, part labels and transcript (#900)", async () => {
  const html =
    `<div data-meeting="00000000-0000-4000-8000-000000000001" data-meeting-title="Weekly Sync" class="meeting-block"><p class="meeting-title">Weekly Sync</p><div class="meeting-parts">` +
    `<div data-meeting-part="summary"><p>Angebot verschicken</p></div>` +
    `<div data-meeting-part="agenda"><p></p></div>` +
    `<div data-meeting-part="transcript"><p data-segment="s1" data-start="497" data-end="502" data-speaker="Anna">Ich schicke das Angebot &amp; den Plan.</p>` +
    `<p data-segment="s2" data-start="503" data-end="505">Gut.</p></div></div></div>`;
  const bytes = await buildDocx({ title: "T", sections: [{ title: "T", html }], file: () => null, url: (raw) => raw });
  const document = (await readExportZip(bytes)).get("word/document.xml")!.toString("utf8");
  assertWellFormedXml(document);
  assert.match(document, /<w:b\/><\/w:rPr><w:t xml:space="preserve">Weekly Sync<\/w:t>/);
  assert.match(document, />(Zusammenfassung|Summary)</);
  assert.match(document, /Angebot verschicken/);
  // An empty part gets no label.
  assert.doesNotMatch(document, />(Notizen|Notes)</);
  assert.match(document, />(Transkript|Transcript)</);
  assert.match(document, /08:17<\/w:t>.*?Anna:<\/w:t>.*?Ich schicke das Angebot &amp; den Plan\.<\/w:t>/);
  assert.match(document, /08:23<\/w:t>.*?Gut\.<\/w:t>/);
});
