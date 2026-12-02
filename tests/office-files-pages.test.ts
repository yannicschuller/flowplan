// A Pages package (a folder on the Mac) arrives zipped from Safari's upload
// as "Name.pages.zip" (#799): it is still a Pages document.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isPagesName, isPreviewableOffice, officeKindOf } from "../lib/office-files";

test("Name.pages and Name.pages.zip are Pages documents with a preview", () => {
  for (const name of ["Bericht.pages", "Bericht.pages.zip", "BERICHT.PAGES.ZIP", " Notiz.pages.zip "]) {
    assert.equal(officeKindOf(name), "pages", name);
    assert.equal(isPreviewableOffice(name), true, name);
    assert.equal(isPagesName(name), true, name);
  }
  for (const name of ["Archiv.zip", "pages.zip", "Bericht.docx"]) assert.equal(isPagesName(name), false, name);
  assert.equal(officeKindOf("Archiv.zip"), null);
});
