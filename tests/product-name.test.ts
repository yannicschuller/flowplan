// What was stored or sent while the app was still called Flowplan reads on
// under its name K-Note.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { englishMessage, localizedMessage } from "../modules/i18n/i18n-errors";
import { deviceLabel, shownDevice } from "../modules/shared/device-name";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-product-name-"));
const { stripFooter } = await import("../modules/calendar/calendar-sync");
const { ASK_SYSTEM } = await import("../modules/ai/ask");
const { ACTIONS_SYSTEM } = await import("../modules/ai/actions");
const { PLAN_SYSTEM } = await import("../modules/ai/plan-read");
const { PAGE_EDIT_SYSTEM } = await import("../modules/ai/page-edit");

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

test("the bundled help calls the app K-Note, and what upstream runs itself Flowplan", () => {
  const section = z.object({ slug: z.string(), page: z.string(), heading: z.string(), paragraphs: z.array(z.string()) });
  const help = z.object({ de: z.array(section), en: z.array(section) }).parse(JSON.parse(readFileSync(new URL("../modules/ai/help-docs.json", import.meta.url), "utf8")));
  const texts = (slug: string) => help.en.filter((s) => s.slug === slug).flatMap((s) => [s.page, s.heading, ...s.paragraphs]);
  assert.ok(texts("first-steps").some((text) => text.includes("K-Note")));
  assert.ok(texts("api-and-webhooks").some((text) => text.includes("X-Flowplan-Signature")));
  assert.ok(texts("hosted").some((text) => text.includes("Flowplan")));
  assert.ok(!texts("hosted").some((text) => text.includes("K-Note")));
  assert.ok(texts("templates").some((text) => text.includes("with Open in Flowplan there")));
  assert.ok(help.en.some((s) => s.paragraphs.some((text) => text.includes("Support K-Note"))));
  for (const s of [...help.de, ...help.en]) for (const text of s.paragraphs) assert.doesNotMatch(text, /K-Note[- ]Discord|K-Note.*GitHub Container Registry/);
  // An address or a store entry of upstream is never offered as K-Note's.
  for (const s of [...help.de, ...help.en])
    for (const text of s.paragraphs) if (/(?<!docs\.)flowplan\.org|App Store/.test(text)) assert.doesNotMatch(text, /K-Note/, `${s.slug}: ${text.slice(0, 120)}`);
});

test("the AI is told that the app is K-Note", () => {
  for (const system of [ASK_SYSTEM, ACTIONS_SYSTEM, PLAN_SYSTEM, PAGE_EDIT_SYSTEM]) {
    assert.match(system, /K-Note/);
    assert.doesNotMatch(system, /Flowplan/);
  }
});
