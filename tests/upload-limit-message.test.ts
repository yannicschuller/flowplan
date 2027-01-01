// The refusal of a file above the person's upload limit
// (lib/upload-request.ts uploadTooLarge): it names the limit and who can
// raise it – an administrator learns where, everybody else that the
// administration can – in German and, through lib/i18n-errors.ts, English.
import { test } from "node:test";
import assert from "node:assert/strict";
import { uploadTooLarge } from "../lib/upload-request";
import { englishMessage } from "../lib/i18n-errors";

test("a file above the upload limit: the limit, and who can raise it", () => {
  const member = uploadTooLarge(10, { isAdmin: false });
  assert.equal(member.status, 413);
  assert.equal(member.message, "Die Datei ist zu groß: Du kannst Dateien bis 10 MB hochladen. Die Administration kann diese Grenze erhöhen.");
  assert.equal(englishMessage(member.message), "The file is too large: you can upload files up to 10 MB. Your administrator can raise this limit.");
  // Without a person (as before): the same as for a member.
  assert.equal(uploadTooLarge(10).message, member.message);

  const admin = uploadTooLarge(250, { isAdmin: true });
  assert.equal(admin.status, 413);
  assert.match(admin.message, /^Die Datei ist zu groß: Du kannst Dateien bis 250 MB hochladen\. /);
  assert.match(admin.message, /unter Einstellungen → Instanz → Grenzen & Aufbewahrung \(Größte Datei beim Hochladen\)/);
  assert.equal(
    englishMessage(admin.message),
    "The file is too large: you can upload files up to 250 MB. You can raise the limit under Settings → Instance → Limits & retention (Largest upload).",
  );
});
