// "Uhrzeit" (#986, lib/clock-pref.ts, lib/clock.ts, lib/user-clock.ts):
// times of day in 24 or 12 hours per person – automatic (the device's
// setting the iPhone, iPad and Android app reports, else the language's),
// 24 or 12 hours in every language. "Completed this day" in the journal
// showed "09:05 PM" in English (US) on a phone set to 24 hours.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-clock-"));
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { commandActionNames } = await import("../lib/openapi");
const { localeTag } = await import("../lib/i18n");
const pref = await import("../lib/clock-pref");
const clock = await import("../lib/clock");
const { formatDateChip } = await import("../lib/date-chip");

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const evening = new Date(2026, 11, 7, 21, 5);
const morning = new Date(2026, 11, 7, 9, 5);
// German, English (British: 24 hours) and English (US: 12 hours) – the
// report came from "English (US)", picked from the phone's languages.
const de = localeTag("de"),
  en = localeTag("en"),
  us = localeTag("en-US");
// An app's bridge in the page (flowplan-app's window.FlowplanApp.hours24).
const g = globalThis as { window?: unknown };
const inApp = (hours24: unknown) => {
  g.window = { FlowplanApp: { platform: "android", version: "1.3.0", hours24 } };
};
afterEach(() => {
  delete g.window;
  clock.setClockPrefLocal("auto");
});
const noMeridiem = (text: string) => assert.doesNotMatch(text, /AM|PM/i, text);

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}

test("stored values: automatic unless 24 or 12", () => {
  assert.equal(pref.DEFAULT_CLOCK, "auto");
  assert.equal(pref.clockPrefOf("24"), "24");
  assert.equal(pref.clockPrefOf("12"), "12");
  for (const value of [null, undefined, "", "auto", 24, "h23", {}]) assert.equal(pref.clockPrefOf(value), "auto", String(value));
});

test("the clock that applies: the choice wins, automatic follows the device, else the language", () => {
  for (const device of [true, false, null, undefined]) {
    assert.equal(pref.clockHours("24", device), 24);
    assert.equal(pref.clockHours("12", device), 12);
  }
  assert.equal(pref.clockHours("auto", true), 24);
  assert.equal(pref.clockHours("auto", false), 12);
  assert.equal(pref.clockHours("auto", null), null);
  assert.equal(pref.clockHours("auto"), null);
});

test("automatic without an app: the language's clock", () => {
  assert.equal(clock.formatTimeOfDay(evening, de), "21:05");
  assert.equal(clock.formatTimeOfDay(evening, en), "21:05");
  assert.match(clock.formatTimeOfDay(evening, us), /^0?9:05\sPM$/);
});

test("24 hours in German and English", () => {
  clock.setClockPrefLocal("24");
  for (const tag of [de, en, us]) assert.equal(clock.formatTimeOfDay(evening, tag), "21:05", tag);
  assert.equal(clock.formatTimeOfDay(morning, us), "09:05");
  assert.equal(clock.formatTimeOfDay(new Date(2026, 11, 7, 0, 5), us), "00:05", "midnight is 00, never 24");
  noMeridiem(new Date(evening).toLocaleString(us, clock.clockOptions({ dateStyle: "medium", timeStyle: "short" })));
});

test("12 hours in German and English, without a leading zero", () => {
  clock.setClockPrefLocal("12");
  assert.match(clock.formatTimeOfDay(evening, us), /^9:05\sPM$/);
  assert.match(clock.formatTimeOfDay(evening, en), /^9:05\spm$/i);
  assert.match(clock.formatTimeOfDay(evening, de), /^9:05\sPM$/i);
  assert.doesNotMatch(clock.formatTimeOfDay(evening, de), /21/);
  assert.match(new Date(evening).toLocaleString(de, clock.clockOptions({ dateStyle: "medium", timeStyle: "short" })), /9:05\sPM/i);
});

test("automatic in the app follows the device's setting – also against the language", () => {
  inApp(true);
  assert.equal(clock.deviceHours24(), true);
  assert.equal(clock.formatTimeOfDay(evening, us), "21:05", "the report of #986: English (US) on a phone set to 24 hours");
  inApp(false);
  assert.match(clock.formatTimeOfDay(evening, de), /^9:05\sPM$/i);
  assert.match(clock.formatTimeOfDay(evening, en), /^9:05\spm$/i);
  // An older app says nothing: the language's clock.
  g.window = { FlowplanApp: { platform: "android", version: "1.2.9" } };
  assert.equal(clock.deviceHours24(), null);
  assert.match(clock.formatTimeOfDay(evening, us), /PM/);
  assert.equal(clock.formatTimeOfDay(evening, de), "21:05");
  inApp("yes");
  assert.equal(clock.deviceHours24(), null, "only a boolean counts");
  // The desktop app may report it the same way.
  g.window = { FlowplanDesktop: { hours24: true } };
  assert.equal(clock.formatTimeOfDay(evening, us), "21:05");
});

test("an explicit choice wins over the device", () => {
  inApp(false);
  clock.setClockPrefLocal("24");
  assert.equal(clock.formatTimeOfDay(evening, us), "21:05");
  inApp(true);
  clock.setClockPrefLocal("12");
  assert.match(clock.formatTimeOfDay(evening, de), /^9:05\sPM$/i);
});

test("dates alone stay as they are; only options with a time get the hour cycle", () => {
  const date = { day: "numeric", month: "short" } as const;
  assert.deepEqual(pref.withClock(date, 24), date);
  assert.deepEqual(pref.withClock({ hour: "2-digit", minute: "2-digit", hour12: true }, 24), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  assert.deepEqual(pref.withClock({ timeStyle: "short" }, 12), { timeStyle: "short", hourCycle: "h12" });
  assert.deepEqual(pref.withClock({ hour: "2-digit" }, 12), { hour: "numeric", hourCycle: "h12" });
  assert.deepEqual(pref.withClock({ hour: "2-digit" }, null), { hour: "2-digit" });
  // A full date and time with no options given: to the minute, no seconds.
  clock.setClockPrefLocal("24");
  noMeridiem(clock.formatDateTime(evening, us));
  assert.match(clock.formatDateTime(evening, us), /21:05$/);
  clock.setClockPrefLocal("12");
  assert.match(clock.formatDateTime(evening, us), /9:05\sPM$/);
});

test("the browser's copy: primed once from the first bootstrap, then set by bootstraps and the settings", () => {
  clock.primeClockPref("24");
  assert.equal(clock.clockPref(), "auto", "a value set earlier is not overwritten by priming");
  clock.setClockPrefLocal("12");
  assert.equal(clock.clockPref(), "12");
  clock.setClockPrefLocal(undefined);
  assert.equal(clock.clockPref(), "auto", "a bootstrap without the field means automatic");
});

test("date chips in the text follow the reader's clock (#983)", () => {
  const value = { date: "2026-12-07", time: "21:05", zone: "UTC" };
  const base = { tag: us, zone: "UTC", today: "2026-12-07" };
  assert.match(formatDateChip(value, base).label, /9:05\sPM/);
  assert.match(formatDateChip(value, { ...base, hours: 24 }).label, /21:05/);
  noMeridiem(formatDateChip(value, { ...base, hours: 24 }).title);
  assert.match(formatDateChip(value, { ...base, tag: de, hours: 12 }).label, /9:05\sPM/i);
});

test("the command is documented for the API and the SDKs", () => {
  assert.ok(commandActionNames.includes("profile.clock"));
  assert.match(read("sdk/typescript/flowplan.ts"), /action: "profile\.clock";\s*clock: "12" \| "24" \| "auto";/);
});

test("the journal's completed list and the other times of day use the helper", () => {
  const completed = read("components/journal-completed.tsx");
  assert.match(completed, /formatTimeOfDay\(item\.at, LOCALE_TAG\)/);
  assert.doesNotMatch(completed, /hour: "2-digit"/);
  for (const file of ["components/my-tasks.tsx", "components/chat/chat-message.tsx", "components/scheduling/meeting-format.ts", "components/meeting-block.tsx", "components/home/format.ts", "lib/date-chip-show.ts"])
    assert.match(read(file), /clockOptions|formatTimeOfDay|currentClockHours/, file);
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
    await assert.rejects(() => command(anna, { action: "profile.clock", clock: bad }), (e: unknown) => (e as { status?: number }).status === 400 || (e as Error).name === "ZodError");
  assert.equal((await bootstrap(anna, wid)).clock, "12", "a rejected value changes nothing");
  assert.deepEqual(await command(anna, { action: "profile.clock", clock: "auto" }), { clock: "auto" });
  assert.equal((await one<{ clock: string | null }>("SELECT clock FROM users WHERE id=?", anna.id))?.clock, null, "automatic is stored as NULL");
});

// #1117: "Hello today 13:00 !20m" in My tasks showed "01:00 PM" in English
// with a clock set to 24 hours – the chips formatted in the bare "en" (US
// English to Intl), and "Automatic" in a browser took the language's clock
// even where the browser names a region with 24 hours (en-DK, en-GB).
const browser = (languages: unknown, language?: unknown) => {
  g.window = { navigator: { languages, language } };
};

test("the clock that applies: choice, then device, then the browser's region, then the language", () => {
  for (const device of [true, false, null, undefined])
    for (const regional of [true, false, null, undefined]) {
      assert.equal(pref.clockHours("24", device, regional), 24);
      assert.equal(pref.clockHours("12", device, regional), 12);
      const expected = typeof device === "boolean" ? (device ? 24 : 12) : typeof regional === "boolean" ? (regional ? 24 : 12) : null;
      assert.equal(pref.clockHours("auto", device, regional), expected, `auto, device ${device}, browser ${regional}`);
    }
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

test("automatic in a browser: its region for the language, else the language's clock", () => {
  browser(["en-DK", "en-US"]);
  assert.equal(clock.browserHours24(us), true);
  assert.equal(clock.formatTimeOfDay(evening, us), "21:05", "English (US) page in a browser set to English (Denmark)");
  browser(["en-US"], "en-US");
  assert.match(clock.formatTimeOfDay(evening, en), /^9:05\spm$/i, "English page in a US browser");
  browser(["de-DE"], "de-DE");
  assert.equal(clock.browserHours24(en), null);
  assert.equal(clock.formatTimeOfDay(evening, en), "21:05", "no English in the browser: the language's (en-GB)");
  assert.match(clock.formatTimeOfDay(evening, us), /^9:05\sPM$/);
  browser(undefined, "en-GB");
  assert.equal(clock.formatTimeOfDay(evening, us), "21:05", "navigator.language alone");
  // The device (an app) wins over the browser; the choice over both.
  g.window = { navigator: { languages: ["en-GB"] }, FlowplanApp: { hours24: false } };
  assert.match(clock.formatTimeOfDay(evening, us), /^9:05\sPM$/);
  clock.setClockPrefLocal("12");
  browser(["en-GB"]);
  assert.match(clock.formatTimeOfDay(evening, us), /^9:05\sPM$/);
  clock.setClockPrefLocal("24");
  browser(["en-US"]);
  assert.equal(clock.formatTimeOfDay(evening, us), "21:05");
});

test("12 hours never with a leading zero – also where the clock is the language's", () => {
  const morningish = new Date(2026, 11, 13, 13, 0);
  const tags = [de, en, us, localeTag("zh-Hant"), localeTag("fr")];
  const browsers = [undefined, ["en-US"], ["en-GB"], ["en-DK"], ["de-DE"]];
  for (const choice of ["auto", "24", "12"] as const)
    for (const device of [undefined, true, false])
      for (const languages of browsers)
        for (const tag of tags) {
          g.window = { ...(languages ? { navigator: { languages } } : {}), ...(device === undefined ? {} : { FlowplanApp: { hours24: device } }) };
          clock.setClockPrefLocal(choice);
          const where = `${choice} ${device} ${languages} ${tag}`;
          for (const at of [morning, morningish]) {
            const text = clock.formatTimeOfDay(at, tag);
            assert.doesNotMatch(text, /(^|\D)0\d:\d\d\s?(AM|PM)/i, where);
            assert.doesNotMatch(text, /(上午|下午)0\d/, where);
            // The options alone, as the chips of My tasks use them.
            const chip = at.toLocaleTimeString(tag, clock.clockOptions({ hour: "2-digit", minute: "2-digit" }, tag));
            assert.doesNotMatch(chip, /(^|\D)0\d:\d\d\s?(AM|PM)/i, where);
          }
        }
  delete g.window;
  clock.setClockPrefLocal("auto");
  assert.deepEqual(clock.clockOptions({ hour: "2-digit", minute: "2-digit" }, us), { hour: "numeric", minute: "2-digit", hourCycle: "h12" });
  assert.deepEqual(clock.clockOptions({ hour: "2-digit", minute: "2-digit" }, de), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  assert.deepEqual(clock.clockOptions({ hour: "2-digit" }), { hour: "2-digit" }, "no tag (the server): as given");
});

test("the browser's copy is not primed on the server (one module for every request)", () => {
  assert.match(read("lib/clock.ts"), /if \(primed \|\| value === undefined \|\| typeof window === "undefined"\) return;/);
});

test("My tasks formats its chips in the page's tag and renders them again when the clock changes", () => {
  const source = read("components/my-tasks.tsx");
  assert.match(source, /const tag = localeTag\(locale\);/);
  assert.match(source, /const clock = useClockVersion\(\);/);
  assert.doesNotMatch(source, /toLocale(Time|Date)?String\(locale\b/, "never the bare language code");
  assert.match(source, /\[draft, locale, tag, clock\]/);
  assert.match(source, /\[draft, locale, tag, t, clock\]/);
  for (const file of ["components/messenger-settings.tsx", "components/meeting-block.tsx"])
    assert.doesNotMatch(read(file), /(toLocale(Time|Date)?String|DateTimeFormat)\(locale\b/, file);
});
