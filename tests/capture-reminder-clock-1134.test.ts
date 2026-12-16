// #1134: quick capture's reminder chip ("!", modules/capture/desktop-capture.ts) words
// its time in the person's clock (modules/shared/clock-pref.ts, #986) like the date
// chip, never "08:00 AM". The fork always shows 24 hours (clockHours) and its
// own date format: "2026-12-15 (Tue) 08:00", whatever the choice, the app's
// clock (`hours24`) or the regional format of Accept-Language say.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import type { Locale } from "../modules/i18n/i18n";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-capture-reminder-clock-1134-"));
process.env.FLOWPLAN_OCR = "0";
const { id, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { setUserClock } = await import("../modules/notifications/user-clock");
const D = await import("../modules/capture/desktop-capture");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Clock Owner", "clock-owner@example.test");
const O: Identity = { id: uid, name: "Clock Owner", email: "clock-owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(O.id, "Clock");
const sid = (await bootstrap(O, wid)).spaces[0].id;
const notes = createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, title: "Notes", kind: "document" })).id;
const TODAY = "2026-12-14";
const label = async (text: string, extra: { hours24?: boolean } = {}, acceptLanguage?: string, locale: Locale = "en") =>
  (await withContentLocale(locale, () => D.capturePreview(O, { targetId: notes, today: TODAY, locale, task: true, text, ...extra }, acceptLanguage))).chips.find((c) => c.kind === "reminder")?.label;

test("24 hours chosen: the reminder chip reads 08:00 on an English page, like the date chip", async () => {
  await setUserClock(O, "24");
  assert.equal(await label("Test tomorrow 08:00 !"), "2026-12-15 (Tue) 08:00");
  assert.equal(await label("Test today 20:30 !"), "20:30");
  // The app's or browser's 12 hours do not override a chosen clock.
  assert.equal(await label("Test tomorrow 08:00 !", { hours24: false }, "en-US"), "2026-12-15 (Tue) 08:00");
});

test("12 hours chosen: the fork still shows 24 hours, also on a German page", async () => {
  await setUserClock(O, "12");
  assert.equal(await label("Test tomorrow 08:00 !"), "2026-12-15 (Tue) 08:00");
  assert.equal(await label("Test morgen 20:30 !", {}, undefined, "de"), "2026-12-15 (Di) 20:30");
});

test("automatic: 24 hours whatever the app's clock, the regional format or the language say", async () => {
  await setUserClock(O, "auto");
  assert.equal(await label("Test tomorrow 08:00 !", { hours24: true }), "2026-12-15 (Tue) 08:00");
  assert.equal(await label("Test tomorrow 08:00 !", {}, "en-DK,en;q=0.9"), "2026-12-15 (Tue) 08:00");
  assert.equal(await label("Test tomorrow 08:00 !", {}, "en-US,en;q=0.9"), "2026-12-15 (Tue) 08:00");
  assert.equal(await label("Test tomorrow 08:00 !"), "2026-12-15 (Tue) 08:00");
  assert.equal(await label("Test morgen 08:00 !", {}, undefined, "de"), "2026-12-15 (Di) 08:00");
});
