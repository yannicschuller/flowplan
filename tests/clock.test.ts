// Absolute dates and times use one display format, retaining stored preferences for legacy clients.
import type { z } from "zod";
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { statusOrZod } from "./helpers/rejection";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-clock-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { commandActionNames } = await import("../modules/api/openapi");
const { localeTag } = await import("../modules/i18n/i18n");
const pref = await import("../modules/shared/clock-pref");
const clock = await import("../modules/ui/clock");
const { formatDateChip } = await import("../modules/document-model/date-chip");

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const evening = new Date(2026, 11, 7, 21, 5);
const morning = new Date(2026, 11, 7, 9, 5);
// German, English (British: 24 hours) and English (US: 12 hours) – the
// report came from "English (US)", picked from the phone's languages.
const de = localeTag("de"),
  en = localeTag("en"),
  us = localeTag("en-US");
// An app's bridge in the page (flowplan-app's window.FlowplanApp.hours24).
const inApp = (hours24: z.JSONType | undefined) => {
  Object.assign(globalThis, { window: { FlowplanApp: { platform: "android", version: "1.3.0", hours24 } } });
};
afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
  clock.setClockPrefLocal("auto");
});
const noMeridiem = (text: string) => assert.doesNotMatch(text, /AM|PM/i, text);

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}

test("stored values: automatic unless 24 or 12", () => {
  assert.equal(pref.DEFAULT_CLOCK, "auto");
  assert.equal(pref.clockPrefOf("24"), "24");
  assert.equal(pref.clockPrefOf("12"), "12");
  for (const value of [null, undefined, "", "auto", 24, "h23", {}]) assert.equal(pref.clockPrefOf(value), "auto", String(value));
});

test("24-hour display ignores legacy choices, device settings and locale", () => {
  for (const choice of pref.CLOCK_PREFS) {
    clock.setClockPrefLocal(choice);
    for (const device of [true, false, null, undefined]) {
      inApp(device);
      assert.equal(clock.deviceHours24(), device ?? null);
      assert.equal(pref.clockHours(choice, device), 24);
      assert.equal(clock.currentClockHours(), 24);
      for (const tag of [de, en, us, "ja-JP"]) {
        assert.equal(clock.formatTimeOfDay(evening, tag), "21:05");
        assert.equal(clock.formatTimeOfDay(morning, tag), "09:05");
        assert.equal(clock.formatTimeOfDay(new Date(2026, 11, 7, 0, 5), tag), "00:05");
        assert.equal(clock.formatDateTime(evening, tag), "2026-12-07 21:05");
        noMeridiem(new Date(evening).toLocaleString(tag, clock.clockOptions({ dateStyle: "medium", timeStyle: "short" })));
      }
    }
  }
  inApp("yes");
  assert.equal(clock.deviceHours24(), null, "only a boolean counts");
  Object.assign(globalThis, { window: { FlowplanDesktop: { hours24: false } } });
  assert.equal(clock.deviceHours24(), false);
  assert.equal(clock.formatTimeOfDay(evening, us), "21:05");
});

test("dates alone stay as they are; only options with a time get the hour cycle", () => {
  const date = { day: "numeric", month: "short" } as const;
  assert.deepEqual(pref.withClock(date, 24), date);
  assert.deepEqual(pref.withClock({ hour: "2-digit", minute: "2-digit", hour12: true }, 24), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  assert.deepEqual(pref.withClock({ timeStyle: "short" }, 12), { timeStyle: "short", hourCycle: "h23" });
  assert.deepEqual(pref.withClock({ hour: "2-digit" }, 12), { hour: "2-digit", hourCycle: "h23" });
  assert.deepEqual(pref.withClock({ hour: "2-digit" }, null), { hour: "2-digit", hourCycle: "h23" });
  assert.equal(clock.formatDateTime(evening, us, { second: "2-digit" }), "2026-12-07 21:05:00");
});

test("the browser's copy: primed once from the first bootstrap, then set by bootstraps and the settings", () => {
  clock.primeClockPref("24");
  assert.equal(clock.clockPref(), "auto", "a value set earlier is not overwritten by priming");
  clock.setClockPrefLocal("12");
  assert.equal(clock.clockPref(), "12");
  clock.setClockPrefLocal(undefined);
  assert.equal(clock.clockPref(), "auto", "a bootstrap without the field means automatic");
});

test("date chips use 24 hours even in legacy profiles (#983)", () => {
  const value = { date: "2026-12-07", time: "21:05", zone: "UTC" };
  const base = { tag: us, zone: "UTC", today: "2026-12-07" };
  assert.match(formatDateChip(value, base).label, /21:05/);
  assert.match(formatDateChip(value, { ...base, hours: 24 }).label, /21:05/);
  noMeridiem(formatDateChip(value, { ...base, hours: 24 }).title);
  assert.match(formatDateChip(value, { ...base, tag: de, hours: 12 }).label, /21:05/i);
});

test("the command is documented for the API and the SDKs", () => {
  assert.ok(commandActionNames.includes("profile.clock"));
  assert.match(read("sdk/typescript/flowplan.ts"), /action: "profile\.clock";\s*clock: "12" \| "24" \| "auto";/);
});

test("the journal's completed list and the other times of day use the helper", () => {
  const completed = read("modules/journal/ui/journal-completed.tsx");
  assert.match(completed, /formatTimeOfDay\(item\.at, LOCALE_TAG\)/);
  assert.doesNotMatch(completed, /hour: "2-digit"/);
  for (const file of ["modules/tasks/ui/my-tasks-add.tsx", "modules/chat/ui/chat-message.tsx", "modules/scheduling/ui/meeting-format.ts", "modules/meetings/ui/meeting-pickers.tsx", "modules/ui/ui/format.ts", "modules/document-model/date-chip-show.ts"])
    assert.match(read(file), /clockOptions|formatTimeOfDay|currentClockHours|displayTime|displayDateTime/, file);
});

test("each person saves their choice; it comes with the bootstrap on every device and is validated", async () => {
  const anna = await account("clock-anna"),
    ben = await account("clock-ben");
  const wid = await createWorkspace(anna.id, "Clock");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  assert.equal((await bootstrap(anna, wid)).clock, "auto", "never chosen: automatic");
  assert.deepEqual(await command(anna, { action: "profile.clock", clock: "24" }), { clock: "24" });
  assert.equal((await bootstrap(anna, wid)).clock, "24");
  assert.equal((await bootstrap(ben, wid)).clock, "auto", "only for that person");
  assert.equal((await one<{ clock: string | null }>("SELECT clock FROM users WHERE id=?", anna.id))?.clock, "24");
  await command(anna, { action: "profile.clock", clock: "12" });
  assert.equal((await bootstrap(anna, wid)).clock, "12");
  for (const bad of ["h23", 24, null, "", true])
    await assert.rejects(() => command(anna, { action: "profile.clock", clock: bad }), statusOrZod(400));
  assert.equal((await bootstrap(anna, wid)).clock, "12", "a rejected value changes nothing");
  assert.deepEqual(await command(anna, { action: "profile.clock", clock: "auto" }), { clock: "auto" });
  assert.equal((await one<{ clock: string | null }>("SELECT clock FROM users WHERE id=?", anna.id))?.clock, null, "automatic is stored as NULL");
});

// #1117: "Hello today 13:00 !20m" in My tasks showed "01:00 PM" in English
// with a clock set to 24 hours – the chips formatted in the bare "en" (US
// English to Intl), and "Automatic" in a browser took the language's clock
// even where the browser names a region with 24 hours (en-DK, en-GB).
const browser = (languages: string[], language?: string) => {
  Object.assign(globalThis, { window: { navigator: { languages, language } } });
};

test("the clock that applies is always 24 hours, whatever the choice, device or browser", () => {
  for (const choice of ["auto", "24", "12"] as const)
    for (const device of [true, false, null, undefined])
      for (const regional of [true, false, null, undefined]) assert.equal(pref.clockHours(choice, device, regional), 24, `${choice}, device ${device}, browser ${regional}`);
});

test("the browser's region counts for the page's language only, and only with a region", () => {
  assert.equal(pref.regionalHours24(en, ["en-DK", "en-US"]), true);
  assert.equal(pref.regionalHours24(en, ["en-US", "en-GB"]), false, "the first one in the browser's order");
  assert.equal(pref.regionalHours24(us, ["de-DE", "en-GB"]), true);
  assert.equal(pref.regionalHours24(de, ["en-US"]), null, "a German page in a US browser keeps German's clock");
  assert.equal(pref.regionalHours24(en, ["en", "de-DE"]), null, "\"en\" alone names no region");
  assert.equal(pref.regionalHours24(en, ["en-US-u-hc-h23"]), true, "an explicit hour cycle in the browser's tag");
  assert.equal(pref.regionalHours24(undefined, ["en-GB"]), null);
  assert.equal(pref.regionalHours24(en, [42, null, "en_GB"]), true);
  assert.equal(pref.languageHours("en-GB"), 24);
  assert.equal(pref.languageHours("en-US"), 12);
  assert.equal(pref.languageHours("de-DE"), 24);
  assert.equal(pref.languageHours(undefined), null);
});

test("a browser's region is read, but times of day stay HH:mm", () => {
  browser(["en-DK", "en-US"]);
  assert.equal(clock.browserHours24(us), true);
  assert.equal(clock.formatTimeOfDay(evening, us), "21:05", "English (US) page in a browser set to English (Denmark)");
  browser(["en-US"], "en-US");
  assert.equal(clock.formatTimeOfDay(evening, en), "21:05", "English page in a US browser");
  browser(["de-DE"], "de-DE");
  assert.equal(clock.browserHours24(en), null);
  assert.equal(clock.formatTimeOfDay(evening, us), "21:05");
  Object.assign(globalThis, { window: { navigator: { languages: ["en-GB"] }, FlowplanApp: { hours24: false } } });
  assert.equal(clock.formatTimeOfDay(evening, us), "21:05", "an app's 12-hour setting");
  clock.setClockPrefLocal("12");
  assert.equal(clock.formatTimeOfDay(evening, us), "21:05", "a stored 12-hour choice");
  clock.setClockPrefLocal("auto");
  Reflect.deleteProperty(globalThis, "window");
});

test("no AM/PM and no 12-hour text, in any language, choice, device or browser", () => {
  const morningish = new Date(2026, 11, 13, 13, 0);
  const tags = [de, en, us, localeTag("zh-Hant"), localeTag("fr")];
  const browsers = [undefined, ["en-US"], ["en-GB"], ["en-DK"], ["de-DE"]];
  for (const choice of ["auto", "24", "12"] as const)
    for (const device of [undefined, true, false])
      for (const languages of browsers)
        for (const tag of tags) {
          Object.assign(globalThis, { window: { ...(!!languages && { navigator: { languages } }), ...(device !== undefined && { FlowplanApp: { hours24: device } }) } });
          clock.setClockPrefLocal(choice);
          const where = `${choice} ${device} ${String(languages)} ${tag}`;
          for (const at of [morning, morningish]) {
            assert.match(clock.formatTimeOfDay(at, tag), /^\d\d:\d\d$/, where);
            // The options alone, as the chips of My tasks use them.
            const chip = at.toLocaleTimeString(tag, clock.clockOptions({ hour: "2-digit", minute: "2-digit" }, tag));
            assert.doesNotMatch(chip, /AM|PM|上午|下午/i, where);
          }
        }
  Reflect.deleteProperty(globalThis, "window");
  clock.setClockPrefLocal("auto");
  assert.deepEqual(clock.clockOptions({ hour: "2-digit", minute: "2-digit" }, us), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
});

test("the browser's copy is not primed on the server (one module for every request)", () => {
  assert.match(read("modules/ui/clock.ts"), /if \(primed \|\| value === undefined \|\| typeof window === "undefined"\) return;/);
});

test("time chips never format in the bare language code", () => {
  for (const file of ["modules/tasks/ui/my-tasks.tsx", "modules/notifications/ui/messenger-settings.tsx", "modules/meetings/ui/meeting-block.tsx", "modules/meetings/ui/meeting-pickers.tsx"])
    assert.doesNotMatch(read(file), /(toLocale(Time|Date)?String|DateTimeFormat)\(locale\b/, file);
});
