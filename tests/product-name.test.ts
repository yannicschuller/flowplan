// What was stored or sent while the app was still called Flowplan reads on
// under its name K-Note.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { englishMessage, localizedMessage } from "../modules/i18n/i18n-errors";
import { deviceLabel, shownDevice } from "../modules/shared/device-name";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-product-name-"));
const { stripFooter } = await import("../modules/calendar/calendar-sync");

test("a German message stored under the old name is still translated", () => {
  const old = "Lernerinnerungen pausiert: Du hast seit 30 Tagen nicht gelernt. Sobald du wieder lernst, erinnert Flowplan dich wieder.";
  assert.match(englishMessage(old), /^Study reminders paused: .*K-Note reminds you again\.$/);
  assert.equal(localizedMessage(old, "en"), localizedMessage(old.replace("Flowplan", "K-Note"), "en"));
  const deck = (name: string) => `„A“: Notizen mit und ohne Rückwärtskarte – die Rückwärtskarte gilt in ${name} für den ganzen Stapel (an).`;
  assert.equal(englishMessage(deck("Flowplan")), englishMessage(deck("K-Note")));
  assert.match(englishMessage(deck("K-Note")), /^“A”: notes with/);
});

test("the link back at the end of a calendar event is taken off under both names", () => {
  for (const name of ["Flowplan", "K-Note"]) assert.equal(stripFooter(`Bring the camera\n\n— ${name}: https://notes.example.test/#page=1&row=2`), "Bring the camera");
});

test("the apps read as K-Note, while a sign-in keeps the name it is compared by", () => {
  const app = deviceLabel("Mozilla/5.0 (iPhone) FlowplanMobile/1.0");
  assert.equal(app, "Flowplan app · iPhone");
  assert.equal(shownDevice(app), "K-Note app · iPhone");
  assert.equal(shownDevice("Flowplan desktop · macOS"), "K-Note desktop · macOS");
  assert.equal(shownDevice("Chrome · macOS"), "Chrome · macOS");
});
